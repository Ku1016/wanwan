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
from walk_v2 import motion as m, training as old
from . import scenes as s, diagnose as d, learn as l, evaluate as ev
from .__main__ import authorized,CAP


# 把模仿與後續 PPO 的步數分開，模仿完成時只重建一次 Adam。
def progress(name):
    if name not in ev.NAMES[1:]:
        raise ValueError('不明的走位版本')
    bc,epochs=l.SET['bc'],l.SET['epochs']
    steps={'imitation':0,'parent':epochs,'control':2*epochs,'child':2*epochs}[name]
    return bc+steps,steps or bc


# 逐一核對 Adam 的步數、動量形狀與有限值。整個 PPO 網路都要能續練。
def check_adam(state,params,steps):
    if set(state)!=set(range(len(params))):
        raise ValueError('優化器狀態缺漏')
    for i,entry in state.items():
        if set(entry)!={'step','exp_avg','exp_avg_sq'}:
            raise ValueError('優化器欄位不符')
        files.tensor(entry['step'],torch.tensor(0.))
        for k in ('exp_avg','exp_avg_sq'):
            files.tensor(entry[k],params[i])
        if entry['step'].item()!=steps or (entry['exp_avg_sq']<0).any():
            raise ValueError('優化器進度或二階矩無效')


# 檢查點來自本次工作記憶體內持有的清單，拒絕其他輪次和完成後重開。
def restore(store,run,record,source):
    name='parent'
    step,adam_step=progress(name)
    meta=record['meta']
    if (meta['spec']!=store.spec or store.spec['kind']!='walk-v3' or store.spec['run']!=run.name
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
    torch.Generator().set_state(state['torch'])
    random.Random().setstate(state['python'])
    np.random.default_rng(0).bit_generator.state=state['numpy']
    return net.eval(),opt


# 鎖住實際相依的來源、資料與數值規則，JSON 正規化後供回讀精確比對。
def contract(store,run):
    here=Path(__file__).parent
    paths=[*here.glob('*.py'),*(here.parent/'walk_v2').glob('*.py'),here.parent/'safe_write.py']
    code={p.relative_to(here.parent).as_posix():files.safe_write.sha256(p) for p in paths}
    spec=dict(kind='walk-v3',run=run.name,code=code,common=files.sources(),
              data=s.audit(s.public()),splits=s.PARTS,features=m.CONTRACT,reward=d.RULES,
              training=l.SET,rules=ev.RULES,versions=ev.NAMES,cap=CAP,threads=1,device='cpu',
              numpy=str(np.__version__),torch=str(torch.__version__))
    return json.loads(json.dumps(spec,allow_nan=False))


# 儲存前後比對內容指紋，未完成不寫輪次完成標記。
def lock(store,run,name,value):
    proof=digest(value)
    store.write(run,name+'.json',value)
    saved=store.read(run,name+'.json')
    if digest(saved)!=proof:
        raise ValueError('隔離證據無法回讀')
    return saved


# 保存整批發生在評分前的決策，回讀後以相同網路逐步從起點重演。
def compare(store,run,label,cases,nets,seeds=None):
    predictions=lock(store,run,label+'-predictions',ev.predict(cases,nets))
    result=ev.replay(cases,nets,predictions,seeds=seeds)
    result['proof']=digest(predictions)
    result['timing']=ev.timing(cases,nets)
    return lock(store,run,label,result)


# 張量與同觀察分布的變化各自計算，不能以檔案變動代替。
def difference(a,b,episodes):
    l2=math.sqrt(sum(float((p.detach()-q.detach()).square().sum())
                     for p,q in zip(a.parameters(),b.parameters(),strict=True)))
    rows=[old.shadow(e.rows,a,b) for e in episodes]
    return dict(l2=l2,l1=max(r['l1'] for r in rows),kl=max(r['kl'] for r in rows),
                different=sum(r['different'] for r in rows),decisions=sum(r['decisions'] for r in rows))


# 先由固定示範及新互動建立 PPO 父代。每次模仿與上一步比，PPO 則對凍結模仿版。
def parent_stage(store,run,rng):
    teacher=tuple(d.play(s.trainable(scene,'demo')) for scene in s.fixed('demo'))
    if any(not e.rows[-1].success or e.errors for e in teacher):
        raise ValueError('教師未抵達或路線有誤')
    net=m.Policy()
    obs=teacher[0].rows[0].obs
    cold=old.latency(net,obs)
    opt=torch.optim.Adam(net.parameters(),lr=l.SET['bc_lr'])
    history=[]
    for _ in range(l.SET['bc']):
        prior=copy.deepcopy(net).eval()
        history.extend(l.limited(1,lambda:l.update(net,opt,teacher,demo=True),
                                  lambda:l.kl(prior,net,teacher)))
    imitation=copy.deepcopy(net).eval()
    first=store.save(run,'imitation',net,opt,progress('imitation')[0],rng,'0'*64)
    episodes=l.collect(net,l.SET['parent_seed'])
    lock(store,run,'parent-traces',l.trace(episodes,net,l.SET['parent_seed']))
    opt=torch.optim.Adam(net.parameters(),lr=l.SET['lr'])
    history.extend(l.limited(l.SET['epochs'],lambda:l.update(net,opt,episodes),
                             lambda:l.kl(imitation,net,episodes)))
    second=store.save(run,'parent',net,opt,progress('parent')[0],rng,signature(imitation))
    parent,parent_opt=restore(store,run,second,signature(imitation))
    if signature(net)!=signature(parent):
        raise ValueError('重開父代不一致')
    lock(store,run,'history',history)
    return dict(fixed=None,imitation=imitation,parent=parent),parent_opt,[first,second],obs,cold


# 兩個分支使用完全相同的當前策略樣本和優化器起點，只有校正索引不同。
def branches(store,run,rng,nets,opt,records):
    parent=nets['parent']
    version=signature(parent)
    episodes=l.collect(parent,l.SET['branch_seed'])
    trace=lock(store,run,'branch-traces',l.trace(episodes,parent,l.SET['branch_seed']))
    indices={k:l.draw(episodes,k=='child') for k in ('control','child')}
    errors={(i,j) for i,e in enumerate(episodes) for j in e.errors}
    hits={k:sum(pair in errors for pair in ix) for k,ix in indices.items()}
    diagnosis=lock(store,run,'diagnosis',dict(parent=version,batch=digest(trace),errors=sorted(errors),
                   samples=indices,hits=hits,count=len(errors),focus=hits['child']>hits['control']))
    history={}
    for name in ('control','child'):
        net=copy.deepcopy(parent)
        optimizer=torch.optim.Adam(net.parameters(),lr=l.SET['lr'])
        optimizer.load_state_dict(copy.deepcopy(opt.state_dict()))
        ix=indices[name]
        history[name]=l.limited(l.SET['epochs'],lambda:l.update(net,optimizer,episodes,ix),
                                lambda:l.kl(parent,net,episodes))
        step,age=progress(name)
        check_adam(optimizer.state_dict()['state'],list(net.parameters()),age)
        records.append(store.save(run,name,net,optimizer,step,rng,version))
        nets[name]=net.eval()
    rollback,_=restore(store,run,records[1],signature(nets['imitation']))
    if (version!=signature(parent) or version!=signature(rollback)
            or difference(parent,rollback,episodes)['l1']!=0):
        raise ValueError('父代已改變或無法退回')
    changes={k:difference(parent,nets[k],episodes) for k in ('control','child')}
    changes['paired']=difference(nets['control'],nets['child'],episodes)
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


# 補看回歸、未見圖整體與逐族的含特徵決策 P99，原示範推論上限也繼續檢查。
def peak_latency(timing,reg,held):
    candidates=('control','child')
    values=[timing[k]['full']['p99_ms'] for k in candidates]
    for result in (reg,held):
        groups=result['timing']['families']
        if not groups or set(groups)!=set(result['families']):
            raise ValueError('圖族計時不完整')
        for models in [result['timing']['total'],*(g['models'] for g in groups.values())]:
            values.extend(models[k]['p99_ms'] for k in candidates)
    if not all(math.isfinite(v) and v>=0 for v in values):
        raise ValueError('無效推論耗時')
    return max(values)


# 固定回歸、未見圖、時限與分布分開核實。無足夠差異時維持現行。
def summary(held,reg,timing,changes,diagnosis):
    limits=dict(lower=held['ci95'][0],worst=min(held['worst'],reg['worst']),
                violations=reg['violations']+held['violations'],
                p99=peak_latency(timing,reg,held),
                fallback=max(held['fallback'],reg['fallback']),
                kl=max(held['kl'],reg['kl'],changes['control']['kl'],changes['child']['kl']),
                pairs=held['n'],vs_parent=held['vs_parent'],
                focus=diagnosis['focus'] and all(changes[k]['l2']>0 and changes[k]['l1']>0
                                                 for k in ('child','paired')))
    return dict(primary=ev.RULES['primary'],delta=held['primary'],ci95=held['ci95'],
                gap=held['gap'],closer_than_parent=held['closer_than_parent'],
                results={k:r['reasons'] for k,r in held['total'].items()},
                regression={k:r['arrived'] for k,r in reg['total'].items()},
                limits=limits,diagnosed=diagnosis['count'],hits=diagnosis['hits'],changes=changes,
                numeric_gate=ev.passes(**limits),adoption=False)


# 受監督子程序的唯一正式入口。所有檔案僅在本次隔離根，完成標記最後寫。
def verify(root,owner):
    authorized(root,owner)
    torch.set_num_threads(1)
    torch.random.default_generator.manual_seed(l.SET['init'])
    random.seed(l.SET['init'])
    rng=np.random.default_rng(l.SET['init'])
    store=files.Storage(root)
    run=Path(files.safe_write.new_run('policy-v1',root=str(store.runs)))
    store.spec=contract(store,run)
    lock(store,run,'contract',store.spec)
    nets,opt,records,obs,cold=parent_stage(store,run,rng)
    changes,diagnosis=branches(store,run,rng,nets,opt,records)
    timing={k:old.latency(net,obs) for k,net in nets.items() if net is not None}
    lock(store,run,'timing',dict(cold=cold,models=timing))
    reg=compare(store,run,'regression',s.fixed('regression'),nets)
    if reg['total']['fixed']['arrived']!=reg['n']:
        raise ValueError('固定回歸路線未通')
    held=held_stage(store,run,nets,reg)
    report=summary(held,reg,timing,changes,diagnosis)
    lock(store,run,'report',report)
    if store.read(run,'contract.json')!=store.spec:
        raise ValueError('原始契約已異動')
    store.finish(run,records,protocol='walk-v3',adoption=False,report=digest(report),
                 freeze=digest(store.read(run,'freeze.json')),held=digest(held))
    return report
