"""FR-32　只按目前線索評估短停餘裕，保留前期的正式移動首選。"""
from dataclasses import dataclass,replace
import math
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v18 import escape as last
from walk_v18.escape import History,Adapter,features,prior,Meter,draw,cost,Charge

BASE,PREVIOUS,CHILD=last.BASE,last.CHILD,'v19_child'
METERED=(*last.METERED,CHILD)
LIMITS=dict(last.LIMITS,margin_frames=14,drop=.016,extra=.010,candidate_steps=32)


@dataclass(frozen=True)
class Context(last.Context):
    margin: int | None
    risk: bool
    clear: bool


# 先更新可見事件與控制段。歷史版只看真實走到舊格的次數，不向世界索取時間。
def state(history,world,obs,cue):
    ctx=last.state(history,world,obs)
    margin=None
    if cue=='time':
        tick=world.tick
        if type(tick) is not int or not 0<=tick<m.CONTRACT['steps']:
            raise ValueError('剩餘時間不合法')
        margin=m.CONTRACT['steps']-tick-abs(obs[2])-abs(obs[3])
        risk=margin<LIMITS['margin_frames']
    elif cue=='history':
        risk=any(count>1 for count in history.visits.values())
    else:
        raise ValueError('無此線索選項')
    clear=(not ctx.info.reset and not ctx.opening and not obs[-1] and not obs[5] and not obs[8]
           and ctx.fresh.bit_count()==1 and (obs[0]>>1).bit_count()==2)
    return Context(ctx.info,ctx.fresh,ctx.opening,margin,risk,clear)


# 只把開發集的兩個偏好送到前期原函式，線索種類不能混用。
def validate(style):
    if (type(style) is not dict or set(style)!={'pause','pace','cue'}
            or style['cue'] not in ('time','history')):
        raise ValueError('缺少偏好或線索種類')
    base=dict(pause=style['pause'],pace=style['pace'])
    last.validate(base)
    return base


# 同一幀只改延續提案的零號分數，先求可支付降幅，再以實際浮點分布驗算。
def steady(z,q,fee,limit):
    budget=min(LIMITS['extra'],LIMITS['rate']-fee.spent,fee.left-LIMITS['reserve'])
    if budget<=0 or limit<=0:
        return None
    p=float(z.double().softmax(-1)[0])
    start=float(q.double().softmax(-1)[0])
    if not 0<start<1:
        return None
    lo,hi=0.,limit
    for i in range(LIMITS['rounds']+1):
        delta=hi if not i else (hi+lo)/2
        change=start*math.expm1(-delta)
        added=p*delta+math.log1p(change)
        drop=-(1-start)*change/(1+change)
        if added<=budget and drop<=LIMITS['drop']:
            lo=delta
            if not i:
                break
        else:
            hi=delta
    for factor in (1.,.999):
        out=q.clone()
        out[0]-=lo*factor
        spent=cost(z,out)
        diff=spent-fee.spent
        left=fee.left-diff
        drop=start-float(out.double().softmax(-1)[0])
        if (0<drop<=LIMITS['drop'] and 0<diff<=budget and spent<=min(fee.cap,LIMITS['rate'])
                and left>=LIMITS['reserve']):
            return out,Charge(fee.cap,spent,left)
    return None


# 先在同額度副本試算第21期。正式帳只採用一次最終分布，撤回時保留第20期的自然競爭。
@torch.no_grad()
def adjust(name,z,ctx,net,cash,style,alpha=1.):
    base=validate(style)
    if (style['cue']=='time')!=(ctx.margin is not None):
        raise ValueError('線索與觀察不符')
    if name!=CHILD:
        return last.adjust(name,z,ctx,net,cash,base,alpha)
    trial=Meter()
    trial.credit,trial.ticks=cash.credit,cash.ticks
    q,a,kind,info,fee=last.adjust(PREVIOUS,z,ctx,net,trial,base,alpha)
    if kind=='rest' and ctx.risk:
        q,a,_,info,fee=last.adjust(BASE,z,ctx,net,cash,base,alpha)
        return q,a,'withdraw',info,fee
    if kind=='pace' and ctx.clear and info.pulse<0 and ctx.fresh==1<<a:
        change=steady(z,q,fee,alpha*base['pace'])
        if change is not None:
            q,fee=change
            kind='steady'
    cash.credit,cash.ticks=fee.left,trial.ticks
    return q,a,kind,info,fee


# 由已實採路徑重建事前資料。控制、觀察或終局不同立即停止。
def contexts(c,e,cue):
    world=m.World(c)
    history=History()
    for row in e.rows:
        obs=world.observe_local()
        if obs!=row.obs:
            raise ValueError('重演觀察不符')
        yield state(history,world,obs,cue)
        actual,_=world.advance(0 if obs[-1]==3 else row.action)
        if (actual.control,actual.action,actual.reason)!=(row.control,row.action,row.reason):
            raise ValueError('重演動作控制或結局不同')
        history.advance(obs,actual.action)
    if not world.reason:
        raise ValueError('重演未完成')


# 一次推論同時傳回實際動作、價值、記憶及可重算帳目，抽樣只改最後的選取方式。
def choose(net,obs,h,ctx,cash,name,style,u=None):
    if obs[-1]:
        cash.reset()
        return 0,0.,0.,None,None
    if net is None:
        return obs[1],0.,0.,None,None
    active=name in METERED
    z,v,h=(net.base if active else net)(features(obs),h)
    if not (math.isfinite(float(v)) and torch.isfinite(h).all() and torch.isfinite(z).all()):
        raise ValueError('政策輸出非有限')
    note=None
    if active:
        q,a,kind,_,fee=adjust(name,z,ctx,net,cash,style)
        note=(kind,a,fee.spent,fee.cap,fee.left,cash.ticks)
    else:
        q,a=z,int(z.argmax())
    if u is not None:
        a=draw(q,u)
    if not obs[0]&(1<<a):
        raise ValueError('超出合法遮罩')
    return a,float(q.log_softmax(-1)[a]),float(v),h,note


# 獨立從起點前進，控制幀照樣消耗絕對步號。完整帳目和觀察留作先封存後重演。
@torch.no_grad()
def rollout(c,net,name,style,draws=None,times=None):
    if draws is not None and (c.split not in ('smoke','regression') or name not in (PREVIOUS,CHILD)
                              or len(draws)!=m.CONTRACT['steps']):
        raise ValueError('限回歸抽樣檢查')
    world=m.World(c)
    history=History()
    cash=Meter()
    h=None
    actions,notes,values=[],[],[]
    while not world.reason:
        obs=world.observe_local()
        start=perf_counter_ns()
        ctx=state(history,world,obs,style['cue'])
        u=None if draws is None else draws[world.tick]
        a,lp,v,h,note=choose(net,obs,h,ctx,cash,name,style,u)
        r,_=world.advance(a)
        history.advance(obs,r.action)
        if times is not None and note and (note[0]!='regular' or note[3]):
            times.append((perf_counter_ns()-start)/1e6)
        notes.append((note,getattr(ctx.info,'view',None),ctx.opening,ctx.fresh,history.span,
                      ctx.margin,ctx.risk,ctx.clear))
        values.append((lp,v))
        actions.append(r.action)
    e=m.play(c,actions=actions)
    rows=tuple(replace(r,logp=lp,value=v) for r,(lp,v) in zip(e.rows,values,strict=True))
    return replace(e,rows=rows),notes
