"""FR-32　第二十一期比較同批情境走位，凍結後才取得正式種子。"""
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
from walk_v5 import learn as prior
from walk_v5.experiment import Storage,unpack
from walk_v4 import learn as old, motion as m
from . import evaluate as ev, escape as x, learn as l, scenes as s
from .__main__ import authorized, CAP, selection, OPTIONS
from walk_v17.experiment import history_limits,metrics


# 在首個更新之前鎖住所有依賴、公開資料、表示方式與判定規則。
def contract(run):
    ai=Path(__file__).resolve().parent.parent
    paths=[ai/'safe_write.py']
    for module in ('policy_v1','walk_v2','walk_v3','walk_v4','walk_v5','walk_v6','walk_v7','walk_v8','walk_v9','walk_v10','walk_v11','walk_v12','walk_v13','walk_v14','walk_v15','walk_v16','walk_v17','walk_v18'):
        paths.extend((ai/module).glob('*.py'))
    code={p.relative_to(ai).as_posix():files.safe_write.sha256(p) for p in paths}
    spec=dict(kind='walk-v18',run=run.name,code=code,data=s.audit(s.public()),splits=s.PARTS,sizes=s.SIZES,
              features=m.CONTRACT,reward=m.RULES,training=old.SET,calibration=prior.RULES,limits=x.LIMITS,
              mapping={x.CHILD:x.BASE},gate=selection(),structures=s.NEW,stop_seeds=l.STOP_SEEDS,
              explore_seeds=l.EXPLORE_SEEDS,explore_probability=.5,opportunity='fresh_opening',revision=2,
              rules=ev.RULES,versions=ev.NAMES,cap=CAP,threads=1,device='cpu',
              numpy=str(np.__version__),torch=str(torch.__version__))
    return json.loads(json.dumps(spec,allow_nan=False))


# 只在本輪尚未完成且清單吻合時讀取本輪的父代，回傳已驗證的內容。
def restore(store,run,record,source,rng):
    meta=record['meta']
    if (meta['spec']!=store.spec or store.spec['run']!=run.name or store.spec['kind']!='walk-v18'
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


# 兩次方向校正供三個決策角色使用，聚焦版的權重只存一份。
def branches(store,run,rng,nets,records):
    parent=nets['parent']
    version=signature(parent)
    greedy=l.collect(parent)
    pool=l.samples(greedy,parent)
    batches=lock(store,run,'stop-data',l.stop_data(parent))
    natural=[r for batch in batches if not batch['explore'] for r in batch['labels']]
    extra=[r for batch in batches if batch['explore'] for r in batch['labels']]
    offset=l.preferences(natural,extra)
    trace=lock(store,run,'greedy-traces',old.trace(greedy,parent,None))
    arrived=sum(e.rows[-1].success for e in greedy)
    history,indices,hits,outputs={},{},{},{}
    for k in ('v17_control','v17_child'):
        model=x.Adapter(parent)
        opt=torch.optim.SGD([model.weight],lr=prior.RULES['lr'])
        idx=prior.draw(pool,k!='v17_control')
        indices[k]=idx
        hits[k]=sum(i in pool['errors'] for i in idx)
        steps,outputs[k]=l.calibrate(model,opt,pool,idx,k,offset)
        history[k]=metrics(steps,k)
        if (not torch.equal(model.offset[:2],l.offsets(natural)) or
                not torch.equal(model.offset[2:],l.offsets(natural+extra))):
            raise ValueError('原分布與探索組的停步估計不符')
        if signature(model.base)!=version:
            raise ValueError('凍結父代發生異動')
        records.append(store.save(run,k,model,opt,prior.RULES['epochs'],rng,version))
        nets[k]=model.eval()
    nets[x.CHILD]=nets[x.BASE]
    style,counts=l.fit(natural+extra,pool)
    adjustments=l.steps(pool,nets[x.BASE],style)
    policy=lock(store,run,'preference',dict(style=style,counts=counts,steps=adjustments,
                parent=version,focus=signature(nets[x.BASE]),source=digest(batches)))
    if indices['v17_control'][:64]!=indices['v17_child'][:64]:
        raise ValueError('對照抽樣不一致')
    rollback,_=restore(store,run,records[1],signature(nets['imitation']),rng)
    if signature(rollback)!=version or signature(parent)!=version or l.distance(parent,rollback,greedy)!=0:
        raise ValueError('無法還原共同父代')
    a,b='v17_control',x.BASE
    changes=prior.compare(outputs[a],outputs[b])
    changes['l2']=float((nets[a].weight-nets[b].weight).detach().norm())
    changes['selected']=int((x.prior.pick(pool['z'],outputs[a],True)!=x.prior.pick(pool['z'],outputs[b],True)).sum())
    del nets['imitation']
    return lock(store,run,'updates',dict(style=style,preference=digest(policy),trace=digest(trace),keys=pool['keys'],errors=pool['errors'],
                history=history,samples=indices,hits=hits,stop_data=digest(batches),
                ppo=digest(store.read(run,'parent-traces.json')),training=digest(store.read(run,'history.json')),
                changes=changes,rollback=version,parent_arrived=arrived,
                room=bool(pool['errors']) and arrived<len(greedy)))


# 每批都先寫入完整預測，再按同一份來源重演，抽樣結果不回寫任何偏好。
def compare(store,run,split,cases,nets,style,seeds=None):
    sample=split=='probes'
    saved=lock(store,run,split+'-predictions',ev.predict(cases,nets,style,sample=sample,seeds=seeds))
    result=ev.replay(cases,nets,style,saved,sample=sample,seeds=seeds)
    if not sample:
        result['timing']=ev.timing(cases,nets,style)
    return lock(store,run,split,result)


# 比較同一批次、同一圖族，失敗局絕不從抵達分母或繞圈統計中移除。
def preserved(group):
    before,after=(group['models'][k] for k in ev.PAIR)
    common=group['efficiency']
    low=('navigation','fallback','timeout','through_long','long_frames','dead_end','stall',
         'loop','loop_games','multi','multi_games',
         'trio','trio_games','reentry','reentry_games','stuck_runs')
    return (all(after[k]>=before[k] for k in ('arrived','direct'))
            and all(after[k]<=before[k] for k in low)
            and common['common']>0 and common['child_extra']<=common['prior_extra'])


# 各岔路依序比較第一次實際離開，未抵達與停留不能代替答對。
def forks(data,count):
    rows=data['junctions']
    depth=2 if count==16 else 1
    if len(rows)!=count or any(len(r[k])!=depth for r in rows for k in ev.PAIR):
        return False
    for i in range(depth):
        old,new=([r[k][i]['outcome'] for r in rows] for k in ev.PAIR)
        if new.count('side')<old.count('side') or new.count('wrong')>old.count('wrong'):
            return False
    a,b=(data['families']['detour']['models'][k] for k in ev.PAIR)
    return b['revisits']<=a['revisits']


# 報告缺漏任何一種計費角色或計時樣本都不可放行。
def latency(timing,reg,held,probes):
    measured=[]
    for profile in (timing,reg['timing'],held['timing']):
        if len(profile['families'])!=6:
            raise ValueError('計時圖族不足')
        for group,n in [(profile['total'],600),*((g,100) for g in profile['families'].values())]:
            for k in x.METERED:
                if group[k]['n']!=n:
                    raise ValueError('預熱後計時樣本不足')
                measured.append(group[k]['p99'])
    for data in (reg,held,probes):
        for k in ev.PAIR if data is probes else x.METERED:
            row=data['active'][k]
            if row['n']<=0:
                raise ValueError('沒有活躍提案計時')
            measured.append(row['p99'])
    if not all(type(v) in (int,float) and math.isfinite(v) and v>=0 for v in measured):
        raise ValueError('時間讀值無效')
    return max(measured)


# 抽樣進步只要求逾時減少、卡住不增。抵達和代步另列，安全上限仍由全組檢查。
def sample_progress(row):
    counts=('previous_timeout','timeout','stuck','previous_stuck')
    return (all(type(row.get(k)) is int and row[k]>=0 for k in counts)
            and row['timeout']<row['previous_timeout']<=18 and row['stuck']<=row['previous_stuck'])


# 判定選項必須在開跑前鎖定。任何缺值、布林冒充計數或沒有改善都不通過。
def gate(mode,row):
    flags=('safety','formal','drift','focus','latency','sampled')
    return (mode in OPTIONS and all(row.get(k) is True for k in flags)
            and type(row.get('recovered')) is int and row['recovered']>=0 and sample_progress(row)
            and (mode=='observe' or row['recovered']>0) and (mode!='strict' or row['timeout']==0))


# 封存後再次比對共同路徑與實走開銷；接管、未支援若無策略幀則不應產生收支。
def drift_ok(data):
    if len(data['drift'])!=data['n'] or len(data['rows'])!=data['n']:
        return False
    for checks,row in zip(data['drift'],data['rows'],strict=True):
        if set(checks)!=set(row)-{'fixed'}:
            return False
        for owner,stats in checks.items():
            expected=set(x.METERED) if owner=='parent' else {owner}
            if row[owner]['eligible']==row[owner]['navigation']:
                if stats:
                    return False
                continue
            if set(stats)!=expected:
                return False
            for d in stats.values():
                if not (d['n']==row[owner]['eligible']-row[owner]['navigation']
                        and 0<d['normal']==row[owner]['normal']<=d['n']
                        and 0<=d['kl']<=prior.RULES['active_kl'] and 0<=d['mean']<=prior.RULES['kl']
                        and 0<=d['prefix_max']<=x.LIMITS['rate']+1e-6
                        and 0<=d['stay_mean']<=prior.RULES['stay']):
                    return False
    return True


# 逐族檢查正式結果，另列全分布抽樣。未達門檻依然保留原始紀錄，絕不自動採用。
def report(reg,held,probes,timing,updates,preference,mode):
    peak=latency(timing,reg,held,probes)
    old_step,mean=history_limits(updates['history'])
    history=preference['steps']
    step=max([old_step]+[r['step']['kl'] for r in history])
    stable=(len(history)==x.LIMITS['increments'] and step<=prior.RULES['kl'] and mean<=prior.RULES['kl']
            and all(0<=r['total']['mean']<=prior.RULES['kl'] and
                    0<=r['total']['prefix_max']<=x.LIMITS['rate']+1e-6 and
                    0<=r['total']['kl']<=prior.RULES['active_kl'] for r in history)
            and all(drift_ok(d) for d in (reg,held,probes)))
    safety=True
    for data,n in ((reg,18),(held,96),(probes,18)):
        families=set(s.FAMILIES)
        if n==96:
            families=(families-{'bend'})|{'transfer'}
        safety &= (data['n']==n and len(data['rows'])==n and set(data['families'])==families
                   and data['violations']==0 and all(g['n']==n//6 for g in data['families'].values()))
        for group in (data,*data['families'].values()):
            for r in group['models'].values():
                safety &= (r['violations']==r['wait_moved']==0 and 0<=r['fallback']<=ev.RULES['fallback'])
    formal=all(preserved(g) for d in (reg,held) for g in (d,*d['families'].values()))
    formal &= forks(reg,3) and forks(held,16)
    before,after=(probes['models'][k] for k in ev.PAIR)
    change=updates['changes']
    focus=(updates['room'] and updates['hits'][x.BASE]>updates['hits']['v17_control']
           and change['selected']>0 and change['l1']>0 and change['l2']>0
           and held['paired']['parent']['delta']>0 and held['paired']['v17_control']['ci95'][0]>.05)
    limits=dict(safety=safety,formal=formal,drift=stable,focus=focus,latency=peak<=ev.RULES['p99'],
                recovered=held['models'][x.CHILD]['recovered'],
                previous_timeout=before['timeout'],timeout=after['timeout'],
                stuck=after['stuck_runs'],previous_stuck=before['stuck_runs'])
    limits['sampled']=sample_progress(limits)
    return dict(mode=mode,limits=limits,p99=peak,kl=step,numeric_gate=gate(mode,limits),adoption=False,
                formal=held['models'],efficiency=held['efficiency'],paired=held['paired'],
                regression=reg['models'],sampled=probes['models'],style=updates['style'])


# 僅受限子程序可從頭走一次，所有證據重讀一致之後才寫入完成標記。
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
    style=updates['style']
    prefs=store.read(run,'preference.json')
    if digest(prefs)!=updates['preference'] or prefs['style']!=style:
        raise ValueError('偏好來源被替換')
    timing=lock(store,run,'timing',ev.timing(s.fixed('demo'),nets,style))
    reg=compare(store,run,'regression',s.fixed('regression'),nets,style)
    frozen=lock(store,run,'freeze',dict(spec=store.spec,versions=ev.versions(nets,style),
                regression=digest(reg),updates=digest(updates),timing=digest(timing)))
    seeds=[secrets.randbits(53) for _ in range(ev.RULES['seeds'])]
    cases=s.batch('held',seeds)
    origins=s.audit({**s.public(),'held':cases},seeds)['held']
    sealed=lock(store,run,'sealed',dict(seeds=seeds,origins=origins,freeze=digest(frozen)))
    held=compare(store,run,'held',cases,nets,style,seeds)
    probes=compare(store,run,'probes',s.fixed('regression'),nets,style)
    result=lock(store,run,'report',report(reg,held,probes,timing,updates,prefs,store.spec['gate']))
    evidence=dict(contract=store.spec,preference=prefs,updates=updates,timing=timing,regression=reg,
                  freeze=frozen,sealed=sealed,held=held,probes=probes,report=result)
    proofs={'greedy-traces':updates['trace'],'parent-traces':updates['ppo'],
            'stop-data':updates['stop_data'],'history':updates['training']}
    for k in ('regression','held','probes'):
        proofs[k+'-predictions']=evidence[k]['proof']
    if (contract(run)!=store.spec or ev.versions(nets,style)!=frozen['versions']
            or any(digest(store.read(run,k+'.json'))!=digest(v) for k,v in evidence.items())
            or any(digest(store.read(run,k+'.json'))!=v for k,v in proofs.items())):
        raise ValueError('凍結後版本、預測或報告變動')
    store.finish(run,records,protocol='walk-v18',adoption=False,report=digest(result),
                 freeze=digest(frozen),held=digest(held),probes=digest(probes))
    return dict(numeric_gate=result['numeric_gate'],adoption=False,report=digest(result))

