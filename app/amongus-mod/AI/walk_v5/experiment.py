"""FR-32　第八期在同一個受監督程序內建立七版，凍結後才取得正式種子。"""
import copy
import hashlib
import io
import json
from pathlib import Path
import random
import secrets

import numpy as np
import torch
from policy_v1 import files
from policy_v1.model import signature
from policy_v1.schema import digest
from walk_v3.experiment import check_adam, lock
from walk_v4 import learn as old, motion as m
from . import evaluate as ev, escape as x, learn as l, scenes as s
from .__main__ import authorized, CAP


class Storage(files.Storage):
    # 只建立新隔離目錄，沿用舊版的安全檔案讀寫，避開舊題庫初始化。
    def __init__(self,root):
        self.root=files.isolated(root)
        self.root.mkdir()
        self.runs=self.root/'models'/'runs'
        self.runs.mkdir(parents=True)
        if self.runs.resolve()!=self.runs:
            raise ValueError('儲存根遭改向')


# 在首個更新之前鎖住所有依賴、公開資料、表示方式與判定規則。
def contract(run):
    ai=Path(__file__).resolve().parent.parent
    paths=[ai/'safe_write.py']
    for module in ('policy_v1','walk_v2','walk_v3','walk_v4','walk_v5'):
        paths.extend((ai/module).glob('*.py'))
    code={p.relative_to(ai).as_posix():files.safe_write.sha256(p) for p in paths}
    spec=dict(kind='walk-v5',run=run.name,code=code,data=s.audit(s.public()),splits=s.PARTS,sizes=s.SIZES,
              features=m.CONTRACT,reward=m.RULES,training=old.SET,calibration=l.RULES,
              rules=ev.RULES,versions=ev.NAMES,cap=CAP,threads=1,device='cpu',
              numpy=str(np.__version__),torch=str(torch.__version__))
    return json.loads(json.dumps(spec,allow_nan=False))


# 只從本次檢查點內容還原父代並核對 Adam 與亂數，回傳同起點策略和優化器。
def unpack(state,version,rng):
    with torch.random.fork_rng(devices=[]):
        net=m.Policy()
    for k,ref in net.state_dict().items():
        files.tensor(state['model'][k],ref)
    net.load_state_dict(state['model'],strict=True)
    if signature(net)!=version:
        raise ValueError('還原張量不符')
    opt=torch.optim.Adam(net.parameters(),lr=old.SET['lr'])
    saved=state['optimizer']
    if saved['param_groups']!=opt.state_dict()['param_groups']:
        raise ValueError('優化器設定不同')
    check_adam(saved['state'],list(net.parameters()),old.SET['epochs'])
    opt.load_state_dict(saved)
    if (not torch.equal(state['torch'],torch.get_rng_state()) or state['python']!=random.getstate()
            or state['numpy']!=rng.bit_generator.state):
        raise ValueError('還原亂數狀態不符')
    return net.eval(),opt


# 只在本輪尚未完成且清單吻合時讀取本輪的父代，回傳已驗證的內容。
def restore(store,run,record,source,rng):
    meta=record['meta']
    if (meta['spec']!=store.spec or store.spec['run']!=run.name or store.spec['kind']!='walk-v5'
            or meta['name']!='parent' or record['file']!='parent.pt' or meta['source']!=source
            or meta['step']!=old.SET['bc']+old.SET['epochs'] or store.path(run,'run.json').exists()
            or store.read(run,'parent.json')!=record):
        raise ValueError('父代版本、來源或輪次不符')
    path=store.path(run,'parent.pt')
    if path.stat().st_size>16_000_000:
        raise ValueError('超過檢查點限制')
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=record['sha256']:
        raise ValueError('父代檢查點被更動')
    state=torch.load(io.BytesIO(raw),map_location='cpu',weights_only=True)
    if state['meta']!=meta:
        raise ValueError('檢查點與清單不同')
    return unpack(state,meta['model'],rng)


# 新示範與 PPO 開發互動各走一次。回傳初始三版、已驗證的父代優化器和存檔清單。
def parent_stage(store,run,rng):
    teacher=tuple(m.play(c) for c in s.fixed('demo'))
    if any(not e.rows[-1].success or e.errors for e in teacher):
        raise ValueError('不可用的示範')
    dev=tuple(m.play(c) for c in s.fixed('dev'))
    net=m.Policy()
    opt=torch.optim.Adam(net.parameters(),lr=old.SET['bc_lr'])
    history=[]
    bc,epochs=old.SET['bc'],old.SET['epochs']
    for _ in range(bc):
        before=copy.deepcopy(net).eval()
        history+=old.limited(1,lambda:l.update(net,opt,teacher,demo=True),
                             lambda:old.difference(before,net,dev)['kl'])
    imitation=copy.deepcopy(net).eval()
    first=store.save(run,'imitation',net,opt,bc,rng,'0'*64)
    episodes=l.collect(net,old.SET['parent_seed'])
    lock(store,run,'parent-traces',old.trace(episodes,net,old.SET['parent_seed']))
    opt=torch.optim.Adam(net.parameters(),lr=old.SET['lr'])
    history+=old.limited(epochs,lambda:l.update(net,opt,episodes),
                         lambda:old.difference(imitation,net,episodes)['kl'])
    second=store.save(run,'parent',net,opt,bc+epochs,rng,signature(imitation))
    parent,adam=restore(store,run,second,signature(imitation),rng)
    if (signature(net)!=signature(parent) or
            any(not torch.equal(a[k],b[k]) for a,b in zip(opt.state.values(),adam.state.values(),strict=True)
                for k in ('step','exp_avg','exp_avg_sq'))):
        raise ValueError('父代還原與訓練終點不同')
    lock(store,run,'history',history)
    return dict(fixed=None,imitation=imitation,parent=parent),adam,[first,second]


# 第七期修正版兩個分支在本期新資料上重建，回傳同觀察差異、抽樣證據和逐步紀錄。
def prior_branches(store,run,rng,nets,adam,records):
    parent=nets['parent']
    games=l.collect(parent,old.SET['branch_seed'])
    l.verify(games)
    trace=lock(store,run,'branch-traces',old.trace(games,parent,old.SET['branch_seed']))
    errors={(i,j) for i,e in enumerate(games) for j in e.errors}
    history={}
    samples={}
    hits={}
    epochs=old.SET['epochs']
    for k in ('v4_control','v4_child'):
        model=copy.deepcopy(parent)
        opt=torch.optim.Adam(model.parameters(),lr=old.SET['lr'])
        opt.load_state_dict(copy.deepcopy(adam.state_dict()))
        idx=old.draw(games,k=='v4_child')
        samples[k]=idx
        hits[k]=sum(key in errors for key in idx)
        history[k]=old.limited(epochs,lambda:l.update(model,opt,games,idx),
                               lambda:old.difference(parent,model,games)['kl'])
        check_adam(opt.state_dict()['state'],list(model.parameters()),2*epochs)
        records.append(store.save(run,k,model,opt,old.SET['bc']+2*epochs,rng,signature(parent)))
        nets[k]=model.eval()
    changes={k:old.difference(parent,nets[k],games) for k in history}
    changes['paired']=old.difference(nets['v4_control'],nets['v4_child'],games)
    return lock(store,run,'prior',dict(trace=digest(trace),errors=sorted(errors),history=history,
                                       samples=samples,hits=hits,changes=changes))


# 兩個校正層都從原始父代開始，僅後半抽樣分布不同。回傳新互動及退回證據。
def branches(store,run,rng,nets,adam,records):
    parent=nets['parent']
    version=signature(parent)
    prior_branches(store,run,rng,nets,adam,records)
    greedy=l.collect(parent)
    pool=l.samples(greedy,parent)
    trace=lock(store,run,'greedy-traces',old.trace(greedy,parent,None))
    arrived=sum(e.rows[-1].success for e in greedy)
    history,indices,hits,outputs={},{},{},{}
    for k in ev.NAMES[-2:]:
        model=x.Adapter(parent)
        opt=torch.optim.SGD([model.weight],lr=l.RULES['lr'])
        idx=l.draw(pool,k=='v5_child')
        indices[k]=idx
        hits[k]=sum(i in pool['errors'] for i in idx)
        history[k]=l.calibrate(model,opt,pool,idx)
        if signature(model.base)!=version:
            raise ValueError('凍結父代發生異動')
        records.append(store.save(run,k,model,opt,l.RULES['epochs'],rng,version))
        nets[k]=model.eval()
        outputs[k]=x.correct(pool['z'],pool['phi'],model.weight.detach())
    if indices['v5_control'][:64]!=indices['v5_child'][:64]:
        raise ValueError('對照抽樣不一致')
    rollback,_=restore(store,run,records[1],signature(nets['imitation']),rng)
    if signature(rollback)!=version or signature(parent)!=version or old.difference(parent,rollback,greedy)['l1']!=0:
        raise ValueError('無法還原共同父代')
    changes=l.compare(outputs['v5_control'],outputs['v5_child'])
    changes['l2']=float((nets['v5_control'].weight-nets['v5_child'].weight).detach().norm())
    return lock(store,run,'updates',dict(trace=digest(trace),keys=pool['keys'],errors=pool['errors'],
                history=history,samples=indices,hits=hits,changes=changes,rollback=version,
                parent_arrived=arrived,room=bool(pool['errors']) and arrived<len(greedy)))


# 先以獨佔寫入鎖住預測，再從起點重演與計時。回傳本批結果。
def compare(store,run,split,cases,nets,seeds=None):
    saved=lock(store,run,split+'-predictions',ev.predict(cases,nets))
    result=ev.replay(cases,nets,saved,seeds=seeds)
    result['timing']=ev.timing(cases,nets)
    return lock(store,run,split,result)


# 核對兩代校正策略的三批逐族與合併計時，也包含真正啟動脫困層時的開銷。
def peak(timing,reg,held):
    values=[]
    for profile in (timing,reg['timing'],held['timing']):
        for table in [profile['total'],*(f['models'] for f in profile['families'].values())]:
            values.extend(table[k]['p99_ms'] for k in ev.NAMES[3:])
    for data in (reg,held):
        values.extend(r['p99_ms'] for r in data['recovery'].values() if r['samples'])
    return max(values)


# 保留原配對門檻，另需實際的自主救回、退路改善及停頓保護證據。
def passes(*,vs_prior,autonomous,loops,escape,drift,**limits):
    return (ev.prior.passes(**limits) and vs_prior>0 and autonomous and loops and escape and drift)


# 回傳尚未採用的聯合結果。只在同一批局內計算改善，另列導航救回的實際來源。
def report(reg,held,timing,updates):
    paired=held['paired']
    changed=updates['changes']
    gains=held['gains']
    defused=held['total']['v5_child']['loop_timeout']<held['total']['v4_child']['loop_timeout']
    family=held['families']['escape']['models']
    drift=[d['drift'] for d in (reg,held)]+[r for d in (reg,held) for r in d['actual'].values()]
    stable=all(ev.safe(**d[k]) for d in drift for k in ev.NAMES[-2:])
    stable=stable and all(d['paired']['stay_mean']<=l.RULES['stay'] for d in drift)
    steps=[row for history in updates['history'].values() for row in history]
    stable=stable and all(r['total']['mean']<=l.RULES['kl'] for r in steps)
    focus=(updates['room'] and updates['hits']['v5_child']>updates['hits']['v5_control']
           and changed['different']>0 and changed['l1']>0 and changed['l2']>0
           and held['drift']['paired']['different']>0)
    limits=dict(lower=paired['v5_control']['ci95'][0],worst=min(reg['worst'],held['worst']),
                violations=reg['violations']+held['violations'],p99=peak(timing,reg,held),
                fallback=max(reg['fallback'],held['fallback']),pairs=held['n'],focus=focus,
                kl=max([r['step']['kl'] for r in steps]+[d['drift'][k]['kl'] for d in (reg,held)
                                                         for k in ('v4_control','v4_child')]),
                vs_parent=paired['parent']['delta'],vs_prior=paired['v4_child']['delta'],
                autonomous=bool(gains) and all(g['autonomous'] for g in gains),loops=defused,
                escape=family['v5_child']['arrived']>family['v4_child']['arrived'],drift=stable)
    return dict(primary=ev.RULES['primary'],limits=limits,paired=paired,numeric_gate=passes(**limits),
                results={k:v['reasons'] for k,v in held['total'].items()},
                regression={k:v['arrived'] for k,v in reg['total'].items()},
                autonomous=sum(g['autonomous'] for g in gains),gains=len(gains),adoption=False)


# 單次正式工作只在已核准的工作物件中進行，完成標記最後才寫入。
def verify(root,owner):
    authorized(root,owner)
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    seed=old.SET['init']
    torch.random.default_generator.manual_seed(seed)
    random.seed(seed)
    rng=np.random.default_rng(seed)
    store=Storage(root)
    run=Path(files.safe_write.new_run('policy-v1',root=str(store.runs)))
    store.spec=contract(run)
    lock(store,run,'contract',store.spec)
    nets,adam,records=parent_stage(store,run,rng)
    updates=branches(store,run,rng,nets,adam,records)
    timing=lock(store,run,'timing',ev.timing(s.fixed('demo'),nets))
    reg=compare(store,run,'regression',s.fixed('regression'),nets)
    if reg['total']['fixed']['arrived']!=len(s.fixed('regression')):
        raise ValueError('回歸地圖無法完成')
    frozen=lock(store,run,'freeze',dict(spec=store.spec,versions=ev.versions(nets),regression=digest(reg),
                updates=digest(updates),timing=digest(timing)))
    seeds=[secrets.randbits(53) for _ in range(ev.RULES['seeds'])]
    cases=s.batch('held',seeds)
    origins=s.audit({**s.public(),'held':cases},seeds)['held']
    sealed=lock(store,run,'sealed',dict(seeds=seeds,origins=origins,freeze=digest(frozen)))
    held=compare(store,run,'held',cases,nets,seeds)
    result=lock(store,run,'report',report(reg,held,timing,updates))
    if (contract(run)!=store.spec or ev.versions(nets)!=frozen['versions'] or
            any(store.read(run,k+'.json')!=v for k,v in dict(contract=store.spec,regression=reg,
                freeze=frozen,sealed=sealed,held=held,timing=timing,updates=updates,report=result).items()) or
            any(digest(store.read(run,k+'-predictions.json'))!=v['proof'] for k,v in
                [('regression',reg),('held',held)]) or
            digest(store.read(run,'greedy-traces.json'))!=updates['trace']):
        raise ValueError('凍結後來源、版本或評估紀錄不符')
    store.finish(run,records,protocol='walk-v5',adoption=False,report=digest(result),
                 freeze=digest(frozen),held=digest(held))
    return result
