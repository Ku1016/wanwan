"""FR-32　從已走過的局部路段取得移動證據。抽樣與首選使用同一份機率。"""
from dataclasses import dataclass,replace
import math
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v18.escape import EMPTY,shift
from walk_v19 import escape as prev
from walk_v19.escape import History,Adapter,prior,Meter,draw,cost,Charge,BASE

P21,PREVIOUS,CHILD=prev.PREVIOUS,prev.CHILD,'v20_child'
METERED=(*prev.METERED,CHILD)
BANDS=('outward','returning')
LIMITS=dict(prev.LIMITS,span=80,extra_turn=.025,share=.10,turn_steps=8)


# 延用同一正規化，只擴大兩軸範圍。教師欄不參與計算。
def features(obs):
    mask,_,x,y,prev,blocked,visited,dead,visible,ctl=obs
    if (any(type(i) is not int for i in obs) or not mask&1 or max(abs(x),abs(y))>LIMITS['span'] or
            not all(0<=v<512 for v in (mask,visited,dead,visible)) or not 0<=prev<9 or
            not 0<=blocked<=20 or not 0<=ctl<=4 or (ctl and mask!=1)):
        raise ValueError('局部觀察不合法')
    scale=max(abs(x),abs(y),1)
    return torch.tensor([[dx,dy,(x*dx+y*dy)/(2*scale),x/scale,y/scale,i==prev,
                          i==0,blocked/20,(visited>>i)&1,(dead>>i)&1,(visible>>i)&1,(mask>>i)&1]
                         for i,(dx,dy) in enumerate(m.DIR)],dtype=torch.float32)


@dataclass(frozen=True)
class Context(prev.Context):
    back: int
    hint: int
    band: str | None


# 核對上一步的實際起訖點。停步、控制或視野事件切斷連續移動。
def reverse(history,obs):
    action=obs[4]
    if not action or not history.trail.steps:
        return 0
    p,q,_=history.trail.steps[-1]
    if q!=obs[2:4] or (p[0]-q[0],p[1]-q[1])!=m.DIR[action]:
        return 0
    return (action+3)%8+1


# 唯一未訪出口優先。雙向都走過時，只有一邊能縮短相對距離才保留證據。
def direction(ctx,obs,back):
    exits=obs[0]&~1
    if (not back or ctx.info.reset or ctx.opening or obs[5] or obs[8] or obs[-1]
            or not (exits&obs[6]&(1<<back)) or exits&obs[7] or exits.bit_count()<2):
        return 0,None
    if ctx.fresh.bit_count()==1:
        return ctx.fresh.bit_length()-1,'outward'
    if not ctx.fresh and exits.bit_count()==2:
        x,y=obs[2:4]
        closer=[i for i,(dx,dy) in enumerate(m.DIR)
                if exits&(1<<i) and abs(x-dx)+abs(y-dy)<abs(x)+abs(y)]
        if len(closer)==1:
            return closer[0],'returning'
    return 0,None


# 前期的時間、視野、停步與控制資訊照原方法取得。這裡不取教師欄。
def state(history,world,obs,cue='time'):
    if cue!='time':
        raise ValueError('本期只接受時間版線索')
    ctx=prev.state(history,world,obs,cue)
    back=reverse(history,obs)
    hint,band=direction(ctx,obs,back)
    return Context(**vars(ctx),back=back,hint=hint,band=band)


# 只把原來兩個偏好和時間線索交給前期，各偏好都要有限且在原上限內。
def validate(style):
    if (type(style) is not dict or set(style)!={'pause','pace','cue',*BANDS} or style['cue']!='time'
            or any(type(style[k]) not in (int,float) or not 0<=style[k]<=LIMITS['pause_cap'] for k in BANDS)):
        raise ValueError('移動證據或線索種類不符')
    base={k:style[k] for k in ('pause','pace','cue')}
    prev.validate(base)
    return base


# 依原父代的移動總機率與第22期的條件機率求新增成本，最後以實際聯合分布結帳。
def project(z,q,a,fee,delta):
    budget=min(LIMITS['extra_turn'],LIMITS['rate']-fee.spent,
               (fee.left-LIMITS['reserve'])*LIMITS['share'])
    if budget<=0 or delta<=0:
        return None
    p=z.double().softmax(0)
    mass=float(p[1:].sum())
    original=float(p[a])
    share=float(q[1:].double().softmax(0)[a-1])
    lo,hi=0.,delta
    for i in range(1+LIMITS['rounds']):
        step=hi if not i else (lo+hi)/2
        added=mass*math.log1p(share*math.expm1(step))-original*step
        if added<=budget:
            lo=step
            if not i:
                break
        else:
            hi=step
    for factor in (1.,.999):
        out=shift(q,a,lo*factor)
        spent=cost(z,out)
        diff=spent-fee.spent
        left=fee.left-diff
        if (0<diff<=budget and spent<=LIMITS['rate'] and left>=LIMITS['reserve']
                and float(out[a])>float(q[a])):
            return out,Charge(min(fee.left+fee.spent,LIMITS['peak']),spent,left)
    return None


# 同額度取得前期完整結果，只對既有移動首選加權。方向時鐘不重領，最終只扣一筆。
@torch.no_grad()
def adjust(name,z,ctx,net,cash,style,alpha=1.):
    base=validate(style)
    if name!=CHILD:
        return prev.adjust(name,z,ctx,net,cash,base,alpha)
    if type(alpha) not in (int,float) or not 0<=alpha<=1:
        raise ValueError('移動插值越界')
    old=prev.adjust(PREVIOUS,z,ctx,net,cash,base)
    q,a,kind,info,fee=old
    if (not ctx.hint or a!=ctx.hint or kind not in ('steady','pace','regular') or info.pulse>=0
            or kind=='regular' and info.raw is not None or not alpha or not style[ctx.band]
            or a!=int(z.argmax()) or float(q[a])<=float(torch.cat((q[:a],q[a+1:])).max())):
        return old
    result=project(z,q,a,fee,alpha*style[ctx.band])
    if result is None:
        return old
    scores,charge=result
    cash.credit=charge.left
    return scores,a,ctx.band+'_'+kind,replace(info,raw=EMPTY,phi=EMPTY),charge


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
def choose(net,obs,h,ctx,cash,name,style,u=None,cache=None):
    if obs[-1]:
        cash.reset()
        return 0,0.,0.,None,None
    if net is None:
        return obs[1],0.,0.,None,None
    active=name in METERED
    model=net.base if active else net
    if cache is None:
        z,v,h=model(features(obs),h)
    else:
        # 單圖無計時預測才共用同一網路、同一記憶物件及完整非教師觀察的前向值。
        key=(model,h,obs[0],obs[2:])
        if key not in cache:
            cache[key]=model(features(obs),h)
        z,v,h=cache[key]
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
def rollout(c,net,name,style,draws=None,times=None,cache=None):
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
        a,lp,v,h,note=choose(net,obs,h,ctx,cash,name,style,u,None if times is not None else cache)
        r,_=world.advance(a)
        history.advance(obs,r.action)
        if times is not None and note and (note[0]!='regular' or note[3]):
            times.append((perf_counter_ns()-start)/1e6)
        notes.append((note,getattr(ctx.info,'view',None),ctx.opening,ctx.fresh,history.span,
                      ctx.margin,ctx.risk,ctx.clear,ctx.back,ctx.hint,ctx.band))
        values.append((lp,v))
        actions.append(r.action)
    e=m.play(c,actions=actions)
    rows=tuple(replace(r,logp=lp,value=v) for r,(lp,v) in zip(e.rows,values,strict=True))
    return replace(e,rows=rows),notes
