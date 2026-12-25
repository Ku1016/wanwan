"""FR-32　各版本獨立前進，封存後再核對判定當時的線索、機率和實際行動。"""
from time import perf_counter_ns

import torch
from policy_v1 import exam
from policy_v1.schema import digest
from walk_v4 import motion as m
from walk_v11.measures import efficiency
from walk_v17 import measures
from walk_v19 import evaluate as previous
from . import escape as x,learn,scenes as s

NAMES=('fixed','parent',*x.METERED)
REFS=(*previous.REFS,x.PREVIOUS)
PAIR=(x.PREVIOUS,x.CHILD)
RULES=dict(previous.RULES,primary='timeouts_and_revisits',probe_seed=48980,roles=NAMES)
# 單局只有終止原因是文字。代步率、原因分布等衍生欄位由彙總另算。
FIELDS=frozenset("""
    reason arrived steps eligible navigation wait pause loop stall violations obstructed escaped
    retreats dead_end wait_moved moves policy_moves policy_stops event_stops through_long revisits
    multi multi_games reentry reentry_games trio trio_games other_multi other_games style_runs
    style_frames stuck_runs stuck_frames unknown_runs unknown_frames direct normal long_frames
    timeout loop_games recovered openings pace rest withdraw steady rest_games timeout_after_rest
    recovered_games outward returning reversals
""".split())


# 四版共享同一聚焦權重，時間線索與四個開發偏好一同凍結。
def versions(nets,style):
    if set(nets)!=set(NAMES) or nets[x.CHILD] is not nets[x.BASE]:
        raise ValueError('第23期聚焦層不符')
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
    cache={} if times is None else None
    for k in PAIR if sample else NAMES:
        e,notes=x.rollout(c,nets[k],k,style,draws,None if times is None else times[k],cache)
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
def audit_path(c,e,notes,nets,style,name,draws,paths=None):
    # 只在本局的獨立核帳內共用。輸入和實採逐幀相同時，父代分數及同角色的零帳結果相同。
    if paths is None:
        paths={}
    key=tuple((r.obs,r.active,r.control,r.action,r.reason) for r in e.rows)
    if key not in paths:
        paths[key]=(learn.path(c,e,nets['parent'],style['cue']),{})
    data,projections=paths[key]
    if data is None:
        if any(r.active for r in e.rows):
            raise ValueError('遺失有效幀')
        return {}
    result={}
    for k in x.METERED if name=='parent' else (name,):
        if k not in projections:
            projections[k]=learn.projected(data,nets[k],k,style)
        scores,stats,choices=projections[k]
        result[k]=stats
        if name=='parent':
            continue
        for i,ctx,q,(a,kind,_,fee) in zip(data['indices'],data['contexts'],scores,choices,strict=True):
            r=e.rows[i]
            actual=a if draws is None else x.draw(q,draws[i])
            if (notes[i][5:]!=(ctx.margin,ctx.risk,ctx.clear,ctx.back,ctx.hint,ctx.band) or notes[i][0][:5]!=(kind,a,fee.spent,fee.cap,fee.left)
                    or actual!=r.action or not r.obs[0]&(1<<actual)
                    or float(q.log_softmax(-1)[actual])!=r.logp):
                raise ValueError('實採、分布或帳目重建失敗')
    return result


# 舊情境保留原分類，新增調整與實際折返另列。控制或視野中斷不算連續折返。
def grade(c,e,notes):
    original=[]
    for n in notes:
        item=n[0]
        if item and item[0].startswith(('outward_','returning_')):
            item=(item[0].split('_')[1],*item[1:])
        original.append((item,*n[1:]))
    r,events=previous.grade(c,e,original)
    for band in x.BANDS:
        r[band]=sum(bool(n[0] and n[0][0].startswith(band+'_')) for n in notes)
    r['reversals']=sum(bool(row.active and row.action and row.action==n[8])
                       for row,n in zip(e.rows,notes,strict=True))
    return r,events


# 逐局核對完整的計數、控制與終止證據。避免布林值加總後被當成整數。
def valid_row(row,sample):
    if type(row) is not dict or row.keys()!=set(PAIR if sample else NAMES):
        return False
    controls=set()
    for r in row.values():
        if (type(r) is not dict or r.keys()!=FIELDS or type(r['reason']) is not str
                or any(type(v) is not int or v<0 for k,v in r.items() if k!='reason')):
            return False
        reason=r['reason']
        controls.add(reason if reason in ('unsupported','manual') else None)
        frames=r['eligible']-r['navigation']
        if reason=='unsupported':
            if r['steps']!=1 or any(v for k,v in r.items() if k not in ('steps','reason')):
                return False
            continue
        if (reason not in ('arrived','timeout','manual','no_route')
                or not 0<r['normal']<=frames or not r['eligible']+r['wait']<=r['steps']<=m.CONTRACT['steps']
                or frames!=r['policy_moves']+r['policy_stops'] or r['moves']!=r['policy_moves']+r['navigation']
                or r['arrived']!=int(reason=='arrived') or r['direct']!=int(r['arrived'] and not r['navigation'])
                or r['timeout']!=int(reason=='timeout') or r['timeout'] and r['steps']!=m.CONTRACT['steps']
                or reason=='manual' and (r['steps']!=3 or frames!=2 or r['wait'] or r['navigation'])):
            return False
    # 控制切換由同圖的外部事件決定，兩版抽樣只使用沒有人工接管的回歸圖。
    return len(controls)==1 and (not sample or controls=={None})


# 先按全部局數統計，再對三版參照分別計算共同自主成功局的額外移動。
def group(rows,sample):
    if not rows or not all(valid_row(row,sample) for row in rows):
        raise ValueError('逐局角色、計數或控制證據不符')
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
        counts,runs,checks,paths={},{},{},{}
        for k,(e,notes) in games.items():
            if k!='fixed':
                checks[k]=audit_path(c,e,notes,nets,style,k,draws,paths)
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
