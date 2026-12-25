"""FR-32　各版本獨立前進，封存後再核對判定當時的線索、機率和實際行動。"""
from time import perf_counter_ns

import torch
from policy_v1 import exam
from policy_v1.schema import digest
from walk_v4 import motion as m
from walk_v11.measures import efficiency
from walk_v17 import measures
from walk_v18 import evaluate as previous
from . import escape as x,learn,scenes as s

NAMES=('fixed','parent',*x.METERED)
REFS=(x.BASE,x.PREVIOUS)
PAIR=(x.PREVIOUS,x.CHILD)
RULES=dict(previous.RULES,primary='recovery_and_sampling',probe_seed=48970,roles=NAMES)


# 三版共享同一聚焦權重，線索選擇與兩個開發偏好一同凍結。
def versions(nets,style):
    if set(nets)!=set(NAMES) or nets[x.CHILD] is not nets[x.BASE]:
        raise ValueError('第22期聚焦層不符')
    earlier={k:nets[k] for k in previous.NAMES}
    v=previous.versions(earlier,x.validate(style))
    return dict(v,roles=list(NAMES),style=dict(style))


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
    data=learn.path(c,e,nets['parent'],style['cue'])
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
        for i,ctx,q,(a,kind,_,fee) in zip(data['indices'],data['contexts'],scores,choices,strict=True):
            r=e.rows[i]
            actual=a if draws is None else x.draw(q,draws[i])
            if (notes[i][5:]!=(ctx.margin,ctx.risk,ctx.clear) or notes[i][0][:5]!=(kind,a,fee.spent,fee.cap,fee.left)
                    or actual!=r.action or not r.obs[0]&(1<<actual)
                    or float(q.log_softmax(-1)[actual])!=r.logp):
                raise ValueError('實採、分布或帳目重建失敗')
    return result


# 撤回提案、走廊調整及出現情境短停後仍逾時的局各自計數，不把末項當成原因。
def grade(c,e,notes):
    # 父代和固定導航沒有提案，僅在計分副本用空序列表示，保留實際開闊格和封存紀錄。
    graded=[((),*n[1:]) if n[0] is None and n[2] else n for n in notes]
    r,events=previous.grade(c,e,graded)
    for kind in ('withdraw','steady'):
        r[kind]=sum(bool(n[0] and n[0][0]==kind) for n in notes)
    stopped=any(n[0] and n[0][:2]==('rest',0) and row.active and not row.action
                for n,row in zip(notes,e.rows,strict=True))
    r['rest_games']=int(stopped)
    r['timeout_after_rest']=int(stopped and r['timeout'])
    r['recovered_games']=int(r['recovered']>0)
    return r,events


# 先按全部局數統計，再對兩版參照分別計算共同自主成功局的額外移動。
def group(rows,sample):
    table=previous.group(rows,True)
    if not sample:
        table['efficiency']={ref:efficiency([dict(fixed=r['fixed'],v10_child=r[ref],v11_child=r[x.CHILD])
                                              for r in rows]) for ref in REFS}
    return table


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
                junctions.append({k:measures.first_choices(c,games[k][0],targets) for k in (*REFS,x.CHILD)})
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


# 各圖族第一幀另列，預熱十次後測一百次。從既有觀察計算情境和校正，另計實走活躍幀。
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
                ctx=x.state(x.History(),world,obs,style['cue'])
                x.choose(nets[k],obs,None,ctx,x.Meter(),k,style)
                times.append((perf_counter_ns()-start)/1e6)
            all_times[k].extend(times[11:])
            table[k]=dict(first=times[0],p99=exam.p99(times[11:]),n=100)
        families[family]=table
    return dict(families=families,total={k:dict(p99=exam.p99(v),n=len(v)) for k,v in all_times.items()})
