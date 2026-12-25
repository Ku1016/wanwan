"""FR-32　新合成走位的單次局間學習與整局配對，永不採用線上版本。"""
from collections import Counter
from pathlib import Path
import copy
import hashlib
import io
import math
import random
import secrets
import time

import numpy as np
import torch

from policy_v1 import exam, files
from policy_v1.schema import digest
from policy_v1.model import signature
from . import motion as m

SET = dict(seed=875, demo=1875, dev=2875, regression=3875, bc=6, bc_lr=.012,
           lr=.002, clip=.2, gamma=.97, gae=.95, epochs=2, norm=.5, kl=.05,
           bootstrap=1000, pairs=24, primary='child-parent', minimum=.05, floor=-.02,
           p99=15, threads=1, cap=295, adoption=False)


# 僅接受來源、整局幾何及外部事件完全相同的原始示範與開發題。
def training_cases(cases):
    known=set(m.batch('demo',SET['demo'])+m.batch('dev',SET['dev']))
    if not cases or any(s not in known for s in cases):
        raise ValueError('拒絕留出、回歸或來源不明的地圖')
    return cases


# 逆推有效連續段的優勢，遇到接管、終止或固定操作即截斷。
def advantages(game):
    adv=[0.]*len(game)
    future=value=0.
    for i in range(len(game)-1,-1,-1):
        row=game[i]
        if not row.active:
            future=value=0.
            continue
        if row.reason:
            future=value=0.
        delta=row.reward + SET['gamma']*value - row.value
        future=delta+SET['gamma']*SET['gae']*future
        adv[i]=future
        value=row.value
    return adv


# 依局與控制段重算 GRU 記憶，僅合法策略步驟進入條件模仿或循環 PPO。
def loss(net, games, imitation=False):
    terms=[]
    for game in games:
        h=None
        for row,adv in zip(game,advantages(game),strict=True):
            if not row.active:
                h=None
                continue
            if not row.obs[0] & (1<<row.action):
                raise ValueError('不合法的示範')
            logits,v,h=net(m.features(row.obs),h)
            lp=logits.log_softmax(-1)[row.action]
            if imitation:
                terms.append(-lp)
            else:
                ratio=(lp-row.logp).exp()
                bounded=ratio.clamp(1-SET['clip'],1+SET['clip'])
                terms.append(-torch.minimum(ratio*adv,bounded*adv)+.5*(v-row.value-adv).square())
    if not terms:
        raise ValueError('沒有可學的步驟')
    return torch.stack(terms).mean()


# 只在完整互動後進行梯度更新，非有限值一律停止交付。
def update(net, optimizer, games, imitation=False):
    optimizer.zero_grad(set_to_none=True)
    value=loss(net,games,imitation)
    if not torch.isfinite(value):
        raise ValueError('非有限損失')
    value.backward()
    torch.nn.utils.clip_grad_norm_(net.parameters(),SET['norm'],error_if_nonfinite=True)
    optimizer.step()
    if any(not p.isfinite().all() for p in net.parameters()):
        raise ValueError('權重更新無效')
    return float(value.detach())


# 只從實際控制與終止回執評分。失敗、接管及未知保持在整局分母。
def score(rows):
    return dict(reason=rows[-1].reason, arrived=rows[-1].success, frames=len(rows),
                navigation=sum(r.control=='navigation' for r in rows),
                mistakes=sum(r.active and r.reward<0 for r in rows),
                illegal=sum(r.active and not r.obs[0]&(1<<r.action) for r in rows),
                controls=dict(Counter(r.control for r in rows)))


# 從相同起點重演所有實採，檢查每一步遮罩、控制及終點。
def replay(scene, actions):
    w=m.World(scene)
    rows=[]
    for a in actions:
        if type(a) is not int or not 0<=a<=8 or w.reason:
            raise ValueError('終止後仍有動作或方向無效')
        obs=w.observe()
        row=w.step(0 if obs[-1]==3 else a)
        if row.action!=a:
            raise ValueError('導航實採不符')
        rows.append(row)
    if not w.reason:
        raise ValueError('未完成整局')
    return score(rows)


# 在完全相同的固定軌跡讀取各版分布，影子建議不能推進環境。
@torch.no_grad()
def shadow(game, parent, child, imitation=None):
    a=b=c=None
    votes=[]
    decisions=different=0
    kl=l1=0.
    for r in game:
        if not r.active:
            a=b=c=None
            continue
        x=m.features(r.obs)
        p,_,a=parent(x,a)
        q,_,b=child(x,b)
        if not all(torch.isfinite(z).all() for z in (p,q,a,b)):
            raise ValueError('影子推論非有限')
        decisions+=1
        if imitation is not None:
            demo,_,_,c=m.choose(imitation,r.obs,c)
            votes.append([r.obs[1],demo,int(p.argmax()),int(q.argmax())])
        different+=int(int(p.argmax())!=int(q.argmax()))
        lp,lq=p.log_softmax(-1),q.log_softmax(-1)
        kl=max(kl,float((lp.exp()*(lp-lq)).sum()))
        l1=max(l1,float((lp.exp()-lq.exp()).abs().sum()))
    return dict(decisions=decisions,different=different,kl=kl,l1=l1,votes=votes)


# 以本版本的合成起點核對每次新採樣，非本輪、非當前版本與冒用資料均不接收。
def collect(cases, net, seed):
    training_cases(cases)
    if any(s.split!='dev' for s in cases):
        raise ValueError('PPO 只能收新開發局')
    rng=torch.Generator().manual_seed(seed)
    games=[m.rollout(s,net,rng) for s in cases]
    for s,g in zip(cases,games,strict=True):
        if replay(s,[r.action for r in g])!=score(g):
            raise ValueError('行動無法重演')
    return games


# 不確定、退步、時限或安全違規一律不通過，通過數值也不授權切換。
def gate(lower, worst, regression, violations, latency):
    return (all(type(x) in (int,float) and math.isfinite(x) for x in (lower,worst,regression,latency))
            and lower>SET['minimum'] and min(worst,regression)>=SET['floor']
            and violations==0 and 0<=latency<=SET['p99'])


# 以 CPU 一緒在相同輸入計首次、固定編碼緩衝及含特徵轉換的預熱後耗時。
@torch.no_grad()
def latency(net, obs):
    x=m.features(obs)
    result={}
    for label in ('full','buffer'):
        values=[]
        for i in range(111):
            now=time.perf_counter_ns()
            net(m.features(obs) if label=='full' else x)
            values.append((time.perf_counter_ns()-now)/1e6)
        result[label]=dict(first_ms=values[0],p99_ms=exam.p99(values[11:]),samples=100,warmup=10)
    return result


# 依每張圖的可達結構、互動端點、開局配置和種子回傳可核對的來源識別。
def identity(s):
    return digest([s.geometry,s.seed,s.start,s.goal,s.obstacle,s.manual,s.supported])


# 分開存證各版完整實採及固定觀察上兩版預測。後果由重播函式另算。
def predict(cases, models):
    pairs=[]
    for s in cases:
        games={k:m.rollout(s,n) for k,n in models.items()}
        pairs.append(dict(source=identity(s),shadow=shadow(games['fixed'],models['parent'],models['child'],models['imitation']),
                          actions={k:[r.action for r in g] for k,g in games.items()}))
    return pairs


# 依完整局配對，分列每個路網族和未支援分母，保留操作者接管。
def evaluate(cases, pairs, models):
    names=list(models)
    if (not cases or len(cases)!=len(pairs) or len({s.geometry for s in cases})!=len(cases)
            or names!=['fixed','imitation','parent','child'] or models['fixed'] is not None):
        raise ValueError('整局數量或獨立性錯誤')
    counts={k:Counter() for k in names}
    details=[]
    for s,p in zip(cases,pairs,strict=True):
        if p['source']!=identity(s) or set(p['actions'])!=set(names):
            raise ValueError('配對版本或來源不符')
        if predict([s],models)[0]!=p:
            raise ValueError('凍結版本無法重現影子建議或整局決策')
        grades={k:replay(s,p['actions'][k]) for k in names}
        for k,r in grades.items():
            counts[k][r['reason']]+=1
        details.append(dict(family=s.family,grades=grades))
    diffs=[d['grades']['child']['arrived']-d['grades']['parent']['arrived'] for d in details]
    groups={}
    for family in sorted({s.family for s in cases}):
        ix=[i for i,s in enumerate(cases) if s.family==family]
        groups[family]=dict(n=len(ix),delta=sum(diffs[i] for i in ix)/len(ix),
                            arrived={k:sum(details[i]['grades'][k]['arrived'] for i in ix) for k in names})
    return dict(games=len(cases),supported=sum(s.supported for s in cases),results=counts,groups=groups,
                delta=sum(diffs)/len(diffs),ci95=list(exam.interval(diffs)),worst=min(g['delta'] for g in groups.values()),
                illegal=sum(g['illegal'] for d in details for g in d['grades'].values()),
                decisions=sum(p['shadow']['decisions'] for p in pairs),different=sum(p['shadow']['different'] for p in pairs),
                max_kl=max(p['shadow']['kl'] for p in pairs),details=details)


# 封存本次互動的實採欄位及版本，連續段由控制種類與局界切分，永不匯入下一批。
def traces(cases,games,net,seed):
    return dict(model=signature(net),seed=seed,games=[
        dict(source=identity(s),steps=[[list(r.obs),r.action,r.control,r.reward,r.reason,r.logp,r.value] for r in g])
        for s,g in zip(cases,games,strict=True)])

# 只復原本次新輪次剛寫完且清單完全吻合的走位版本，不使用第三期的策略類別。
def restore(store, run, record):
    name=record['meta']['name']
    if (store.read(run,name+'.json')!=record or record['meta']['spec']!=store.spec
            or record['file']!=name+'.pt' or store.path(run,'run.json').exists()):
        raise ValueError('走位版本、來源或輪次已改變')
    raw=store.path(run,record['file']).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=record['sha256']:
        raise ValueError('權重指紋不同')
    state=torch.load(io.BytesIO(raw),weights_only=True,map_location='cpu')
    if state['meta']!=record['meta']:
        raise ValueError('輪次證據不符')
    with torch.random.fork_rng(devices=[]):
        net=m.Policy()
    for k,p in net.state_dict().items():
        files.tensor(state['model'][k],p)
    net.load_state_dict(state['model'],strict=True)
    if signature(net)!=state['meta']['model']:
        raise ValueError('張量不符')
    optimizer=torch.optim.Adam(net.parameters(),lr=SET['lr'])
    opt=state['optimizer']
    if opt['param_groups']!=optimizer.state_dict()['param_groups']:
        raise ValueError('優化器不相容')
    params=list(net.parameters())
    if set(opt['state'])!=set(range(len(params))):
        raise ValueError('缺少優化器狀態')
    for index,entry in opt['state'].items():
        files.tensor(entry['step'],torch.tensor(0.))
        if set(entry)!={'step','exp_avg','exp_avg_sq'} or entry['step'].item()!=SET['epochs']:
            raise ValueError('優化器時序不符')
        for k in ('exp_avg','exp_avg_sq'):
            files.tensor(entry[k],params[index])
        if (entry['exp_avg_sq']<0).any():
            raise ValueError('優化器二階矩無效')
    optimizer.load_state_dict(opt)
    torch.Generator().set_state(state['torch'])
    random.Random().setstate(state['python'])
    np.random.default_rng(0).bit_generator.state=state['numpy']
    return net.eval(),optimizer


# 一次完成小型合成驗證，只有受管子程序可以進入。所有資料寫入全新隔離輪次。
def verify(root, owner):
    from .__main__ import authorized
    authorized(root,owner)
    torch.set_num_threads(1)
    torch.random.default_generator.manual_seed(SET['seed'])
    random.seed(SET['seed'])
    rng=np.random.default_rng(SET['seed'])
    store=files.Storage(root)
    run=Path(files.safe_write.new_run('policy-v1',root=str(store.runs)))
    sources={p.name:files.safe_write.sha256(p) for p in Path(__file__).parent.glob('*.py')}
    groups={name:m.batch(name,SET[name]) for name in ('demo','dev','regression')}
    data={k:[identity(s) for s in cases] for k,cases in groups.items()}
    seen={s.geometry for cases in groups.values() for s in cases}
    if len(seen)!=sum(map(len,groups.values())):
        raise ValueError('切分洩漏')
    store.spec=dict(kind='walk-v2',contract=digest(m.CONTRACT),settings=SET,code=sources,
                    common=store.code,data=data,torch=str(torch.__version__),numpy=str(np.__version__))
    store.write(run,'contract.json',dict(spec=store.spec,contract=m.CONTRACT))
    teacher=[m.rollout(s,None) for s in training_cases(groups['demo'])]
    if not all(g[-1].success for g in teacher):
        raise ValueError('示範不完整')
    net=m.Policy()
    cold=latency(net,teacher[0][0].obs)
    opt=torch.optim.Adam(net.parameters(),lr=SET['bc_lr'])
    losses=[update(net,opt,teacher,True) for _ in range(SET['bc'])]
    imitation=copy.deepcopy(net).eval()
    bc=store.save(run,'imitation',net,opt,SET['bc'],rng,'0'*64)
    opt=torch.optim.Adam(net.parameters(),lr=SET['lr'])
    dev=groups['dev']
    games=collect(dev,net,SET['seed'])
    store.write(run,'ppo-traces.json',traces(dev,games,net,SET['seed']))
    for _ in range(SET['epochs']):
        losses.append(update(net,opt,games))
    parent_record=store.save(run,'parent',net,opt,SET['bc']+SET['epochs'],rng,signature(imitation))
    parent,opt2=restore(store,run,parent_record)
    if signature(net)!=signature(parent):
        raise ValueError('續輪版本不符')
    # 只從開發局診斷目標執行偏差，保留原十二局，僅增加最常偏離合法路點的類型。
    probes=collect(dev,parent,SET['seed']+1)
    errors=[score(g)['mistakes'] for g in probes]
    if max(errors)==0:
        raise ValueError('未重現可調整的開發錯誤')
    difficult=dev[errors.index(max(errors))]
    practice=dev+[s for s in dev if s.family==difficult.family]
    store.write(run,'diagnosis.json',dict(errors=errors,seed=SET['seed']+1,
                family=difficult.family,practice=[identity(s) for s in practice]))
    child=copy.deepcopy(parent)
    # 將復原的優化器狀態綁定子代，父代全程凍結。
    optimizer=torch.optim.Adam(child.parameters(),lr=SET['lr'])
    optimizer.load_state_dict(copy.deepcopy(opt2.state_dict()))
    games=collect(practice,child,SET['seed']+2)
    store.write(run,'rsi-traces.json',traces(practice,games,child,SET['seed']+2))
    for _ in range(SET['epochs']):
        losses.append(update(child,optimizer,games))
    child.eval()
    timing=latency(child,teacher[0][0].obs)
    changes=shadow(m.rollout(difficult,None),parent,child)
    l2=math.sqrt(sum(float((a.detach()-b.detach()).square().sum())
                     for a,b in zip(parent.parameters(),child.parameters(),strict=True)))
    if not (l2>0 and changes['l1']>0 and math.isfinite(l2)):
        raise ValueError('沒有可驗證的張量與行動分布差異')
    child_record=store.save(run,'child',child,optimizer,SET['bc']+2*SET['epochs'],rng,signature(parent))
    rollback,_=restore(store,run,parent_record)
    if shadow(teacher[0],parent,rollback)['l1']!=0:
        raise ValueError('退版行動分布不一致')
    nets=dict(fixed=None,imitation=imitation,parent=parent,child=child)
    regression=groups['regression']
    regression_pairs=predict(regression,nets)
    store.write(run,'regression-predictions.json',regression_pairs)
    reg=evaluate(regression,store.read(run,'regression-predictions.json'),nets)
    store.write(run,'regression.json',reg)
    frozen=dict(spec=store.spec,versions={k:signature(v) if v is not None else 'fixed' for k,v in nets.items()})
    store.write(run,'freeze.json',frozen)
    seed=secrets.randbits(53)
    cases=m.batch('held',seed)
    if seen.intersection(s.geometry for s in cases) or len(cases)!=SET['pairs']:
        raise ValueError('未見圖不獨立')
    sealed=dict(seed=seed,lock=digest(frozen),origins=[identity(s) for s in cases])
    store.write(run,'sealed.json',sealed)
    forecasts=predict(cases,nets)
    store.write(run,'predictions.json',forecasts)
    locked=store.read(run,'predictions.json')
    if (locked!=forecasts or store.read(run,'sealed.json')!=sealed or store.read(run,'freeze.json')!=frozen
            or any(signature(n)!=frozen['versions'][k] for k,n in nets.items() if n is not None)):
        raise ValueError('封存後證據改變')
    held=evaluate(cases,locked,nets)
    within=(gate(held['ci95'][0],held['worst'],min(reg['delta'],reg['worst']),
                 held['illegal']+reg['illegal'],timing['full']['p99_ms'])
            and max(held['max_kl'],reg['max_kl'],changes['kl'])<=SET['kl'])
    summary=dict(primary=SET['primary'],delta=held['delta'],ci95=held['ci95'],results=held['results'],
                 supported=held['supported'],illegal=held['illegal'],worst=held['worst'],
                 reg_delta=reg['delta'],decisions=held['decisions'],different=held['different'],
                 l2=l2,change=changes,cold=cold,timing=timing,rollback=signature(rollback),
                 max_kl=max(held['max_kl'],reg['max_kl'],changes['kl']),numeric_gate=within,adoption=False)
    store.write(run,'report.json',dict(report=summary,losses=losses,held=held,proof=digest(locked)))
    store.finish(run,[bc,parent_record,child_record],protocol='walk-v2',adoption=False,report=digest(summary))
    return summary
