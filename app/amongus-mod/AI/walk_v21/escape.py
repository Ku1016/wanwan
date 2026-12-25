"""FR-32　只在實際退回後短暫延續選路，歷期判斷各自保留。"""
from dataclasses import dataclass,replace
import math
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v5.escape import destination
from walk_v18.escape import EMPTY,shift
from walk_v20 import escape as prev
from walk_v20.escape import features,Adapter,prior,Meter,draw,cost,Charge,BASE,P21

P22,PREVIOUS,CHILD=prev.PREVIOUS,prev.CHILD,'v21_child'
PROBES=(P22,PREVIOUS,CHILD)
METERED=(*prev.METERED,CHILD)
BANDS=(*prev.BANDS,'follow')
LIMITS=dict(prev.LIMITS,follow_steps=6,follow_cost=.015,follow_share=.05,follow_reserve=.48)


@dataclass(frozen=True)
class Context(prev.Context):
    entry: int
    remaining: int
    follow: int


class History(prev.History):
    # 舊版仍自行處理週期與支路。額外記憶只供本期使用。
    def __init__(self):
        super().__init__()
        self.clear_follow()

    # 清除本控制段的移動、出口和退路記憶，不重置漂移帳本。
    def clear_follow(self):
        self.edge=None
        self.masks={}
        self.closed=set()
        self.remaining=0

    # 回傳此格已實際退出的支路遮罩，合併歷期與本期已知的出口。
    def retired_mask(self,p,exits):
        if not self.closed and not self.returned:
            return 0
        result=0
        for a in range(1,9):
            if exits&(1<<a):
                edge=(p,destination(p,a))
                if edge in self.closed or edge in self.returned:
                    result|=1<<a
        return result

    # 先核對本格來路及遮罩，僅回傳局部可判別的唯一出口。停一幀不必依賴上一幀動作。
    def continuation(self,obs,ctx,changed):
        mask,_,x,y,action,blocked,visited,dead,visible,control=obs
        p=(x,y)
        entry=0
        if self.edge:
            start,end,last=self.edge
            entry=(last+3)%8+1
            if (end!=p or destination(p,entry)!=start or not mask&(1<<entry)
                    or action!=(0 if blocked else last)):
                self.clear_follow()
                return 0,0
        if (control or changed or visible or ctx.info.reset or ctx.opening or blocked>=2
                or self.masks.get(p,mask)!=mask):
            self.clear_follow()
            return 0,0
        # 初到這格就停步時，也要能在下一幀發現出口改變。
        self.masks[p]=mask
        exits=mask&~1
        if not self.remaining or not entry or exits.bit_count()<2:
            return entry,0
        choices=exits&~((1<<entry)|dead|self.retired_mask(p,exits))
        fresh=choices&~visited
        unique=fresh or choices
        return entry,unique.bit_length()-1 if unique.bit_count()==1 else 0

    # 先核實這一步是否走回已訪格及確實退出支路，再消費動作。單出口起步不算退回。
    def advance(self,obs,action):
        if obs[-1] or not action:
            super().advance(obs,action)
            if obs[-1] or obs[5]>=1:
                self.clear_follow()
            return
        p=obs[2:4]
        q=destination(p,action)
        reversed_edge=self.edge is not None and self.edge[:2]==(q,p)
        others=obs[0]&~(1|(1<<action)|obs[7])
        exhausted=bool(obs[6]&(1<<action)) and not (others&~self.retired_mask(p,others))
        known=(q,p) in self.returned
        super().advance(obs,action)
        branch=exhausted or (not known and (q,p) in self.returned)
        if branch:
            self.closed.add((q,p))
        self.remaining=LIMITS['follow_steps'] if branch or reversed_edge else max(0,self.remaining-1)
        self.masks[p]=obs[0]
        self.edge=(p,q,action)


# 保留第 23 期的連續折返與兩種方向證據，另記本期的來路、步數及偏好。
def state(history,world,obs,cue='time'):
    ctx=prev.state(history,world,obs,cue)
    entry,follow=history.continuation(obs,ctx,world.event)
    return Context(**vars(ctx),entry=entry,remaining=history.remaining,follow=follow)


# 回傳歷期允許的欄位。所有權重都須為事前核准的範圍。
def validate(style):
    if (type(style) is not dict or type(style.get('follow')) not in (int,float)
            or not 0<=style['follow']<=LIMITS['pause_cap']):
        raise ValueError('延續偏好不合法')
    base=style.copy()
    del base['follow']
    prev.validate(base)
    return base


# 被動護欄未改向時才能繼續。脫困、停步提案及有衝突的主動改向都維持原分布。
def compatible(kind,info):
    return info.pulse<0 and (kind in ('steady','pace') or
            kind in ('regular','guard','leave','keep') and info.raw is None)


# 檢查指定動作嚴格勝過所有其他合法動作，平手也不加分。
def strict(scores,a):
    return float(scores[a])>float(torch.cat((scores[:a],scores[a+1:])).max())


# 依原父代的移動總機率與第22期的條件機率求新增成本，最後以實際聯合分布結帳。
def project(z,q,a,fee,delta):
    budget=min(LIMITS['follow_cost'],LIMITS['rate']-fee.spent,
               (fee.left-LIMITS['follow_reserve'])*LIMITS['follow_share'])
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
        if (0<diff<=budget and spent<=LIMITS['rate'] and left>=LIMITS['follow_reserve']
                and float(out[a])>float(q[a])):
            return out,Charge(min(fee.left+fee.spent,LIMITS['peak']),spent,left)
    return None


# 兩個子代各自以第 22 期為基底。本期只支付一次最終分布，不改方向時鐘。
@torch.no_grad()
def adjust(name,z,ctx,net,cash,style,alpha=1.):
    base=validate(style)
    if name!=CHILD:
        return prev.adjust(name,z,ctx,net,cash,base,alpha)
    if type(alpha) not in (int,float) or not 0<=alpha<=1:
        raise ValueError('延續插值越界')
    old=prev.adjust(P22,z,ctx,net,cash,base)
    q,a,kind,info,fee=old
    if (not ctx.follow or a!=ctx.follow or not ctx.remaining or not ctx.entry
            or not alpha or not style['follow'] or not compatible(kind,info)
            or not strict(z,a) or not strict(q,a)):
        return old
    result=project(z,q,a,fee,alpha*style['follow'])
    if result is None:
        return old
    scores,charge=result
    cash.credit=charge.left
    return scores,a,'follow_'+kind,replace(info,raw=EMPTY,phi=EMPTY),charge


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
    if draws is not None and (c.split not in ('smoke','regression') or name not in PROBES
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
                      ctx.margin,ctx.risk,ctx.clear,ctx.back,ctx.hint,ctx.band,ctx.entry,ctx.remaining,ctx.follow))
        values.append((lp,v))
        actions.append(r.action)
    e=m.play(c,actions=actions)
    rows=tuple(replace(r,logp=lp,value=v) for r,(lp,v) in zip(e.rows,values,strict=True))
    return replace(e,rows=rows),notes
