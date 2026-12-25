"""FR-32　七版同觀察比較、獨立採取動作、封存後重演與逐局脫困歸因。"""
from collections import Counter
import math
from time import perf_counter_ns

import torch
from policy_v1 import exam
from policy_v1.model import signature
from policy_v1.schema import digest
from walk_v4 import motion as m, evaluate as prior
from . import escape as x, learn as l, scenes as s

NAMES=('fixed','imitation','parent','v4_control','v4_child','v5_control','v5_child')
REFS=('parent','v4_child','v5_control')
RULES={**prior.RULES,'primary':'v5_child-v5_control','first':1,'warm':10,'timed':100}


# 七版在同一局比較，殘差必須用同一凍結骨幹。回傳按角色綁定的版本。
def versions(nets):
    if set(nets)!=set(NAMES) or nets['fixed'] is not None:
        raise ValueError('七版角色不符')
    out={k:signature(nets[k]) for k in NAMES[1:]}
    for k in NAMES[-2:]:
        if signature(nets[k].base)!=out['parent']:
            raise ValueError('脫困層換了父代')
    return dict(fixed='fixed',**out)


# 逐幀重建共同歷史。回傳所有角色的首選與可供比較的實際分數，不用未採建議帶路。
@torch.no_grad()
def shadow(c,e,nets,*,all_versions=True):
    states={}
    rows=[]
    keys=NAMES[1:5] if all_versions else ('parent',)
    for i,(r,phi) in enumerate(zip(e.rows,x.prefixes(c,e),strict=True)):
        if not r.active:
            states.clear()
            continue
        scores={}
        features=m.features(r.obs)
        for k in keys:
            z,_,states[k]=nets[k](features,states.get(k))
            scores[k]=z
        for k in NAMES[-2:]:
            scores[k]=x.correct(scores['parent'],phi,nets[k].weight)
        votes=[r.obs[1]]+[int(z.argmax()) for z in scores.values()]
        if not all(r.obs[0]&(1<<a) for a in votes):
            raise ValueError('同觀察建議越權')
        rows.append((i,votes,phi is not None,r.obs[5]<2,scores))
    return rows


# 先走七條獨立分支，保存同觀察投票和實採軌跡。時間資料不介入可重演指紋。
def forecast(c,nets,times=None):
    games={k:x.rollout(c,nets[k],None if times is None else times[k]) for k in NAMES}
    observations=shadow(c,games['parent'],nets)
    pred=dict(source=s.source(c),step_ms=m.CONTRACT['ms'],
              votes=[[i,v,active] for i,v,active,_,_ in observations],
              actions={k:[r.action for r in e.rows] for k,e in games.items()},
              trajectory={k:digest([(r.obs,r.control,r.action,r.reason,r.reward) for r in e.rows])
                          for k,e in games.items()})
    return pred,games,observations


# 只產生待封存預測，不在此決定版本或讀取結果。
def predict(cases,nets):
    return dict(versions=versions(nets),games=[forecast(c,nets)[0] for c in cases])


# 回傳控制組與候選在同一批狀態的方向差異、平均與最壞漂移及非連停時的停留機率降幅。
def drift(rows):
    quiet=torch.tensor([not r[2] for r in rows])
    normal=torch.tensor([r[3] for r in rows])
    z={k:torch.stack([r[4][k] for r in rows]) for k in rows[0][4]}

    # 非觸發幀與累計漂移分開。停頓只在沒有連停風險的幀比較。
    def pair(first,second):
        a,b=z[first],z[second]
        result=l.compare(a,b)
        result['quiet']=float((a[quiet]-b[quiet]).abs().max()) if quiet.any() else None
        result['triggered']=int((~quiet).sum())
        p=l.compare(a[normal],b[normal])
        result.update(stay_mean=p['stay_mean'],stay_max=p['stay_max'],normal=p['n'])
        return result

    result={k:pair('parent',k) for k in z if k!='parent'}
    result['paired']=pair('v5_control','v5_child')
    if 'v4_child' in z:
        result['prior_pair']=pair('v4_control','v4_child')
    return result


# 累計上限只適用於脫困層。無觸發時不得漂移，檢驗不能缺資料。
def safe(*,kl,mean,quiet,stay_mean,**rest):
    return (all(v is not None and math.isfinite(v) and v>=0 for v in (kl,mean,quiet,stay_mean))
            and kl<=l.RULES['active_kl'] and mean<=l.RULES['kl'] and quiet==0.
            and stay_mean<=l.RULES['stay'])


# 實際救回的局必須有已觸發的策略改選，且沒有導航代步。
def autonomous(navigation,triggered,changed):
    return navigation==0 and triggered and changed


# 逐局找到與共同父代的第一個分歧，保留位置、方向和控制證據，另列對照輸贏。
def gain(c,games,counts):
    child=games['v5_child']
    beaten=[k for k in REFS if not counts[k]['arrived']]
    if not beaten or not counts['v5_child']['arrived']:
        return None
    evidence=x.prefixes(c,child)
    changed=None
    for i,(a,b) in enumerate(zip(child.rows,games['parent'].rows)):
        if a.action!=b.action:
            changed=dict(step=i,relative=a.obs[2:4],parent=b.action,child=a.action,control=a.control,
                         triggered=evidence[i] is not None,mask=a.obs[0])
            break
    nav=counts['v5_child']['navigation']
    own=autonomous(nav,bool(changed and changed['triggered']),bool(changed and changed['control']=='policy'))
    return dict(source=s.source(c),family=c.family,beaten=beaten,navigation=nav,first=changed,autonomous=own)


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
        diffs=[r['v5_child']['arrived']-r[k]['arrived'] for r in rows]
        paired[k]=dict(delta=sum(diffs)/len(diffs),ci95=list(exam.interval(diffs)),
                       gained=diffs.count(1),lost=diffs.count(-1))
    return dict(n=len(rows),total=total['models'],families=families,paired=paired,details=rows,
                worst=min((g['models']['v5_child']['arrived']-g['models'][k]['arrived'])/g['n']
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
    details,gains,common=[],[],[]
    times={k:[] for k in NAMES}
    actual={k:[] for k in NAMES[-2:]}
    for c,saved in zip(cases,locked['games'],strict=True):
        pred,games,observations=forecast(c,nets,times)
        if digest(pred)!=digest(saved):
            raise ValueError('重演有差異')
        common.extend(observations)
        if any(games['parent'].rows[i].action!=votes[NAMES.index('parent')] for i,votes,*_ in observations):
            raise ValueError('父代首選與實採不符')
        for k in actual:
            rows=shadow(c,games[k],nets,all_versions=False)
            idx=-1 if k=='v5_child' else -2
            if any(games[k].rows[i].action!=votes[idx] for i,votes,*_ in rows):
                raise ValueError('校正網路首選與實採不符')
            actual[k].extend(rows)
        counts={k:prior.grade(e) for k,e in games.items()}
        for r in counts.values():
            r['loop_games']=int(r['loop']>0)
            r['loop_timeout']=int(r['loop']>0 and r['reason']=='timeout')
        if c.supported and c.manual<0 and (not counts['fixed']['arrived'] or counts['fixed']['steps']>=112):
            raise ValueError('參考導航無法提早完成')
        gained=gain(c,games,counts)
        if gained:
            gains.append(gained)
        details.append(counts)
    if versions(nets)!=locked['versions']:
        raise ValueError('重演中版本變動')
    out=summarize(cases,details)
    out.update(proof=digest(locked),gains=gains,drift=drift(common),
               actual={k:drift(r) for k,r in actual.items()},
               recovery={k:dict(samples=len(times[k]),p99_ms=exam.p99(times[k]) if times[k] else None)
                         for k in actual})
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
                if k in NAMES[-2:]:
                    x.choose(nets[k],obs,None,x.History().before(obs,False))
                else:
                    m.choose(nets[k],obs)
                times.append((perf_counter_ns()-start)/1e6)
            warm=times[11:]
            measured[k].extend(warm)
            models[k]=dict(first_ms=times[0],p99_ms=exam.p99(warm),samples=len(warm),warmup=10)
        families[family]=dict(sources=[key for key,_ in group],models=models)
    first=next(iter(families.values()))['models']
    total={k:dict(first_ms=first[k]['first_ms'],p99_ms=exam.p99(v),samples=len(v),warmup=60)
           for k,v in measured.items()}
    return dict(families=families,total=total)
