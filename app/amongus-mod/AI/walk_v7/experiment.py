"""FR-32　第十期在同一個受監督程序內比較八種走法，凍結後才取得正式種子。"""
import copy
import hashlib
import io
import math
import json
from pathlib import Path
import random
import secrets

import numpy as np
import torch
from policy_v1 import files
from policy_v1.model import signature
from policy_v1.schema import digest
from walk_v3.experiment import lock
from walk_v5 import escape as raw,learn as prior
from walk_v5.experiment import Storage,unpack
from walk_v4 import learn as old, motion as m
from . import evaluate as ev, escape as x, learn as l, scenes as s
from .__main__ import authorized, CAP


# 在首個更新之前鎖住所有依賴、公開資料、表示方式與判定規則。
def contract(run):
    ai=Path(__file__).resolve().parent.parent
    paths=[ai/'safe_write.py']
    for module in ('policy_v1','walk_v2','walk_v3','walk_v4','walk_v5','walk_v6','walk_v7'):
        paths.extend((ai/module).glob('*.py'))
    code={p.relative_to(ai).as_posix():files.safe_write.sha256(p) for p in paths}
    spec=dict(kind='walk-v7',run=run.name,code=code,data=s.audit(s.public()),splits=s.PARTS,sizes=s.SIZES,
              features=m.CONTRACT,reward=m.RULES,training=old.SET,calibration=prior.RULES,limits=x.LIMITS,
              mapping=dict(v5_child='v7_child',refund='v6_child'),
              rules=ev.RULES,versions=ev.NAMES,cap=CAP,threads=1,device='cpu',
              numpy=str(np.__version__),torch=str(torch.__version__))
    return json.loads(json.dumps(spec,allow_nan=False))


# 只在本輪尚未完成且清單吻合時讀取本輪的父代，回傳已驗證的內容。
def restore(store,run,record,source,rng):
    meta=record['meta']
    if (meta['spec']!=store.spec or store.spec['run']!=run.name or store.spec['kind']!='walk-v7'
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


# 新示範與 PPO 開發互動各走一次。回傳初始三版、核對優化器後的存檔清單。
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
                             lambda:l.distance(before,net,dev))
    imitation=copy.deepcopy(net).eval()
    first=store.save(run,'imitation',net,opt,bc,rng,'0'*64)
    episodes=l.collect(net,old.SET['parent_seed'])
    lock(store,run,'parent-traces',old.trace(episodes,net,old.SET['parent_seed']))
    opt=torch.optim.Adam(net.parameters(),lr=old.SET['lr'])
    history+=old.limited(epochs,lambda:l.update(net,opt,episodes),
                         lambda:l.distance(imitation,net,episodes))
    second=store.save(run,'parent',net,opt,bc+epochs,rng,signature(imitation))
    parent,adam=restore(store,run,second,signature(imitation),rng)
    if (signature(net)!=signature(parent) or
            any(not torch.equal(a[k],b[k]) for a,b in zip(opt.state.values(),adam.state.values(),strict=True)
                for k in ('step','exp_avg','exp_avg_sq'))):
        raise ValueError('父代還原與訓練終點不同')
    lock(store,run,'history',history)
    return dict(fixed=None,imitation=imitation,parent=parent),[first,second]


# 記錄只列損失及統計。方向權重與優化器只能進隔離檢查點。
def metrics(history):
    return [{k:row[k] for k in ('loss','step','total','raw_step','raw_total') if k in row}
            for row in history]


# 三次方向校正供五個決策角色使用，診斷版不多做任何一次更新。
def branches(store,run,rng,nets,records):
    parent=nets['parent']
    version=signature(parent)
    greedy=l.collect(parent)
    original,limited=l.samples(greedy,parent)
    trace=lock(store,run,'greedy-traces',old.trace(greedy,parent,None))
    arrived=sum(e.rows[-1].success for e in greedy)
    history,indices,hits,outputs={},{},{},{}
    for k in ('v6_child','v7_control','v7_child'):
        pool=limited if k=='v6_child' else original
        model=raw.Adapter(parent)
        opt=torch.optim.SGD([model.weight],lr=prior.RULES['lr'])
        idx=prior.draw(pool,k!='v7_control')
        indices[k]=idx
        hits[k]=sum(i in pool['errors'] for i in idx)
        if k=='v6_child':
            steps=l.prepaid(model,opt,pool,idx)
        else:
            steps,outputs[k]=l.calibrate(model,opt,pool,idx,k)
        history[k]=metrics(steps)
        if signature(model.base)!=version:
            raise ValueError('凍結父代發生異動')
        records.append(store.save(run,k,model,opt,prior.RULES['epochs'],rng,version))
        nets[k]=model.eval()
    nets['refund']=nets['v6_child']
    nets['v5_child']=nets['v7_child']
    _,diagnostic=l.projected(original,nets['refund'].weight,'refund')
    if (indices['v7_control'][:64]!=indices['v7_child'][:64] or indices['v6_child']!=indices['v7_child']):
        raise ValueError('對照抽樣不一致')
    rollback,_=restore(store,run,records[1],signature(nets['imitation']),rng)
    if signature(rollback)!=version or signature(parent)!=version or l.distance(parent,rollback,greedy)!=0:
        raise ValueError('無法還原共同父代')
    a,b=ev.NAMES[-2:]
    changes=prior.compare(outputs[a],outputs[b])
    changes['l2']=float((nets[a].weight-nets[b].weight).detach().norm())
    changes['selected']=int((x.pick(original['z'],outputs[a],True)!=x.pick(original['z'],outputs[b],True)).sum())
    return lock(store,run,'updates',dict(trace=digest(trace),keys=original['keys'],errors=original['errors'],
                history=history,samples=indices,hits=hits,refund=diagnostic,
                ppo=digest(store.read(run,'parent-traces.json')),training=digest(store.read(run,'history.json')),
                changes=changes,rollback=version,parent_arrived=arrived,
                room=bool(original['errors']) and arrived<len(greedy)))


# 先以獨佔寫入鎖住預測，再從起點重演與計時。回傳本批結果。
def compare(store,run,split,cases,nets,seeds=None):
    saved=lock(store,run,split+'-predictions',ev.predict(cases,nets))
    result=ev.replay(cases,nets,saved,seeds=seeds)
    result['timing']=ev.timing(cases,nets)
    return lock(store,run,split,result)


# 核對三代校正策略的三批逐族與合併計時，也包含真正啟動脫困層時的開銷。
def peak(timing,reg,held):
    values=[]
    for profile in (timing,reg['timing'],held['timing']):
        for table in [profile['total'],*(f['models'] for f in profile['families'].values())]:
            values.extend(table[k]['p99_ms'] for k in ev.NAMES[3:])
    for data in (reg,held):
        values.extend(r['p99_ms'] for r in data['recovery'].values() if r['samples'])
    return max(values)


# 基準大於零須嚴格下降，原本為零時須維持零。拒絕沒有分母的資料。
def reduced(before,after):
    return (all(type(v) in (int,float) and math.isfinite(v) and v>=0 for v in (before,after))
            and (after<before or after==before==0))


# 工程檢查和模型表現分開。每個實驗條件均須有肯定的證據。
def passes(*,vs_prior,vs_ninth,autonomous,loops,navigation,drift,consecutive,**limits):
    return (ev.prior.passes(**limits) and all(math.isfinite(v) and v>0 for v in (vs_prior,vs_ninth))
            and all(v is True for v in (autonomous,loops,navigation,drift,consecutive)))


# 使用同批重建的參照，逐族和合併都檢查；單獨報告只改扣款的抵達差。
def report(reg,held,timing,updates):
    paired=held['paired']
    changed=updates['changes']
    gains=held['gains']
    total=held['total']
    after=total['v7_child']
    drift=[d['drift'] for d in (reg,held)]+[r for d in (reg,held) for r in d['actual'].values()]
    stable=all(ev.safe(**d[k]) for d in drift for k in ('v6_child',*ev.METERED))
    stable=stable and all(d['paired']['stay_mean']<=prior.RULES['stay'] for d in drift)
    steps=[r for history in updates['history'].values() for r in history]
    stable=stable and all(r['total']['mean']<=prior.RULES['kl'] for r in steps)
    focus=(updates['room'] and updates['hits']['v7_child']>updates['hits']['v7_control']
           and changed['selected']>0 and changed['l1']>0 and changed['l2']>0
           and held['drift']['paired']['selected']>0)

    # 相對八期和九期各自下降，基準為零則保持零。
    def improves(*fields):
        return all(reduced(total[k][f],after[f]) for f in fields for k in ('v5_child','v6_child'))

    limits=dict(lower=paired['v7_control']['ci95'][0],worst=min(reg['worst'],held['worst']),
                violations=reg['violations']+held['violations'],p99=peak(timing,reg,held),
                fallback=max(reg['fallback'],held['fallback']),pairs=held['n'],focus=focus,
                kl=max(r['step']['kl'] for r in steps),vs_parent=paired['parent']['delta'],
                vs_prior=paired['v5_child']['delta'],vs_ninth=paired['v6_child']['delta'],
                autonomous=bool(gains) and all(g['autonomous'] for g in gains),
                loops=improves('loop','loop_timeout'),navigation=improves('navigation','fallback'),
                drift=stable,consecutive=held['followed']>0)
    delta=[r['refund']['arrived']-r['v6_child']['arrived'] for r in held['details']]
    return dict(primary=ev.RULES['primary'],limits=limits,paired=paired,numeric_gate=passes(**limits),
                refund=dict(gained=delta.count(1),lost=delta.count(-1),delta=sum(delta)/len(delta)),
                results={k:v['reasons'] for k,v in total.items()},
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
    nets,records=parent_stage(store,run,rng)
    updates=branches(store,run,rng,nets,records)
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
            digest(store.read(run,'greedy-traces.json'))!=updates['trace'] or
            digest(store.read(run,'parent-traces.json'))!=updates['ppo'] or
            digest(store.read(run,'history.json'))!=updates['training']):
        raise ValueError('凍結後來源、版本或評估紀錄不符')
    store.finish(run,records,protocol='walk-v7',adoption=False,report=digest(result),
                 freeze=digest(frozen),held=digest(held))
    return result
