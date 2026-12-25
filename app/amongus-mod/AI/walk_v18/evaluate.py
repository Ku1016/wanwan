"""FR-32　先鎖定兩種走法的每一局，再逐幀重演與核對開銷。"""
from collections import Counter
from time import perf_counter_ns

import torch
from policy_v1 import exam
from policy_v1.model import signature
from policy_v1.schema import digest
from walk_v4 import motion as m, evaluate as old
from walk_v6 import pauses
from walk_v10.cycles import replay as movements
from walk_v11.measures import efficiency
from walk_v17 import measures
from . import escape as x, learn, scenes as s

NAMES=('fixed','parent',*x.METERED)
PAIR=(x.BASE,x.CHILD)
RULES=dict(old.RULES,primary='context_and_sampling',probe_seed=48960,
           roles=NAMES,holdout=96,regression=18,warm=10,timed=100)


# 候選只能沿用同一個聚焦模型。額外學習的兩個偏好另行封存。
def versions(nets,style):
    x.validate(style)
    if (set(nets)!=set(NAMES) or nets['fixed'] is not None or type(nets['parent']) is not m.Policy
            or nets[x.BASE] is not nets[x.CHILD] or nets['v17_control'] is nets[x.BASE]):
        raise ValueError('決策角色不符')
    parent=signature(nets['parent'])
    for k in x.METERED:
        net=nets[k]
        if (type(net) is not x.Adapter or signature(net.base)!=parent or net.offset.shape!=(4,)
                or not torch.equal(net.offset,nets[x.BASE].offset) or not torch.isfinite(net.offset).all()
                or not float(net.weight.detach().abs().sum())<=x.LIMITS['total']+1e-6):
            raise ValueError('骨幹、方向或停步偏好不符')
    return dict(parent=parent,uniform=signature(nets['v17_control']),focus=signature(nets[x.BASE]),
                style=dict(style),roles=list(NAMES))


# 每局一組絕對步號亂數。各版同一時刻共用，不因控制切換抽掉下一筆。
def uniforms(index):
    gen=torch.Generator().manual_seed(RULES['probe_seed']+index)
    return torch.rand(m.CONTRACT['steps'],generator=gen,dtype=torch.float64).tolist()


# 核對切分與唯一來源，不讓正式題流向開發或抽樣。
def source(cases,sample,seeds):
    if (not cases or cases[0].split not in (('regression','smoke') if sample else ('regression','smoke','held'))
            or cases!=s.batch(cases[0].split,seeds)):
        raise ValueError('來源、種子或抽樣用途不符')


# 每版獨立初始狀態。先保存完整動作與實採機率、視野及帳目指紋，不依終局挑選。
def forecast(c,nets,style,index,sample,times=None):
    draws=uniforms(index) if sample else None
    record=dict(source=s.source(c),draws=digest(draws))
    games={}
    for k in PAIR if sample else NAMES:
        e,notes=x.rollout(c,nets[k],k,style,draws,None if times is None else times[k])
        record[k]=dict(actions=[r.action for r in e.rows],ledger=digest(notes),
                       trajectory=digest([(r.obs,r.control,r.action,r.reason,r.logp,r.value,r.reward) for r in e.rows]))
        games[k]=(e,notes)
    return record,games


# 完整批次的預測先由外層獨佔寫入，禁止帶更新進入回放。
@torch.inference_mode()
def predict(cases,nets,style,*,sample=False,seeds=None):
    source(cases,sample,seeds)
    return dict(versions=versions(nets,style),sample=sample,
                games=[forecast(c,nets,style,i,sample)[0] for i,c in enumerate(cases)])


# 在各自實採路線重建原父代分數，再獨立驗算實採、對數機率和各分支帳目。
def audit_path(c,e,notes,nets,style,name,draws):
    data=learn.path(c,e,nets['parent'])
    if data is None:
        if any(r.active for r in e.rows):
            raise ValueError('遺失有效幀')
        return {}
    result={}
    for k in x.METERED if name=='parent' else (name,):
        scores,stats,choices=learn.projected(data,nets[k],k,style)
        result[k]=stats
        if name=='parent':
            continue
        for i,q,(a,kind,_,fee) in zip(data['indices'],scores,choices,strict=True):
            r=e.rows[i]
            actual=a if draws is None else x.draw(q,draws[i])
            if (notes[i][0][:5]!=(kind,a,fee.spent,fee.cap,fee.left)
                    or actual!=r.action or not r.obs[0]&(1<<actual)
                    or float(q.log_softmax(-1)[actual])!=r.logp):
                raise ValueError('實採、分布或帳目重建失敗')
    return result


# 只有新情境的首選、緊接自主移動並且同局自主抵達才計一次有效恢復。
def recovered(e,notes,runs):
    count=0
    for run in runs:
        i=run['start']
        j=i+run['frames']
        if (run['kind']=='style' and notes[i][2] and notes[i][0][:2]==('rest',0)
                and j<len(e.rows) and e.rows[j].active and e.rows[j].action):
            count+=1
    return count


# 從真實實採分開統計移動、等待、事件、未知和合理風格。停步不折算成額外路長。
def grade(c,e,notes):
    r=old.grade(e)
    events=pauses.episodes(c,e)
    steps=list(movements(c,e))
    counts=measures.account(steps,events)
    direct=int(r['arrived'] and not r['navigation'])
    r.update(counts,**measures.cycles(steps),**pauses.counts(events),direct=direct,
             normal=sum(row.active and row.obs[5]<2 for row in e.rows),
             long_frames=sum(n[4]>=x.LIMITS['long'] for n in notes),
             timeout=int(r['reason']=='timeout'),loop_games=int(r['loop']>0),
             recovered=direct*recovered(e,notes,events),
             openings=sum(n[2] for n in notes),
             pace=sum(bool(n[0] and n[0][0]=='pace') for n in notes),
             rest=sum(bool(n[0] and n[0][0]=='rest') for n in notes))
    if (r['eligible']!=r['policy_stops']+r['moves'] or r['moves']!=r['policy_moves']+r['navigation']
            or r['policy_stops']!=sum(a.active and not a.action for a in e.rows)
            or r['policy_stops']!=r['event_stops']+sum(r[k+'_frames'] for k in pauses.KINDS)):
        raise ValueError('移動或短停分類不符')
    if c.family=='door' and direct and (r['wait']!=60 or sum(a.control=='door' for a in e.rows)!=1):
        raise ValueError('門房未等滿就抵達')
    return r,events


# 全局保留接管及不支援。額外移動只計共同成功局對固定導航的正差。
def group(rows,sample):
    totals={}
    for k in rows[0]:
        games=[r[k] for r in rows]
        row={f:sum(a[f] for a in games) for f in games[0] if f!='reason'}
        row['reasons']=dict(Counter(a['reason'] for a in games))
        row['fallback']=row['navigation']/row['eligible'] if row['eligible'] else 1.
        totals[k]=row
    joint=None if sample else efficiency([dict(fixed=d['fixed'],v10_child=d[x.BASE],v11_child=d[x.CHILD])
                                        for d in rows])
    return dict(n=len(rows),models=totals,efficiency=joint)


# 同一張地圖的兩個自主結果成對計算，不去掉打平的局。
def paired(rows,ref):
    diffs=[r[x.CHILD]['direct']-r[ref]['direct'] for r in rows]
    return dict(delta=sum(diffs)/len(diffs),gained=diffs.count(1),lost=diffs.count(-1),
                ci95=list(exam.interval(diffs)))


# 所有分支封存後才做比較。正式和抽樣均逐局驗同一證據，不重抽。
@torch.inference_mode()
def replay(cases,nets,style,locked,*,sample=False,seeds=None):
    source(cases,sample,seeds)
    names=PAIR if sample else NAMES
    if (set(locked)!={'versions','games','sample'} or locked['sample'] is not sample
            or digest(versions(nets,style))!=digest(locked['versions']) or len(cases)!=len(locked['games'])):
        raise ValueError('封存身份或分母不符')
    rows,events,drift,junctions=[],[],[],[]
    times={k:[] for k in names}
    for i,(c,saved) in enumerate(zip(cases,locked['games'],strict=True)):
        record,games=forecast(c,nets,style,i,sample,times)
        if digest(record)!=digest(saved):
            raise ValueError('封存路徑、機率或帳目不同')
        draws=uniforms(i) if sample else None
        counts,runs,checks={},{},{}
        for k,(e,notes) in games.items():
            if k!='fixed':
                checks[k]=audit_path(c,e,notes,nets,style,k,draws)
            counts[k],runs[k]=grade(c,e,notes)
        if not sample:
            fixed=games['fixed'][0]
            if c.supported and c.manual<0 and (not fixed.rows[-1].success or len(fixed.rows)>=112):
                raise ValueError('固定導航無法提早完成')
            if c.family=='detour':
                targets=measures.dead_corridors(c,fixed)
                if len(targets)!=(2 if c.split=='held' else 1):
                    raise ValueError('必經旁路的岔口數量不符')
                junctions.append({k:measures.first_choices(c,games[k][0],targets) for k in PAIR})
        rows.append(counts)
        events.append(runs)
        drift.append(checks)
    if digest(versions(nets,style))!=digest(locked['versions']):
        raise ValueError('回放途中更換版本')
    buckets={f:group([r for r,c in zip(rows,cases,strict=True) if c.family==f],sample)
             for f in sorted({c.family for c in cases})}
    result=group(rows,sample)
    return dict(**result,families=buckets,rows=rows,events=events,drift=drift,junctions=junctions,
                proof=digest(locked),violations=sum(r['violations'] for r in result['models'].values()),
                paired={k:paired(rows,k) for k in names if k not in ('fixed',x.CHILD)},
                active={k:dict(n=len(times[k]),p99=exam.p99(times[k]) if times[k] else None)
                        for k in names if k in x.METERED})


# 各圖族第一幀另列，預熱十次後測一百次。全部計時包含觀察和校正。
@torch.inference_mode()
def timing(cases,nets,style):
    versions(nets,style)
    groups={}
    for c in cases:
        world=m.World(c)
        obs=world.observe_local()
        if not obs[-1]:
            groups.setdefault(c.family,[]).append((world,obs))
    if len(groups)!=6:
        raise ValueError('計時缺少圖族')
    all_times={k:[] for k in x.METERED}
    families={}
    for family,items in groups.items():
        table={}
        for k in x.METERED:
            times=[]
            for i in range(111):
                world,obs=items[i%len(items)]
                start=perf_counter_ns()
                ctx=x.state(x.History(),world,obs)
                x.choose(nets[k],obs,None,ctx,x.Meter(),k,style)
                times.append((perf_counter_ns()-start)/1e6)
            all_times[k].extend(times[11:])
            table[k]=dict(first=times[0],p99=exam.p99(times[11:]),n=100)
        families[family]=table
    return dict(families=families,total={k:dict(p99=exam.p99(v),n=len(v)) for k,v in all_times.items()})
