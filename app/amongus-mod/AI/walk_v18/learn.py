"""FR-32　從本期示範與開發重建父代。執行規則不參與梯度。"""
from dataclasses import replace
import math

import torch
from walk_v4 import learn as old,motion as m
from walk_v5 import learn as prior,escape as raw
from walk_v7.learn import audit
from walk_v6 import pauses as p
from walk_v11.learn import offsets
from walk_v10 import cycles
from walk_v17 import measures
from walk_v2.training import advantages
from walk_v13.learn import explore_logits,preferences
from walk_v17.learn import calibrate
from . import escape as x,scenes as s


# 從同批開發圖抽取額外停步機會，移動或控制中斷就結束連停探索。
@torch.no_grad()
def explore_episode(c,parent,rng):
    if c.split!='dev' or type(parent) is not m.Policy:
        raise ValueError('只能在開發圖探索凍結的父代')
    world=m.World(c)
    history=x.History()
    h=None
    pending=None
    actions=[]
    estimates=[]
    while not world.reason:
        obs=world.observe_local()
        info=x.state(history,world,obs).info
        key=(obs[0],obs[2:4])
        if obs[-1]:
            action,logp,value,h,pending=0,0.,0.,None,None
        else:
            z,v,h=parent(x.features(obs),h)
            enabled=not world.event and (info.context>=0 or pending==key and obs[5]>0)
            scores=explore_logits(z,enabled)
            action=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
            logp=float(scores.log_softmax(-1)[action])
            value=float(v)
            pending=key if enabled and not action else None
        row,_=world.advance(action)
        history.advance(obs,row.action)
        actions.append(row.action)
        estimates.append((logp,value))
    e=m.play(c,actions=actions)
    return replace(e,rows=tuple(replace(r,logp=lp,value=v) for r,(lp,v) in zip(e.rows,estimates,strict=True)))


# 只收集這輪父代互動。固定首選或依獨立亂數抽樣，記錄實際對數機率。
@torch.no_grad()
def interact(c,net,rng):
    if c.split!='dev' or type(net) is not m.Policy:
        raise ValueError('只接受開發集父代')
    world=m.World(c)
    actions,values=[],[]
    h=None
    while not world.reason:
        obs=world.observe_local()
        if obs[-1]:
            a,lp,value,h=0,0.,0.,None
        else:
            z,v,h=net(x.features(obs),h)
            a=int(z.argmax() if rng is None else torch.multinomial(z.softmax(-1),1,generator=rng))
            lp,value=float(z.log_softmax(-1)[a]),float(v)
        r,_=world.advance(a)
        actions.append(r.action)
        values.append((lp,value))
    e=m.play(c,actions=actions)
    return replace(e,rows=tuple(replace(r,logp=lp,value=v) for r,(lp,v) in zip(e.rows,values,strict=True)))


# 原分布、額外探索的亂數和來源各自固定。方向校正及 PPO 均不接收探索局。
def collect(net,seed=None,*,explore=False):
    rng=None if seed is None else torch.Generator().manual_seed(seed)
    if explore:
        if seed not in EXPLORE_SEEDS:
            raise ValueError('探索種子未登記')
        return tuple(explore_episode(c,net,rng) for c in s.fixed('dev'))
    if seed in EXPLORE_SEEDS:
        raise ValueError('探索種子不得當作原分布')
    return tuple(interact(c,net,rng) for c in s.fixed('dev'))


# 凍結同一個父代，以獨立亂數重演動作，另從已消費的觀察重算實際抽樣機率。
@torch.no_grad()
def recheck(parent,games,seed,explore):
    if seed not in (EXPLORE_SEEDS if explore else STOP_SEEDS):
        raise ValueError('停步來源或種子不符')
    verify(games)
    rng=torch.Generator().manual_seed(seed)
    for c,e in zip(s.fixed('dev'),games,strict=True):
        h=None
        pending=False
        for r,info in zip(e.rows,x.prior.prefixes(c,e),strict=True):
            if not r.active:
                h=None
                pending=False
                continue
            z,value,h=parent(x.features(r.obs),h)
            enabled=explore and not info.reset and (info.context>=0 or pending and r.obs[5]>0)
            scores=explore_logits(z,enabled)
            if enabled and abs(float(scores.softmax(-1)[0])-.5)>1e-6:
                raise ValueError('探索抽樣分布不符')
            expected=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
            if (expected!=r.action or float(value)!=r.value or
                    float(scores.log_softmax(-1)[r.action])!=r.logp):
                raise ValueError('實採、價值或抽樣機率與重演不符')
            pending=enabled and r.action==0


# 逐步重建控制、實採、報酬與診斷。只允許原批示範或開發資料。
def verify(episodes,*,demo=False):
    for c,e in zip(s.fixed('demo' if demo else 'dev'),episodes,strict=True):
        if s.source(c)!=e.origin:
            raise ValueError('不可更換訓練來源')
        replay=m.play(c) if demo else m.play(c,actions=[r.action for r in e.rows])
        if replace(e,rows=replay.rows)!=replay:
            raise ValueError('軌跡或診斷遭替換')
        for a,b in zip(e.rows,replay.rows,strict=True):
            if (replace(a,value=0.,logp=0.)!=b or not math.isfinite(a.logp) or a.logp>0
                    or not math.isfinite(a.value) or not a.active and (a.logp or a.value)):
                raise ValueError('不合法的觀察、實採或獎勵')


# 保留原示範及 PPO 損失，使用本期統一的特徵，不訓練舊七期分支。
def loss(net,episodes,*,demo=False):
    terms=[]
    for e in episodes:
        h=None
        for r,adv in zip(e.rows,advantages(e.rows),strict=True):
            if not r.active:
                h=None
                continue
            logits,v,h=net(x.features(r.obs),h)
            logp=logits.log_softmax(-1)
            if demo:
                terms.append(-logp[r.action])
                continue
            ratio=(logp[r.action]-r.logp).exp()
            clipped=ratio.clamp(1-old.SET['clip'],1+old.SET['clip'])
            terms.append(-torch.minimum(ratio*adv,clipped*adv)+.5*(v-r.value-adv).square())
    if not terms:
        raise ValueError('校正越界或缺少合法策略步')
    return torch.stack(terms).mean()


# 在固定完整軌跡上比對前後版本，回傳逐幀最大 KL。
@torch.no_grad()
def distance(a,b,episodes):
    first,second=[],[]
    for e in episodes:
        h=k=None
        for r in e.rows:
            if not r.active:
                h=k=None
                continue
            features=x.features(r.obs)
            p,_,h=a(features,h)
            q,_,k=b(features,k)
            first.append(p)
            second.append(q)
    return prior.compare(torch.stack(first),torch.stack(second))['kl']


# 只在核准的資料集執行一次更新，回傳損失。
def update(net,opt,episodes,*,demo=False):
    verify(episodes,demo=demo)
    opt.zero_grad(set_to_none=True)
    value=loss(net,episodes,demo=demo)
    if not torch.isfinite(value):
        raise old.Drift('非有限損失')
    value.backward()
    torch.nn.utils.clip_grad_norm_(net.parameters(),old.SET['norm'],error_if_nonfinite=True)
    opt.step()
    if not all(t.isfinite().all() for t in net.parameters()):
        raise old.Drift('模型更新無效')
    return float(value.detach())


# 依固定父代重演同一批可校正的方向事實及閉環標籤。
@torch.no_grad()
def samples(games,parent):
    verify(games)
    keys,z,evidence,errors,positive,negative=[],[],[],[],[],[]
    contexts=[]
    for i,(c,e) in enumerate(zip(s.fixed('dev'),games,strict=True)):
        h=None
        for j,(r,ctx) in enumerate(zip(e.rows,x.contexts(c,e),strict=True)):
            info=ctx.info
            if not r.active:
                h=None
                continue
            scores,v,next_h=parent(x.features(r.obs),h)
            pos=r.obs[1]
            if (int(scores.argmax())!=r.action or not pos or not r.obs[0]&(1<<pos)
                    or float(scores.log_softmax(-1)[r.action])!=r.logp or float(v)!=r.value):
                raise ValueError('父代首選、機率、價值或教師標記不符')
            phi=info.raw
            if (phi is not None and phi.any() and e.tags[j]=='loop' and r.action
                    and r.action!=pos and not torch.equal(phi[pos],phi[r.action])):
                errors.append(len(keys))
            contexts.append(ctx)
            keys.append((i,j))
            z.append(scores)
            evidence.append(replace(info,reset=info.reset or h is None))
            h=next_h
            positive.append(pos)
            negative.append(r.action)
    pool=dict(keys=keys,contexts=contexts,z=torch.stack(z),errors=errors,evidence=evidence,
              normal=torch.tensor([games[i].rows[j].obs[5]<2 for i,j in keys]),
              positive=torch.tensor(positive),negative=torch.tensor(negative))
    empty=torch.zeros(9,raw.WIDTH)
    pool['phi']=torch.stack([r.raw if r.raw is not None else empty for r in evidence])
    return pool


STOP_SEEDS=tuple(range(58960,58964))
EXPLORE_SEEDS=tuple(range(68960,68964))


# 只取核過的開發局停步段首。將事後標籤和操作前已知情境分開擷取。
def labels(games):
    verify(games)
    samples=[]
    for i,(c,e) in enumerate(zip(s.fixed('dev'),games,strict=True)):
        runs=p.episodes(c,e)
        measures.account(cycles.replay(c,e),runs)
        if not runs:
            continue
        past=x.prior.prefixes(c,e)
        for row in runs:
            j=row['start']
            context=past[j].context
            if context>=0:
                if not e.rows[j].active or e.rows[j].action:
                    raise ValueError('短停標籤未對準策略停步')
                samples.append(dict(game=i,step=j,kind=row['kind'],context=context))
    return samples


# 八批資料各自綁定分布和種子，逐幀核對後才記錄來源和正反樣本。
def stop_data(parent):
    batches=[]
    for explore,seeds in ((False,STOP_SEEDS),(True,EXPLORE_SEEDS)):
        for seed in seeds:
            games=collect(parent,seed,explore=explore)
            recheck(parent,games,seed,explore)
            batches.append(dict(source=old.trace(games,parent,seed),labels=labels(games),explore=explore))
    return batches


# 只從已重演的開發資料估計偏好。新岔路使用段首情境，延續使用本幀原首選的正誤。
def fit(labels,pool):
    counts=dict(pause=[0,0],pace=[0,0])
    for row in labels:
        if row['kind'] not in p.KINDS or row['context'] not in (0,1):
            raise ValueError('短停來源或情境不符')
        if row['context']==1 and row['kind']!='unknown':
            counts['pause'][int(row['kind']=='stuck')]+=1
    for ctx,a,b in zip(pool['contexts'],pool['negative'].tolist(),pool['positive'].tolist(),strict=True):
        if a and not ctx.info.reset and ctx.fresh&(1<<a):
            counts['pace'][int(a!=b)]+=1
    return {k:x.preference(*v) for k,v in counts.items()},counts


# 只用已走過的路徑重建事前觀察。取得同一幀父代分數，核對離線比較的共同來源。
@torch.no_grad()
def path(c,episode,parent):
    h=None
    contexts,base,indices=[],[],[]
    for i,(r,ctx) in enumerate(zip(episode.rows,x.contexts(c,episode),strict=True)):
        if not r.active:
            h=None
            continue
        z,_,h=parent(x.features(r.obs),h)
        contexts.append(ctx)
        base.append(z)
        indices.append(i)
    if not base:
        return None
    return dict(z=torch.stack(base),contexts=contexts,indices=indices,
                normal=torch.tensor([episode.rows[i].obs[5]<2 for i in indices]))


# 由原始分布獨立驗算聯合 KL、前綴、計時與餘額。延續只在原本無方向提案時改分。
def check(data,scores,choices):
    base=data['z']
    info,clock,fees=[],[],[]
    for z,q,(action,kind,facts,fee) in zip(base,scores,choices,strict=True):
        if kind in ('rest','pace') and fee.left<x.LIMITS['reserve']-1e-8:
            raise ValueError('動用脫困保留額')
        if kind=='rest':
            if not torch.equal(q[1:],z[1:]) or (action==0)!=(float(q[0])>float(q[1:].max())):
                raise ValueError('短停改了方向或未嚴格勝出')
        elif kind=='pace':
            if action!=int(z.argmax()) or action!=int(q.argmax()) or not action:
                raise ValueError('延續改變了移動首選')
        elif action!=x.prior.selected(z,q,int(z.argmax())):
            raise ValueError('舊決策首選不符')
        info.append(facts)
        clock.append(replace(facts,raw=None,phi=None) if kind=='pace' and facts.pulse<0 else facts)
        fees.append(fee)
    x.prior.check_sequence(x.BASE,base,scores,clock,fees)
    stats=audit(base,scores,info,fees)
    # 帳本含所有策略幀，停步降幅則只取決策前尚未連停兩次的幀。
    normal=data['normal']
    if normal.dtype!=torch.bool or normal.shape!=(len(base),) or not normal.any():
        raise ValueError('非連停幀缺漏')
    filtered=prior.compare(base[normal],scores[normal])
    stats.update(normal=filtered['n'],stay_mean=filtered['stay_mean'],stay_max=filtered['stay_max'],
                 selected=sum(a!=b[0] for a,b in zip(base.argmax(-1).tolist(),choices,strict=True)))
    if stats['stay_mean']>prior.RULES['stay']:
        raise ValueError('停步機率降幅超限')
    return stats


# 用零帳逐幀消費共同事前分數，讓開發、封存回歸及正式實走採用相同的結帳程序。
@torch.no_grad()
def projected(data,net,name,style,alpha=1.):
    cash=x.Meter()
    rows,choices=[],[]
    for z,ctx in zip(data['z'],data['contexts'],strict=True):
        q,*choice=x.adjust(name,z,ctx,net,cash,style,alpha)
        rows.append(q)
        choices.append(tuple(choice))
    scores=torch.stack(rows)
    return scores,check(data,scores,choices),choices


# 從二十期聚焦版的最終分布開始，十六步全部重演，不挑中途成績。
def steps(data,net,style):
    current=projected(data,net,x.BASE,style)[0]
    records=[]
    count=x.LIMITS['increments']
    for i in range(1,count+1):
        scores,total,_=projected(data,net,x.CHILD,style,i/count)
        step=prior.compare(current,scores)
        if step['kl']>prior.RULES['kl']:
            raise old.Drift('情境校正相鄰漂移超限')
        records.append(dict(step=step,total=total))
        current=scores
    return records

