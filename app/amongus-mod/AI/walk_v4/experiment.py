"""FR-32　受管的單次離線對照。只還原本次檢查點，從不採用候選。"""
from pathlib import Path
import copy
import hashlib
import io
import json
import math
import random
import secrets

import numpy as np
import torch

from policy_v1 import files
from policy_v1.schema import digest
from policy_v1.model import signature
from walk_v3.experiment import check_adam,lock
from . import motion as m,scenes as s, learn as l, evaluate as ev
from .__main__ import authorized,CAP


# 把模仿與後續 PPO 的步數分開，模仿完成時只重建一次 Adam。
def progress(name):
    if name not in ev.NAMES[1:]:
        raise ValueError('不明的走位版本')
    bc,epochs=l.SET['bc'],l.SET['epochs']
    steps={'imitation':0,'parent':epochs,'control':2*epochs,'child':2*epochs}[name]
    return bc+steps,steps or bc


# 檢查點來自本次工作記憶體內持有的清單，拒絕其他輪次和完成後重開。
def restore(store,run,record,source,rng):
    name='parent'
    step,adam_step=progress(name)
    meta=record['meta']
    if (meta['spec']!=store.spec or store.spec['kind']!='walk-v4' or store.spec['run']!=run.name
            or meta['name']!=name or meta['step']!=step or meta['source']!=source
            or record['file']!='parent.pt' or store.path(run,'run.json').exists()
            or store.read(run,'parent.json')!=record):
        raise ValueError('父代來源、輪次或契約不符')
    p=store.path(run,'parent.pt')
    if p.stat().st_size>16_000_000:
        raise ValueError('父代檔案超量')
    raw=p.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=record['sha256']:
        raise ValueError('父代檢查點已變動')
    state=torch.load(io.BytesIO(raw),weights_only=True,map_location='cpu')
    if state['meta']!=meta:
        raise ValueError('版本內外不一致')
    with torch.random.fork_rng(devices=[]):
        net=m.Policy()
    for k,ref in net.state_dict().items():
        files.tensor(state['model'][k],ref)
    net.load_state_dict(state['model'],strict=True)
    if signature(net)!=meta['model']:
        raise ValueError('還原張量不符')
    opt=torch.optim.Adam(net.parameters(),lr=l.SET['lr'])
    saved=state['optimizer']
    if saved['param_groups']!=opt.state_dict()['param_groups']:
        raise ValueError('優化器設定不相容')
    check_adam(saved['state'],list(net.parameters()),adam_step)
    opt.load_state_dict(saved)
    if (not torch.equal(state['torch'],torch.get_rng_state()) or state['python']!=random.getstate()
            or state['numpy']!=rng.bit_generator.state):
        raise ValueError('父代隨機狀態與本次固定來源不符')
    return net.eval(),opt


# 鎖住實際相依的來源、資料與數值規則，JSON 正規化後供回讀精確比對。
def contract(store,run):
    here=Path(__file__).parent
    paths=[*here.glob('*.py'),*(here.parent/'walk_v2').glob('*.py'),
           *(here.parent/'walk_v3').glob('*.py'),here.parent/'safe_write.py']
    code={p.relative_to(here.parent).as_posix():files.safe_write.sha256(p) for p in paths}
    spec=dict(kind='walk-v4',run=run.name,code=code,common=files.sources(),
              data=s.audit(s.public()),splits=s.PARTS,features=m.CONTRACT,reward=m.RULES,
              training=l.SET,rules=ev.RULES,versions=ev.NAMES,cap=CAP,threads=1,device='cpu',
              numpy=str(np.__version__),torch=str(torch.__version__))
    return json.loads(json.dumps(spec,allow_nan=False))


# 保存整批發生在評分前的決策，回讀後以相同網路逐步從起點重演。
def compare(store,run,label,cases,nets,seeds=None):
    predictions=lock(store,run,label+'-predictions',ev.predict(cases,nets))
    result=ev.replay(cases,nets,predictions,seeds=seeds)
    result['proof']=digest(predictions)
    result['timing']=ev.timing(cases,nets)
    return lock(store,run,label,result)


# 必須還有抵達率改善空間且有可確認失誤，才可把成效歸因於校正。
def has_room(arrived,total,errors):
    return 0<=arrived<total and errors>0


# 先由固定示範及新互動建立 PPO 父代。每次模仿與上一步比，PPO 則對凍結模仿版。
def parent_stage(store,run,rng):
    teacher=tuple(m.play(scene) for scene in s.fixed('demo'))
    if any(not e.rows[-1].success or e.errors for e in teacher):
        raise ValueError('教師未抵達或路線有誤')
    net=m.Policy()
    dev=tuple(m.play(c) for c in s.fixed('dev'))
    opt=torch.optim.Adam(net.parameters(),lr=l.SET['bc_lr'])
    history=[]
    for _ in range(l.SET['bc']):
        prior=copy.deepcopy(net).eval()
        history.extend(l.limited(1,lambda:l.update(net,opt,teacher,demo=True),
                                  lambda:l.difference(prior,net,dev)['kl']))
    imitation=copy.deepcopy(net).eval()
    first=store.save(run,'imitation',net,opt,progress('imitation')[0],rng,'0'*64)
    episodes=l.collect(net,l.SET['parent_seed'])
    lock(store,run,'parent-traces',l.trace(episodes,net,l.SET['parent_seed']))
    opt=torch.optim.Adam(net.parameters(),lr=l.SET['lr'])
    history.extend(l.limited(l.SET['epochs'],lambda:l.update(net,opt,episodes),
                             lambda:l.difference(imitation,net,episodes)['kl']))
    second=store.save(run,'parent',net,opt,progress('parent')[0],rng,signature(imitation))
    parent,parent_opt=restore(store,run,second,signature(imitation),rng)
    if (signature(net)!=signature(parent) or
            any(not torch.equal(a[k],b[k]) for a,b in zip(opt.state.values(),parent_opt.state.values(),strict=True)
                for k in ('step','exp_avg','exp_avg_sq'))):
        raise ValueError('重開父代不一致')
    lock(store,run,'history',history)
    return dict(fixed=None,imitation=imitation,parent=parent),parent_opt,[first,second]


# 兩個分支使用完全相同的當前策略樣本和優化器起點，只有校正索引不同。
def branches(store,run,rng,nets,opt,records):
    parent=nets['parent']
    version=signature(parent)
    episodes=l.collect(parent,l.SET['branch_seed'])
    l.verify(episodes)
    parents=[ev.grade(m.play(c,parent)) for c in s.fixed('dev')]
    arrived=sum(g['arrived'] for g in parents)
    trace=lock(store,run,'branch-traces',l.trace(episodes,parent,l.SET['branch_seed']))
    indices={k:l.draw(episodes,k=='child') for k in ('control','child')}
    errors={(i,j) for i,e in enumerate(episodes) for j in e.errors}
    hits={k:sum(pair in errors for pair in ix) for k,ix in indices.items()}
    diagnosis=lock(store,run,'diagnosis',dict(parent=version,batch=digest(trace),errors=sorted(errors),
                   samples=indices,hits=hits,count=len(errors),parent_games=parents,parent_arrived=arrived,
                   room=has_room(arrived,len(parents),len(errors)),focus=hits['child']>hits['control']))
    history={}
    for name in ('control','child'):
        net=copy.deepcopy(parent)
        optimizer=torch.optim.Adam(net.parameters(),lr=l.SET['lr'])
        optimizer.load_state_dict(copy.deepcopy(opt.state_dict()))
        ix=indices[name]
        history[name]=l.limited(l.SET['epochs'],lambda:l.update(net,optimizer,episodes,ix),
                                lambda:l.difference(parent,net,episodes)['kl'])
        step,age=progress(name)
        check_adam(optimizer.state_dict()['state'],list(net.parameters()),age)
        records.append(store.save(run,name,net,optimizer,step,rng,version))
        nets[name]=net.eval()
    rollback,_=restore(store,run,records[1],signature(nets['imitation']),rng)
    if (version!=signature(parent) or version!=signature(rollback)
            or l.difference(parent,rollback,episodes)['l1']!=0):
        raise ValueError('父代已改變或無法退回')
    changes={k:l.difference(parent,nets[k],episodes) for k in ('control','child')}
    changes['paired']=l.difference(nets['control'],nets['child'],episodes)
    lock(store,run,'updates',dict(history=history,changes=changes,rollback=version))
    return changes,diagnosis


# 只有完成固定回歸與版本鎖定後才抽四個獨立種子，不接受外部試題或換批。
def held_stage(store,run,nets,regression):
    frozen=lock(store,run,'freeze',dict(spec=store.spec,versions=ev.versions(nets),regression=digest(regression)))
    seeds=[secrets.randbits(53) for _ in range(ev.RULES['seeds'])]
    cases=s.batch('held',seeds)
    manifest=s.audit({**s.public(),'held':cases},seeds)
    sealed=lock(store,run,'sealed',dict(freeze=digest(frozen),seeds=seeds,origins=manifest['held']))
    held=compare(store,run,'held',cases,nets,seeds)
    if (store.read(run,'sealed.json')!=sealed or store.read(run,'freeze.json')!=frozen
            or contract(store,run)!=frozen['spec'] or ev.versions(nets)!=frozen['versions']
            or store.read(run,'regression.json')!=regression):
        raise ValueError('凍結後證據不符')
    return held


# 取示範、固定回歸、未見圖及其每個圖族的校正兩版最慢 P99。
def peak_latency(*profiles):
    values=[]
    for t in profiles:
        if not t['families']:
            raise ValueError('圖族耗時缺漏')
        for group in [t['total'],*(r['models'] for r in t['families'].values())]:
            values.extend(group[k]['p99_ms'] for k in ('control','child'))
    if not values or not all(math.isfinite(x) and x>=0 for x in values):
        raise ValueError('耗時無效')
    return max(values)


# 固定回歸、未見圖、時限與分布分開核實。無足夠差異時維持現行。
def summary(held,reg,timing,changes,diagnosis):
    limits=dict(lower=held['ci95'][0],worst=min(held['worst'],reg['worst']),
                violations=reg['violations']+held['violations'],
                p99=peak_latency(timing,reg['timing'],held['timing']),
                fallback=max(held['fallback'],reg['fallback']),
                kl=max(held['kl'],reg['kl'],changes['control']['kl'],changes['child']['kl']),
                pairs=held['n'],vs_parent=held['vs_parent'],
                focus=diagnosis['room'] and diagnosis['focus'] and all(changes[k]['l2']>0 and changes[k]['l1']>0
                                                 for k in ('child','paired')))
    return dict(primary=ev.RULES['primary'],delta=held['primary'],ci95=held['ci95'],
                gap=held['gap'],closer_than_parent=held['closer_than_parent'],
                results={k:r['reasons'] for k,r in held['total'].items()},
                regression={k:r['arrived'] for k,r in reg['total'].items()},
                limits=limits,diagnosed=diagnosis['count'],hits=diagnosis['hits'],changes=changes,
                room=diagnosis['room'],dev_parent_arrived=diagnosis['parent_arrived'],
                numeric_gate=ev.passes(**limits),adoption=False)


# 受監督子程序的唯一正式入口。所有檔案僅在本次隔離根，完成標記最後寫。
def verify(root,owner):
    authorized(root,owner)
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    torch.random.default_generator.manual_seed(l.SET['init'])
    random.seed(l.SET['init'])
    rng=np.random.default_rng(l.SET['init'])
    store=files.Storage(root)
    run=Path(files.safe_write.new_run('policy-v1',root=str(store.runs)))
    store.spec=contract(store,run)
    lock(store,run,'contract',store.spec)
    nets,opt,records=parent_stage(store,run,rng)
    changes,diagnosis=branches(store,run,rng,nets,opt,records)
    timing=lock(store,run,'timing',ev.timing(s.fixed('demo'),nets))
    reg=compare(store,run,'regression',s.fixed('regression'),nets)
    if reg['total']['fixed']['arrived']!=reg['n']:
        raise ValueError('固定回歸路線未通')
    held=held_stage(store,run,nets,reg)
    report=summary(held,reg,timing,changes,diagnosis)
    lock(store,run,'report',report)
    if (store.read(run,'contract.json')!=store.spec or store.read(run,'held.json')!=held
            or store.read(run,'timing.json')!=timing or digest(store.read(run,'report.json'))!=digest(report)
            or any(digest(store.read(run,k+'-predictions.json'))!=result['proof']
                   for k,result in [('regression',reg),('held',held)])):
        raise ValueError('原始契約已異動')
    store.finish(run,records,protocol='walk-v4',adoption=False,report=digest(report),
                 freeze=digest(store.read(run,'freeze.json')),held=digest(held))
    return report
