"""FR-32　十一版共同觀察與獨立走位。封存後重演才給分。"""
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
from walk_v6 import pauses as p
from walk_v6.evaluate import first_difference,outcomes
from . import escape as x,learn as l,scenes as s
from .escape import METERED

from walk_v7.evaluate import streak as count_streak
from walk_v10 import cycles
from . import measures

NAMES=('fixed','imitation','parent',*METERED)
REFS=NAMES[2:-1]
RULES={**prior.RULES,'primary':'v17_child-v17_control-direct','first':1,'warm':10,'timed':100,
       'pauses':p.WINDOW,'roles':dict(v11_child='return_pause',v12_child='branch',
                                      v13_child='reserve',v14_child='cycle',
                                      v15_child='backtrack',v16_child='fork',
                                      v17_control='sight',v17_child='sight'),
       'probe_seed':48950,'refs':list(x.LEGACY),'strict':['first_wrong','transfer_timeout'],'strict_ref':'v16_child',
       'detour_min':['v12_child','v13_child','v14_child'],'revisits_ref':'v16_child',
       'loop_ref':'v16_child','trio_ref':'v16_child',
       'extra_ref':'v16_child','multi_ref':'v16_child','detour_count':16,'sight_radius':x.sight.RADIUS}


# 同權重的七個角色必須綁定同一物件，指紋另外記錄執行規則。
def versions(nets):
    if (set(nets)!=set(NAMES) or nets['fixed'] is not None or
            any(nets[k] is not nets['v17_child'] for k in RULES['refs']) or
            nets['v17_control'] is nets['v17_child'] or
            type(nets['parent']) is not m.Policy or type(nets['imitation']) is not m.Policy):
        raise ValueError('版本、共用權重或決策角色不符')
    out={k:signature(nets[k]) for k in NAMES[1:3]}
    for k in NAMES[3:]:
        net=nets[k]
        if (type(net) is not x.Adapter or signature(net.base)!=out['parent'] or
                net.offset.shape!=(4,) or not torch.isfinite(net.offset).all() or
                not torch.equal(net.offset,nets['v17_child'].offset)):
            raise ValueError('凍結骨幹或方向層不符')
        out[k]=dict(model=signature(net),mode=RULES['roles'][k],
                    pause_slot=0 if k=='v11_child' else 2)
    return dict(fixed='fixed',**out)


# 在同一條給定路徑上讓各角色獨立結帳，核對路徑提供者的首選及策略機率。
@torch.no_grad()
def shadow(c,e,nets,owner):
    h=imitation=None
    rows=[]
    meters={k:x.Meter() for k in METERED}
    for i,(r,info) in enumerate(zip(e.rows,x.prefixes(c,e),strict=True)):
        if not r.active:
            h=imitation=None
            for cash in meters.values():
                cash.reset()
            continue
        info=replace(info,reset=info.reset or h is None)
        inputs=x.features(r.obs)
        parent,_,h=nets['parent'](inputs,h)
        info=x.bind(info,parent)
        scores={'parent':parent}
        votes={'fixed':r.obs[1],'parent':int(parent.argmax())}
        if owner=='parent':
            z,_,imitation=nets['imitation'](inputs,imitation)
            votes['imitation']=int(z.argmax())
        charges={}
        for k in NAMES[3:]:
            scores[k],charges[k]=x.adjust(k,parent,info,nets[k],meters[k],votes['parent'])
            votes[k]=x.selected(parent,scores[k],votes['parent'])
        rows.append((i,votes,info,r.obs[5]<2,scores,charges))
    validate_shadow(rows,e,owner)
    return rows


# 共用前仍逐一核對該版本所有有效幀的動作、遮罩及機率，父代的額外建議不得混入。
def validate_shadow(rows,e,owner):
    required=set(NAMES) if owner=='parent' else set(NAMES)-{'imitation'}
    for i,(j,votes,_,_,scores,_) in zip((n for n,r in enumerate(e.rows) if r.active),rows,strict=True):
        r=e.rows[i]
        if (i!=j or set(votes)!=required or votes[owner]!=r.action
                or not all(r.obs[0]&(1<<a) for a in votes.values())
                or float(scores[owner].log_softmax(-1)[r.action])!=r.logp):
            raise ValueError('正式首選、機率、實採或遮罩不符')


# 每局的快取只存八個實扣版的完整軌跡，整段結構逐項相等才可共用事後分析。
def observed_rows(c,e,nets,owner,cache,views):
    key=(views,tuple((r.obs,r.control,r.action,r.reason) for r in e.rows))
    if cache is not None and owner in METERED and key in cache:
        validate_shadow(cache[key],e,owner)
        return cache[key]
    rows=shadow(c,e,nets,owner)
    if digest([(i,r.view) for i,_,r,*_ in rows if getattr(r,'view',None)])!=views:
        raise ValueError('獨立重演的視線與實走不符')
    if cache is not None and owner in METERED:
        cache[key]=rows
    return rows


# 以共同父代鎖定逐幀建議，另鎖定十一條獨自走完的實採動作與路徑摘要。
def forecast(c,nets,times=None):
    tracks={k:dict(longest=0,long_frames=0) for k in NAMES}
    views={k:[] for k in NAMES}
    games={k:x.rollout(c,nets[k],name=k,stats=tracks[k],views=views[k],
                       latency=None if times is None else times[k]) for k in NAMES}
    rows=shadow(c,games['parent'],nets,'parent')
    if views['parent']!=[(i,r.view) for i,_,r,*_ in rows if getattr(r,'view',None)]:
        raise ValueError('父代路徑的視野重演不符')
    pred=dict(source=s.source(c),tracks=tracks,sight={k:digest(v) for k,v in views.items()},
              step_ms=m.CONTRACT['ms'],votes=[[r[0],r[1]] for r in rows],
              accounts=digest([[vars(r[5][k]) for k in METERED] for r in rows]),
              actions={k:[r.action for r in e.rows] for k,e in games.items()},
              trajectory={k:digest([(r.obs,r.control,r.action,r.reason,r.reward,r.logp) for r in e.rows])
                          for k,e in games.items()})
    return pred,games,rows


# 僅輸出計分前取得的預測與身分。
@torch.inference_mode()
def predict(cases,nets):
    return dict(versions=versions(nets),games=[forecast(c,nets)[0] for c in cases])


# 同一路徑上分別使用每版自己的觸發條件，靜默時不累加連續次數。
def facts(row,name):
    return x.effective(name,row[2],row[1]['parent'])


# 在共同路線或各自路線上，按各版實際可提案的幀計算。
def streak(rows,name):
    return count_streak(((r[0],r[1],facts(r,name)) for r in rows),name)


# 逐幀重算收支、階層決策和聯合最高項，未觸發及非連停另外核對。
def drift(rows):
    normal=torch.tensor([r[3] for r in rows])
    z={k:torch.stack([r[4][k] for r in rows]) for k in rows[0][4]}

    # 相對父代時依該版本帳法核對，對照組和子代只比各自分布及建議。
    def pair(a,b):
        info=[facts(r,b) for r in rows]
        quiet=torch.tensor([r.raw is None for r in info])
        if a=='parent' and b in METERED:
            result=l.audit(z[a],z[b],info,[r[5][b] for r in rows])
        else:
            result=prev.compare(z[a],z[b])
        filtered=prev.compare(z[a][normal],z[b][normal])
        actual=x.pick(z['parent'],z[b],True)
        if actual.tolist()!=[r[1][b] for r in rows]:
            raise ValueError('分布與正式首選不同')
        pulse=torch.tensor([r.pulse>=0 for r in info])
        if a=='parent':
            if not torch.equal(z[a][pulse,1:],z[b][pulse,1:]):
                raise ValueError('短停提案改動了移動分數')
            if not torch.equal(z[a][~pulse,0],z[b][~pulse,0]):
                raise ValueError('方向提案改動了停步分數')
            expected=0 if b=='v11_child' else 2
            if any(r.pulse>=0 and r.pulse!=expected+r.context for r in info):
                raise ValueError('停步偏好套用到錯誤角色或情境')
            if b in x.TIMED:
                x.check_sequence(b,z[a],z[b],info,[r[5][b] for r in rows])
            result['stop']=dict(opportunities=int(pulse.sum()),support=int((pulse&(actual==0)).sum()),
                                before=float(z[a][pulse].softmax(-1)[:,0].sum()),
                                after=float(z[b][pulse].softmax(-1)[:,0].sum()))
        result.update(selected=sum(v[a]!=v[b] for _,v,*_ in rows),
                      triggered=int((~quiet).sum()),normal=filtered['n'],
                      joint_mismatch=int((actual!=z[b].argmax(-1)).sum()),
                      stay_mean=filtered['stay_mean'],stay_max=filtered['stay_max'],
                      quiet=float((z[a][quiet]-z[b][quiet]).abs().max()) if quiet.any() else None)
        return result

    checked={**{k:pair('parent',k) for k in NAMES[3:]},'paired':pair(*NAMES[-2:])}
    if any(r['stay_mean']>prev.RULES['stay'] for r in checked.values()):
        raise ValueError('非連停幀平均停步機率降幅超限')
    return checked


# 每份影子都含八版獨立的分布與帳。整批逐幀同一物件才共用重算結果。
def actual_drift(paths,reuse=True):
    results={}
    for name,rows in paths.items():
        for other in results:
            previous=paths[other]
            if reuse and len(rows)==len(previous) and all(a is b for a,b in zip(rows,previous,strict=True)):
                results[name]=results[other]
                break
        else:
            results[name]=drift(rows)
    return results


# 分開統計已走完三圈、合法提案機會、暫留額度、提案及受限後實際改選。
@torch.no_grad()
def long_moves(rows,name,net):
    stats=dict(long_seen=0,opportunity=0,banked=0,guard=0,proposed=0,full_switch=0,limited=0,changed=0)
    for _,votes,info,_,z,charges in rows:
        if info.span<x.LIMITS['long']:
            continue
        stats['long_seen']+=1
        phi=x.effective(name,info,votes['parent']).raw
        guard=x.mode(name,info,votes['parent']) in ('guard','keep','leave')
        if info.raw is None and phi is None and not guard:
            continue
        stats['opportunity']+=1
        if phi is None:
            if charges[name].spent or not torch.equal(z[name],z['parent']):
                raise ValueError('暫留額度時不可更動父代分數')
            stats['guard' if guard else 'banked']+=1
            continue
        stats['proposed']+=1
        base=z['parent']
        full=int(x.pick(base,raw.correct(base,phi,net.weight),True))
        stats['full_switch']+=int(full!=votes['parent'])
        stats['limited']+=int(full!=votes['parent'] and votes[name]==votes['parent'])
        stats['changed']+=int(votes[name]!=votes['parent'])
    return stats


# 僅讀封存動作與逐局分數，為每個參照補齊勝、負、平和首個分歧。
def comparisons(locked,result):
    games=locked['games']
    if (digest(locked)!=result['proof'] or not games or len(games)!=result['n']
            or len({g['source'] for g in games})!=len(games)):
        raise ValueError('對照來源或局數不符')
    rows=[]
    for game,counts in zip(games,result['details'],strict=True):
        actions=game['actions']
        for k in (*REFS,'v17_child'):
            if not actions[k] or len(actions[k])!=counts[k]['steps']:
                raise ValueError('版本動作長度不符')
        child=counts['v17_child']
        refs={k:dict(delta=child['arrived']-counts[k]['arrived'],direct=child['direct']-counts[k]['direct'],
                     reason=counts[k]['reason'],
                     first=first_difference(actions['v17_child'],actions[k])) for k in REFS}
        rows.append(dict(source=game['source'],reason=child['reason'],step_ms=game['step_ms'],refs=refs))
    return rows


# 將每一筆方向提案歸入唯一結果。能用累積餘額與實際改選另外交叉統計。
def disposition(fee,parent,switched):
    if not fee.deferred:
        return 'changed' if switched else 'unchanged'
    if not parent:
        return 'stopped'
    if fee.floor is None:
        return 'single'
    if fee.floor>x.LIMITS['peak']:
        return 'peak'
    return 'balance' if fee.floor>fee.cap else 'time'


# 回傳同一前綴上兩方的事前可用上限、上一幀結餘、計時與方向。
def witness(name,rule,action,fee,before):
    left,ticks=before
    return dict(role=name,rule=rule,action=action,balance=left,ticks=ticks,cap=fee.cap,
                window=getattr(fee,'window',fee.cap),deferred=getattr(fee,'deferred',False),
                pooled=getattr(fee,'pooled',False))


# 規則相同時，雙向檢查首個實際動作差是否有餘額、計數或時間限制的證據。
def cause(now,old,skipped):
    k,prior=now['rule'],old['role']
    if k!=old['rule'] or k=='pause' and prior=='v11_child':
        if prior=='v12_child' and skipped and (old['rule'] in ('retreat','trio')
                or old['rule']=='leave' and k not in ('multi','short','backtrack')):
            return 'history'
        return k
    if now['cap']!=old['cap'] and now['balance']!=old['balance']:
        return 'credit'
    if now['window']!=old['window'] or now['deferred']!=old['deferred']:
        if prior in ('v13_child','v14_child','v15_child','v16_child') and now['ticks']!=old['ticks'] and not now['pooled']:
            return 'ticks'
        return 'window'
    raise ValueError('與基準的首次分歧缺乏介入或額度依據')


# 只記本版實際路線上的方向提案。以原局零起步號連回封存動作，停步和靜默幀另計。
def direction_log(rows,name,cancelled=None):
    records=[]
    for row in rows:
        i,votes,info,_,_,charges=row
        fee=charges[name]
        if cancelled is not None and x.cancelled(name,info,votes['parent']):
            cancelled.append(dict(step=i,view=info.view,source=info.example,rule='pause',
                                  parent=votes['parent'],action=votes[name],spent=fee.spent,left=fee.left))
        if not fee.cap or facts(row,name).pulse>=0:
            continue
        parent,action=votes['parent'],votes[name]
        switched=action!=parent
        deferred=getattr(fee,'deferred',False)
        pooled=getattr(fee,'pooled',False)
        timed=getattr(fee,'timed',getattr(fee,'window',None))
        floor=getattr(fee,'floor',None)
        eligible=pooled and floor is not None and timed<floor<=fee.cap
        reason=disposition(fee,parent,switched) if deferred else ('changed' if switched else 'unchanged')
        rule=x.mode(name,info,parent)
        records.append(dict(step=i,rule=rule,reason=reason,
                            parent=parent,action=action,switched=switched,deferred=deferred,
                            cap=fee.cap,timed=timed,window=getattr(fee,'window',fee.cap),floor=floor,
                            spent=fee.spent,left=fee.left,pooled=pooled,eligible=eligible))
        if rule=='sight':
            records[-1]['view']=info.view
        if rule=='fork':
            records[-1]['source']=info.example
    return records


# 每一版在共同行動前綴上獨立累積計數。遇控制中斷、事件或新局，歸零後重新取證。
def interventions(rows,games,frames,cancelled):
    offered=dict(sight=0,fork=0,backtrack=0,dead=0,multi=0,short=0,early=0,regular=0,bounce=0,pause=0,retreat=0,trio=0)
    changed=offered.copy()
    guarded=prevented=kept=left=deferred=reserved=applied_same=0
    child='v17_child'
    causes={k:None for k in x.LEGACY}
    status=dict(stopped=0,single=0,peak=0,balance=0,time=0,unchanged=0,changed=0)
    spent=dict(unchanged=0.,changed=0.)
    eligible=used=0
    last=-2
    state={}
    for i,votes,info,_,scores,charges in rows:
        if info.reset or last+1!=i:
            state={k:(0.,0) for k in (*x.LEGACY,child)}
        last=i
        parent=votes['parent']
        kind=x.mode(child,info,parent)
        switched=votes[child]!=parent
        skipped=info.branch is not None and not info.fresh
        deferred+=int(skipped)
        fee=charges[child]
        if kind in ('guard','keep','leave'):
            if switched or fee.spent or not torch.equal(scores[child],scores['parent']):
                raise ValueError('保留決策改動了父代')
            guarded+=int(kind=='guard')
            kept+=int(kind=='keep')
            left+=int(kind=='leave')
            prevented+=int(bool(info.dead&(1<<votes['v16_child'])))
        elif x.effective(child,info,parent).raw is not None:
            offered[kind]+=1
            changed[kind]+=int(switched)
            if kind!='pause':
                key=disposition(fee,parent,switched)
                status[key]+=1
                if not fee.deferred:
                    spent[key]+=fee.spent
                reserved+=int(fee.deferred)
                applied_same+=int(not fee.deferred and not switched)
                if fee.pooled and fee.floor is not None and fee.timed<fee.floor<=fee.cap:
                    eligible+=1
                    used+=int(switched)
        for prior in causes:
            if causes[prior] is None and votes[child]!=votes[prior]:
                rule=x.mode(prior,info,parent)
                now=witness(child,kind,votes[child],fee,state[child])
                old=witness(prior,rule,votes[prior],charges[prior],state[prior])
                causes[prior]=dict(step=i,kind=cause(now,old,skipped),former=rule,current=kind,
                                   new=now,old=old,mask=games[child].rows[i].obs[0])
        for k,(_,ticks) in state.items():
            f=charges[k]
            restart=isinstance(f,x.prev.Attempt) and not f.deferred or x.mode(k,info,parent)=='pause'
            state[k]=(f.left,0 if restart or k not in x.TIMED else ticks+1)
    for prior,item in causes.items():
        first=first_difference(*[[r.action for r in games[k].rows] for k in (child,prior)])
        if (first is None)!=(item is None):
            raise ValueError('首次分歧與實採不符')
        if first:
            i=first['step']
            a,b=games[child].rows[i],games[prior].rows[i]
            if (item['step']!=i or item['new']['action']!=a.action or item['old']['action']!=b.action
                    or a.obs!=b.obs or a.control!=b.control or a.control!='policy'):
                raise ValueError('首次分歧沒有共同觀察或雙方實採佐證')
    trace=frames[child]
    if (sum(r['rule']=='sight' for r in trace)!=offered['sight']
            or sum(r['rule']=='fork' for r in trace)!=offered['fork']
            or Counter(r['reason'] for r in trace)!=Counter(status)
            or sum(r['eligible'] for r in trace)!=eligible
            or sum(r['eligible'] and r['switched'] for r in trace)!=used
            or any(abs(sum(r['spent'] for r in trace if r['reason']==key)-v)>1e-10
                   for key,v in spent.items())):
        raise ValueError('逐幀方向紀錄和整局收支不符')
    return dict(frames=frames,cancelled=cancelled,offered=offered,changed=changed,guarded=guarded,kept=kept,left=left,prevented=prevented,
                deferred=deferred,reserved=reserved,applied_same=applied_same,first=causes,
                status=status,spent=spent,eligible_pool=eligible,changed_pool=used)


# 診斷用亂數只由回歸局序和絕對步數決定。兩版分別走完整局，不插停或回寫。
def probe(c,nets,index):
    if c.split not in ('regression','smoke') or s.fixed(c.split)[index]!=c:
        raise ValueError('抽樣僅限回歸和自測')
    gen=torch.Generator().manual_seed(RULES['probe_seed']+index)
    draws=torch.rand(m.CONTRACT['steps'],generator=gen,dtype=torch.float64).tolist()
    result={}
    for name in ('v16_child','v17_child'):
        stop=dict(opportunities=0,before=0.,after=0.)
        e=x.rollout(c,nets[name],name=name,draws=draws,probe=stop)
        runs=p.episodes(c,e)
        summary=measures.account(cycles.replay(c,e),runs)
        result[name]=dict(**summary,steps=len(e.rows),reason=e.rows[-1].reason,runs=runs,
                          kinds={k:sum(r['kind']==k for r in runs) for k in p.KINDS},
                          actions=digest([r.action for r in e.rows]),
                          pauses=summary['policy_stops'],stop=stop,wait=sum(r.control=='wait' for r in e.rows),
                          wait_moved=sum(r.control=='wait' and r.action!=0 for r in e.rows),
                          navigation=sum(r.control=='navigation' for r in e.rows))
    return result


# 逐一指出贏過哪一版，從同一起點找第一個歧異並檢查全局代步。
def gain(c,games,counts,observed):
    child=games['v17_child']
    beaten=[k for k in REFS if any(counts['v17_child'][f]>counts[k][f] for f in ('direct','arrived'))]
    if not beaten:
        return None
    evidence={r[0]:r for r in observed}
    nav=counts['v17_child']['navigation']
    first={}
    for k in beaten:
        for i,(a,b) in enumerate(zip(child.rows,games[k].rows)):
            if a.action!=b.action:
                row=evidence.get(i)
                witness=None
                if (row and row[1].get('v17_child')==a.action and row[1].get(k)==b.action
                        and a.obs==b.obs and a.control==b.control=='policy'):
                    info=row[2]
                    parent=row[1]['parent']
                    kind=x.mode('v17_child',info,parent)
                    if facts(row,'v17_child').raw is not None or kind in ('guard','keep','leave'):
                        witness=kind
                    elif (k=='v12_child' and info.branch is not None and not info.fresh
                          and a.action==parent and x.mode(k,info,parent) in ('retreat','trio')):
                        witness='history'
                first[k]=dict(step=i,relative=a.obs[2:4],other=b.action,child=a.action,control=a.control,
                              mask=a.obs[0],witness=witness,triggered=witness is not None)
                break
    own=len(first)==len(beaten) and all(autonomous(nav,r['triggered'],r['control']=='policy')
                                        for r in first.values())
    return dict(source=s.source(c),family=c.family,beaten=beaten,navigation=nav,first=first,autonomous=own)


# 分母保留逾時、接管與未支援，局數和同一局的重複次數分開。
def group(rows):
    models={}
    for name in NAMES:
        games=[r[name] for r in rows]
        totals={k:sum(r[k] for r in games) for k in games[0] if k!='reason'}
        totals['longest']=max(r['longest'] for r in games)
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

    # 同一局兩版之差，固定位置配對重抽，保留勝負及平手。
    def pairs(field):
        result={}
        for k in REFS:
            diffs=[r['v17_child'][field]-r[k][field] for r in rows]
            result[k]=dict(delta=sum(diffs)/len(diffs),ci95=list(exam.interval(diffs)),
                           gained=diffs.count(1),lost=diffs.count(-1))
        return result

    return dict(n=len(rows),total=total['models'],families=families,paired=pairs('arrived'),
                direct=pairs('direct'),details=rows,
                worst=min((g['models']['v17_child']['arrived']-g['models'][k]['arrived'])/g['n']
                          for g in buckets for k in REFS),
                fallback=max(r['fallback'] if r['fallback'] is not None else 1.
                             for g in buckets for r in g['models'].values()),
                violations=sum(r['violations'] for r in total['models'].values()))


# 封存後才核對每條軌跡與同觀察建議，另查實扣路徑分布與決策耗時。
@torch.inference_mode()
def replay(cases,nets,locked,*,seeds=None,reuse=True):
    if (not cases or cases[0].split not in ('regression','held','smoke') or
            cases!=s.batch(cases[0].split,seeds) or set(locked)!={'versions','games'} or
            locked['versions']!=versions(nets) or len(locked['games'])!=len(cases)):
        raise ValueError('封存來源、版本或分母不符')
    details,gains,common,pauses=[],[],[],[]
    times={k:[] for k in NAMES}
    actual={k:[] for k in METERED}
    sequences=[]
    changes=[]
    junctions=[]
    routes=[]
    for c,saved in zip(cases,locked['games'],strict=True):
        pred,games,observations=forecast(c,nets,times)
        if digest(pred)!=digest(saved):
            raise ValueError('重演有差異')
        common.extend(observations)
        runs={}
        frames={}
        cancelled={k:[] for k in METERED}
        cache={} if reuse else None
        for k in METERED:
            observed=observed_rows(c,games[k],nets,k,cache,pred['sight'][k])
            actual[k].extend(observed)
            runs[k]=streak(observed,k)
            frames[k]=direction_log(observed,k,cancelled[k])
            if k=='v17_child':
                child_rows=observed
        changes.append(interventions(child_rows,games,frames,cancelled))
        sequences.append(runs)
        counts={k:prior.grade(e) for k,e in games.items()}
        events={k:p.episodes(c,e) for k,e in games.items()}
        for k,r in counts.items():
            steps=list(cycles.replay(c,games[k]))
            r.update(p.counts(events[k]),**pred['tracks'][k],**measures.cycles(steps),
                     **measures.account(steps,events[k]),
                     timeout=int(r['reason']=='timeout'),
                     direct=int(r['arrived'] and not r['navigation']),loop_games=int(r['loop']>0),
                     loop_timeout=int(r['loop']>0 and r['reason']=='timeout'))
            if (r['eligible']!=r['policy_stops']+r['moves'] or r['moves']!=r['policy_moves']+r['navigation']
                    or r['policy_stops']!=sum(a.active and a.action==0 for a in games[k].rows)
                    or r['policy_stops']!=r['event_stops']+sum(r[f+'_frames'] for f in p.KINDS)):
                raise ValueError('策略、代步或停步分類與實採不符')
        if c.supported and c.manual<0 and (not counts['fixed']['arrived'] or counts['fixed']['steps']>=112):
            raise ValueError('參考導航無法提早完成')
        if c.family=='door' and c.supported:
            fixed=games['fixed'].rows
            if counts['fixed']['wait']!=60 or sum(r.control=='door' for r in fixed)!=1:
                raise ValueError('固定導航未完整等門')
            for name,e in games.items():
                if counts[name]['arrived'] and (counts[name]['wait']!=60 or sum(r.control=='door' for r in e.rows)!=1):
                    raise ValueError('門房未等滿就抵達')
        # 只有比對過封存動作後才可使用拓撲。前後兩處以通過順序辨認，不傳回策略。
        if c.family=='detour':
            targets=measures.dead_corridors(c,games['fixed'])
            if len(targets)!=(2 if c.split=='held' else 1):
                raise ValueError('必經旁路直廊數與預先定義不符')
            junctions.append(dict(index=len(details),models={
                name:measures.first_choices(c,e,targets) for name,e in games.items()}))
        if c.family in ('transfer','escape'):
            routes.append(dict(index=len(details),family=c.family,models={
                k:dict(reason=counts[k]['reason'],last_offset=games[k].rows[-1].obs[2:4],
                       offers=sum(r['rule']=='sight' for r in frames[k]),
                       changes=sum(r['rule']=='sight' and r['switched'] for r in frames[k]))
                for k in ('v16_child','v17_child')}))
        gained=gain(c,games,counts,child_rows)
        if gained:
            gains.append(gained)
        details.append(counts)
        pauses.append(events)
    if versions(nets)!=locked['versions']:
        raise ValueError('重演中版本變動')
    out=summarize(cases,details)
    out['efficiency']=measures.efficiency(details)
    out['interventions']=changes
    out['junctions']=junctions
    out['routes']=routes
    out['early_direct']=sum(r['changed']['early']>0 and d['v17_child']['direct']
                            for r,d in zip(changes,details,strict=True))
    if cases[0].split=='held':
        flags=[s.novel(c) for c in cases]
        if len(flags)!=96 or sum(flags)!=32:
            raise ValueError('未見結構局數不符')
        out['subsets']={key:group([r for r,f in zip(details,flags,strict=True) if f==flag])
                        for key,flag in [('novel',True),('familiar',False)]}
    out['long_moves']=dict(common={k:long_moves(common,k,nets[k]) for k in METERED},
                           actual={k:long_moves(r,k,nets[k]) for k,r in actual.items()})
    out.update(proof=digest(locked),gains=gains,drift=drift(common),pauses=pauses,
               outcomes={k:outcomes(details,k) for k in NAMES},
               actual=actual_drift(actual,reuse),
               recovery={k:dict(samples=len(times[k]),p99_ms=exam.p99(times[k]) if times[k] else None)
                         for k in NAMES[3:]})
    out['comparisons']=comparisons(locked,out)
    out['streaks']=dict(common={k:streak(common,k) for k in NAMES[3:]},
                        actual={k:streak(r,k) for k,r in actual.items()},games=sequences)
    out['followed']=sum(r['v17_child']['arrived'] and not r['v17_child']['navigation']
                        and sum(seq['v17_child']['changed'][1:3])>0
                        for seq,r in zip(sequences,details,strict=True))
    return out


# 輪替每族全部可操作起點。首筆獨立、預熱十次，整體用六百個原始樣本計算。
@torch.no_grad()
def timing(cases,nets):
    versions(nets)
    groups={}
    for c in cases:
        group=groups.setdefault(c.family,[])
        world=m.World(c)
        obs=world.observe_local()
        if not obs[-1]:
            group.append((s.source(c),obs,world))
    if len(groups)!=6 or not all(groups.values()):
        raise ValueError('圖族缺少可操作起點')
    measured={k:[] for k in NAMES}
    families={}
    for family,group in groups.items():
        models={}
        for k in NAMES:
            times=[]
            for i in range(111):
                _,obs,world=group[i%len(group)]
                start=perf_counter_ns()
                info=x.observe(x.History(),world,obs)
                x.choose(nets[k],obs,None,info,x.Meter(),k)
                times.append((perf_counter_ns()-start)/1e6)
            warm=times[11:]
            measured[k].extend(warm)
            models[k]=dict(first_ms=times[0],p99_ms=exam.p99(warm),samples=len(warm),warmup=10)
        families[family]=dict(sources=[key for key,_,_ in group],models=models)
    first=next(iter(families.values()))['models']
    total={k:dict(first_ms=first[k]['first_ms'],p99_ms=exam.p99(v),samples=len(v),warmup=60)
           for k,v in measured.items()}
    return dict(families=families,total=total)
