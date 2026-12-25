"""FR-32　六版共同觀察與獨立走位。封存後重演才給分。"""
from collections import Counter
from dataclasses import replace
from time import perf_counter_ns

import torch
from policy_v1 import exam
from policy_v1.model import signature
from policy_v1.schema import digest
from walk_v4 import motion as m,evaluate as prior
from walk_v5 import escape as raw,learn as prev
from walk_v5.evaluate import safe,autonomous
from . import escape as x,learn as l,scenes as s,pauses as p

NAMES=('fixed','imitation','parent','v5_child','v6_control','v6_child')
REFS=('parent','v5_child','v6_control')
RULES={**prior.RULES,'primary':'v6_child-v6_control','first':1,'warm':10,'timed':100,
       'pauses':p.WINDOW,'direction':'hierarchical'}


# 版本與決策方式一起核對，不允許用同一份權重偷換聯合或階層首選。
def versions(nets):
    if set(nets)!=set(NAMES) or nets['fixed'] is not None:
        raise ValueError('版本不齊')
    out={k:signature(nets[k]) for k in NAMES[1:]}
    for k in NAMES[3:]:
        if type(nets[k]) is not (raw.Adapter if k=='v5_child' else x.Pilot):
            raise ValueError('首選方式不合')
        if signature(nets[k].base)!=out['parent']:
            raise ValueError('凍結骨幹有異動')
    return dict(fixed='fixed',**out)


# 重建同一真實路徑的歷史。各角色用自己的正式選擇方式投票，並核對路徑提供者。
@torch.no_grad()
def shadow(c,e,nets,owner):
    h=imitation=None
    rows=[]
    for i,(r,info) in enumerate(zip(e.rows,x.prefixes(c,e),strict=True)):
        if not r.active:
            h=imitation=None
            continue
        info=replace(info,reset=info.reset or h is None)
        inputs=x.features(r.obs)
        parent,_,h=nets['parent'](inputs,h)
        scores={'parent':parent}
        votes={'fixed':r.obs[1],'parent':int(parent.argmax())}
        if owner=='parent':
            z,_,imitation=nets['imitation'](inputs,imitation)
            votes['imitation']=int(z.argmax())
        for k in NAMES[3:]:
            ninth=k!='v5_child'
            phi=info.phi if ninth else info.raw
            scores[k]=raw.correct(parent,phi,nets[k].weight)
            votes[k]=int(x.pick(parent,scores[k],ninth))
        if votes[owner]!=r.action or not all(r.obs[0]&(1<<a) for a in votes.values()):
            raise ValueError('實採與角色首選或遮罩不符')
        rows.append((i,votes,info,r.obs[5]<2,scores))
    return rows


# 保存六條路線與共同父代的逐幀建議，不以建議代替實際動作。
def forecast(c,nets,times=None):
    games={k:x.rollout(c,nets[k],latency=None if times is None else times[k]) for k in NAMES}
    rows=shadow(c,games['parent'],nets,'parent')
    pred=dict(source=s.source(c),step_ms=m.CONTRACT['ms'],votes=[[i,v,r.cap] for i,v,r,_,_ in rows],
              actions={k:[r.action for r in e.rows] for k,e in games.items()},
              trajectory={k:digest([(r.obs,r.control,r.action,r.reason,r.reward) for r in e.rows])
                          for k,e in games.items()})
    return pred,games,rows


# 只輸出鎖定前的預測，不讀取終局統計。
def predict(cases,nets):
    return dict(versions=versions(nets),games=[forecast(c,nets)[0] for c in cases])


# 同時報告聯合機率最高項和正式首選的差異。分段累計只限制九期兩支。
def drift(rows):
    info=[r[2] for r in rows]
    quiet=torch.tensor([r.phi is None for r in info])
    normal=torch.tensor([r[3] for r in rows])
    z={k:torch.stack([r[4][k] for r in rows]) for k in rows[0][4]}

    # 非連停幀另比停留降幅，保留觸發數和完全無修正的分數差。
    def pair(a,b):
        result=(l.certify(z[a],z[b],info) if a=='parent' and b in NAMES[-2:]
                else prev.compare(z[a],z[b]))
        filtered=prev.compare(z[a][normal],z[b][normal])
        result.update(selected=sum(v[a]!=v[b] for _,v,*_ in rows),
                      triggered=int((~quiet).sum()),normal=filtered['n'],
                      joint_mismatch=sum(v[b]!=j for (_,v,*_),j in zip(rows,z[b].argmax(-1).tolist(),strict=True)),
                      stay_mean=filtered['stay_mean'],stay_max=filtered['stay_max'],
                      quiet=float((z[a][quiet]-z[b][quiet]).abs().max()) if quiet.any() else None)
        return result

    return {**{k:pair('parent',k) for k in NAMES[3:]},'paired':pair(*NAMES[-2:])}


# 回傳從起點分開的第一步。一邊先結束時以空值表示，完全相同則沒有分歧。
def first_difference(child,other):
    for i,(a,b) in enumerate(zip(child,other)):
        if a!=b:
            return dict(step=i,child=a,other=b)
    if len(child)==len(other):
        return None
    i=min(len(child),len(other))
    return dict(step=i,child=child[i] if i<len(child) else None,other=other[i] if i<len(other) else None)


# 僅讀封存動作與逐局分數，為每個參照補齊勝、負、平和首個分歧。
def comparisons(locked,result):
    games=locked['games']
    if (digest(locked)!=result['proof'] or not games or len(games)!=result['n']
            or len({g['source'] for g in games})!=len(games)):
        raise ValueError('對照來源或局數不符')
    rows=[]
    for game,counts in zip(games,result['details'],strict=True):
        actions=game['actions']
        for k in (*REFS,'v6_child'):
            if not actions[k] or len(actions[k])!=counts[k]['steps']:
                raise ValueError('版本動作長度不符')
        child=counts['v6_child']
        refs={k:dict(delta=child['arrived']-counts[k]['arrived'],reason=counts[k]['reason'],
                     first=first_difference(actions['v6_child'],actions[k])) for k in REFS}
        rows.append(dict(source=game['source'],reason=child['reason'],step_ms=game['step_ms'],refs=refs))
    return rows


# 逐一指出贏過哪一版，從同一起點找第一個歧異並檢查全局代步。
def gain(c,games,counts):
    child=games['v6_child']
    beaten=[k for k in REFS if not counts[k]['arrived']]
    if not beaten or not counts['v6_child']['arrived']:
        return None
    evidence=x.prefixes(c,child)
    nav=counts['v6_child']['navigation']
    first={}
    for k in beaten:
        for i,(a,b) in enumerate(zip(child.rows,games[k].rows)):
            if a.action!=b.action:
                first[k]=dict(step=i,relative=a.obs[2:4],other=b.action,child=a.action,control=a.control,
                              mask=a.obs[0],triggered=evidence[i].phi is not None)
                break
    own=len(first)==len(beaten) and all(autonomous(nav,r['triggered'],r['control']=='policy')
                                        for r in first.values())
    return dict(source=s.source(c),family=c.family,beaten=beaten,navigation=nav,first=first,autonomous=own)


# 以真實結局和是否曾用代步交叉統計，沒有拿結局當分類輸入。
def outcomes(rows,name):
    result={}
    for row in rows:
        r=row[name]
        key=r['reason']+('_assisted' if r['navigation'] else '_direct')
        totals=result.setdefault(key,dict(games=0,pause=0,**p.counts([])))
        for k in totals:
            totals[k]+=1 if k=='games' else r[k]
    return result


# 分母保留逾時、接管與未支援，局數和同一局的重複次數分開。
def group(rows):
    models={}
    for name in NAMES:
        games=[r[name] for r in rows]
        totals={k:sum(r[k] for r in games) for k in games[0] if k!='reason'}
        totals['reasons']=dict(Counter(r['reason'] for r in games))
        totals['fallback']=totals['navigation']/totals['eligible'] if totals['eligible'] else None
        models[name]=totals
    return dict(n=len(rows),models=models)


# 按相同局配對重抽，回傳全體與分族結果、最差退步及代步界線。
def summarize(cases,rows):
    total=group(rows)
    families={f:group([r for c,r in zip(cases,rows,strict=True) if c.family==f])
              for f in sorted({c.family for c in cases})}
    buckets=[total,*families.values()]
    paired={}
    for k in REFS:
        diffs=[r['v6_child']['arrived']-r[k]['arrived'] for r in rows]
        paired[k]=dict(delta=sum(diffs)/len(diffs),ci95=list(exam.interval(diffs)),
                       gained=diffs.count(1),lost=diffs.count(-1))
    return dict(n=len(rows),total=total['models'],families=families,paired=paired,details=rows,
                worst=min((g['models']['v6_child']['arrived']-g['models'][k]['arrived'])/g['n']
                          for g in buckets for k in REFS),
                fallback=max(r['fallback'] if r['fallback'] is not None else 1.
                             for g in buckets for r in g['models'].values()),
                violations=sum(r['violations'] for r in total['models'].values()))


# 封存後才核對每條軌跡與同觀察建議。覆核實際兩支脫困路徑上的分布與決策耗時。
def replay(cases,nets,locked,*,seeds=None):
    if (not cases or cases[0].split not in ('regression','held','smoke') or
            cases!=s.batch(cases[0].split,seeds) or set(locked)!={'versions','games'} or
            locked['versions']!=versions(nets) or len(locked['games'])!=len(cases)):
        raise ValueError('封存來源、版本或分母不符')
    details,gains,common,pauses=[],[],[],[]
    times={k:[] for k in NAMES}
    actual={k:[] for k in NAMES[-2:]}
    for c,saved in zip(cases,locked['games'],strict=True):
        pred,games,observations=forecast(c,nets,times)
        if digest(pred)!=digest(saved):
            raise ValueError('重演有差異')
        common.extend(observations)
        for k in actual:
            actual[k].extend(shadow(c,games[k],nets,k))
        counts={k:prior.grade(e) for k,e in games.items()}
        events={k:p.episodes(c,e) for k,e in games.items()}
        for k,r in counts.items():
            r.update(p.counts(events[k]),loop_games=int(r['loop']>0),
                     loop_timeout=int(r['loop']>0 and r['reason']=='timeout'))
        if c.supported and c.manual<0 and (not counts['fixed']['arrived'] or counts['fixed']['steps']>=112):
            raise ValueError('參考導航無法提早完成')
        gained=gain(c,games,counts)
        if gained:
            gains.append(gained)
        details.append(counts)
        pauses.append(events)
    if versions(nets)!=locked['versions']:
        raise ValueError('重演中版本變動')
    out=summarize(cases,details)
    out.update(proof=digest(locked),gains=gains,drift=drift(common),pauses=pauses,
               outcomes={k:outcomes(details,k) for k in NAMES},
               actual={k:drift(r) for k,r in actual.items()},
               recovery={k:dict(samples=len(times[k]),p99_ms=exam.p99(times[k]) if times[k] else None)
                         for k in NAMES[3:]})
    out['comparisons']=comparisons(locked,out)
    return out


# 輪替每族全部可操作起點。首筆獨立、預熱十次，整體用六百個原始樣本計算。
@torch.no_grad()
def timing(cases,nets):
    versions(nets)
    groups={}
    for c in cases:
        group=groups.setdefault(c.family,[])
        obs=m.World(c).observe_local()
        if not obs[-1]:
            group.append((s.source(c),obs))
    if len(groups)!=6 or not all(groups.values()):
        raise ValueError('圖族缺少可操作起點')
    measured={k:[] for k in NAMES}
    families={}
    for family,group in groups.items():
        models={}
        for k in NAMES:
            times=[]
            for i in range(111):
                obs=group[i%len(group)][1]
                start=perf_counter_ns()
                info=x.History().before(obs,False)
                x.choose(nets[k],obs,None,info)
                times.append((perf_counter_ns()-start)/1e6)
            warm=times[11:]
            measured[k].extend(warm)
            models[k]=dict(first_ms=times[0],p99_ms=exam.p99(warm),samples=len(warm),warmup=10)
        families[family]=dict(sources=[key for key,_ in group],models=models)
    first=next(iter(families.values()))['models']
    total={k:dict(first_ms=first[k]['first_ms'],p99_ms=exam.p99(v),samples=len(v),warmup=60)
           for k,v in measured.items()}
    return dict(families=families,total=total)
