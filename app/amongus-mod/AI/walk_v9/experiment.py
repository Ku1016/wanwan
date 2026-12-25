"""FR-32　第十二期在同一個受監督程序內比較八種走法，凍結後才取得正式種子。"""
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
    for module in ('policy_v1','walk_v2','walk_v3','walk_v4','walk_v5','walk_v6','walk_v7','walk_v8','walk_v9'):
        paths.extend((ai/module).glob('*.py'))
    code={p.relative_to(ai).as_posix():files.safe_write.sha256(p) for p in paths}
    spec=dict(kind='walk-v9',run=run.name,code=code,data=s.audit(s.public()),splits=s.PARTS,sizes=s.SIZES,
              features=m.CONTRACT,reward=m.RULES,training=old.SET,calibration=prior.RULES,limits=x.LIMITS,
              mapping={k:'v9_child' for k in ev.RULES['refs']},structures=s.NEW,
              rules=ev.RULES,versions=ev.NAMES,cap=CAP,threads=1,device='cpu',
              numpy=str(np.__version__),torch=str(torch.__version__))
    return json.loads(json.dumps(spec,allow_nan=False))


# 只在本輪尚未完成且清單吻合時讀取本輪的父代，回傳已驗證的內容。
def restore(store,run,record,source,rng):
    meta=record['meta']
    if (meta['spec']!=store.spec or store.spec['run']!=run.name or store.spec['kind']!='walk-v9'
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
    return [{k:row[k] for k in ('loss','step','total','raw_step','raw_total','ten_step','ten_total','eleven_step','eleven_total') if k in row}
            for row in history]


# 兩次方向校正供五個決策角色使用，聚焦版的權重只存一份。
def branches(store,run,rng,nets,records):
    parent=nets['parent']
    version=signature(parent)
    greedy=l.collect(parent)
    pool=l.samples(greedy,parent)
    trace=lock(store,run,'greedy-traces',old.trace(greedy,parent,None))
    arrived=sum(e.rows[-1].success for e in greedy)
    history,indices,hits,outputs={},{},{},{}
    for k in ('v9_control','v9_child'):
        model=raw.Adapter(parent)
        opt=torch.optim.SGD([model.weight],lr=prior.RULES['lr'])
        idx=prior.draw(pool,k!='v9_control')
        indices[k]=idx
        hits[k]=sum(i in pool['errors'] for i in idx)
        steps,outputs[k]=l.calibrate(model,opt,pool,idx,k)
        history[k]=metrics(steps)
        if signature(model.base)!=version:
            raise ValueError('凍結父代發生異動')
        records.append(store.save(run,k,model,opt,prior.RULES['epochs'],rng,version))
        nets[k]=model.eval()
    nets['v8_child']=nets['v7_child']=nets['v5_child']=nets['v9_child']
    if indices['v9_control'][:64]!=indices['v9_child'][:64]:
        raise ValueError('對照抽樣不一致')
    rollback,_=restore(store,run,records[1],signature(nets['imitation']),rng)
    if signature(rollback)!=version or signature(parent)!=version or l.distance(parent,rollback,greedy)!=0:
        raise ValueError('無法還原共同父代')
    a,b=ev.NAMES[-2:]
    changes=prior.compare(outputs[a],outputs[b])
    changes['l2']=float((nets[a].weight-nets[b].weight).detach().norm())
    changes['selected']=int((x.pick(pool['z'],outputs[a],True)!=x.pick(pool['z'],outputs[b],True)).sum())
    return lock(store,run,'updates',dict(trace=digest(trace),keys=pool['keys'],errors=pool['errors'],
                history=history,samples=indices,hits=hits,
                ppo=digest(store.read(run,'parent-traces.json')),training=digest(store.read(run,'history.json')),
                changes=changes,rollback=version,parent_arrived=arrived,
                room=bool(pool['errors']) and arrived<len(greedy)))


# 先以獨佔寫入鎖住預測，再從起點重演與計時。回傳本批結果。
def compare(store,run,split,cases,nets,seeds=None):
    saved=lock(store,run,split+'-predictions',ev.predict(cases,nets))
    result=ev.replay(cases,nets,saved,seeds=seeds)
    result['timing']=ev.timing(cases,nets)
    return lock(store,run,split,result)


# 檢查本期每個校正版本、圖族及實際脫困耗時，回傳最大的 P99。
def peak(timing,reg,held):
    values=[]
    for profile in (timing,reg['timing'],held['timing']):
        for table in [profile['total'],*(f['models'] for f in profile['families'].values())]:
            values.extend(table[k]['p99_ms'] for k in ev.NAMES[3:])
    for data in (reg,held):
        values.extend(r['p99_ms'] for r in data['recovery'].values() if r['samples'])
    if not all(math.isfinite(v) and v>=0 for v in values):
        raise ValueError('計時超出範圍')
    return max(values)


# 同批三版均須逐項通過，任何一個基準在繞圈局數或標記打平都不得通過。
def progress(eighth,tenth,eleventh,child):
    more=('direct','arrived')
    less=('loop_timeout','long_frames','navigation','fallback')
    strict=ev.RULES['strict']
    refs=(eighth,tenth,eleventh)
    if not all(type(r[k]) in (float,int) and math.isfinite(r[k]) and r[k]>=0
               for r in (*refs,child) for k in (*more,*less,*strict)):
        return False
    return all(all(child[k]>=ref[k] for k in more)
               and all(child[k]<=ref[k] for k in less)
               and all(child[k]<ref[k] for k in strict) for ref in refs)


# 保留原本自主、逐族、延遲與安全門檻，主比較使用無代步抵達率。
def passes(*,baselines,autonomous,drift,consecutive,early,**limits):
    return (ev.prior.passes(**limits)
            and all(v is True for v in (baselines,autonomous,drift,consecutive,early)))


# 彙整事先鎖定的指標。工程與模型成績分開，無論結果如何均不切換權重。
def report(reg,held,timing,updates):
    paired=held['paired']
    changed=updates['changes']
    gains=held['gains']
    total=held['total']
    drift=[d['drift'] for d in (reg,held)]+[r for d in (reg,held) for r in d['actual'].values()]
    stable=all(ev.safe(**d[k]) for d in drift for k in ev.METERED)
    stable=stable and all(d['paired']['stay_mean']<=prior.RULES['stay'] for d in drift)
    steps=[r for history in updates['history'].values() for r in history]
    stable=stable and all(r['total']['mean']<=prior.RULES['kl'] for r in steps)
    focus=(updates['room'] and updates['hits']['v9_child']>updates['hits']['v9_control']
           and changed['selected']>0 and changed['l1']>0 and changed['l2']>0
           and held['drift']['paired']['selected']>0)
    limits=dict(lower=held['direct']['v9_control']['ci95'][0],worst=min(reg['worst'],held['worst']),
                violations=reg['violations']+held['violations'],p99=peak(timing,reg,held),
                fallback=max(reg['fallback'],held['fallback']),pairs=held['n'],focus=focus,
                kl=max(r[f]['kl'] for r in steps for f in ('step','ten_step','eleven_step','raw_step') if f in r),
                vs_parent=paired['parent']['delta'],
                autonomous=bool(gains) and all(g['autonomous'] for g in gains),
                baselines=progress(total['v5_child'],total['v7_child'],total['v8_child'],total['v9_child']),
                drift=stable,consecutive=held['followed']>0,early=held['early_direct']>0)
    return dict(primary=ev.RULES['primary'],limits=limits,paired=paired,direct=held['direct'],
                numeric_gate=passes(**limits),results={k:v['reasons'] for k,v in total.items()},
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
    # 正式成績鎖定後才做自發抽樣觀察，不將抽樣局加入門檻或更新。
    probes=lock(store,run,'probes',[ev.probe(c,nets,i) for i,c in enumerate(s.fixed('regression'))])
    if (contract(run)!=store.spec or ev.versions(nets)!=frozen['versions'] or
            any(store.read(run,k+'.json')!=v for k,v in dict(contract=store.spec,regression=reg,
                freeze=frozen,sealed=sealed,held=held,timing=timing,updates=updates,report=result,probes=probes).items()) or
            any(digest(store.read(run,k+'-predictions.json'))!=v['proof'] for k,v in
                [('regression',reg),('held',held)]) or
            digest(store.read(run,'greedy-traces.json'))!=updates['trace'] or
            digest(store.read(run,'parent-traces.json'))!=updates['ppo'] or
            digest(store.read(run,'history.json'))!=updates['training']):
        raise ValueError('凍結後來源、版本或評估紀錄不符')
    store.finish(run,records,protocol='walk-v9',adoption=False,report=digest(result),
                 freeze=digest(frozen),held=digest(held),probes=digest(probes))
    return result
