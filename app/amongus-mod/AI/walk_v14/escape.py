"""FR-32　只對已實採的短循環開放累積餘額，沿用原本的方向、停步與單幀限制。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v5 import escape as old
from walk_v7.escape import cost,project
from walk_v13 import escape as prev
from walk_v13.escape import LIMITS,features,pick,Adapter,Meter,switch_floor

LEGACY=('v11_child','v12_child','v13_child')
CANDIDATES=('v14_control','v14_child')
METERED=(*LEGACY,*CANDIDATES)
TIMED=('v13_child',*CANDIDATES)


@dataclass(frozen=True)
class Evidence(prev.Evidence):
    short: int=0
    short_phi: torch.Tensor | None=None
    pooled: bool=False


class History(prev.History):
    # 先讓既有足跡檢查出口及控制段，再核對最近四條已消費的邊與圈外出口。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        steps=self.trail.steps
        if not info.reset and not info.dead and len(steps)>=4:
            (a,b,_),(u,c,_),(v,d,_),(w,end,_)=steps[-4:]
            if (a==end==obs[2:4] and b==u==d==w and c==v and len({a,b,c})==3):
                exits={i:old.destination(a,i) for i in range(1,9) if obs[0]&~obs[7]&(1<<i)}
                if any(q not in (a,b,c) and (a,q) not in self.returned for q in exits.values()):
                    for i,q in exits.items():
                        if q==b:
                            phi=torch.zeros(9,old.WIDTH)
                            phi[i,0]=q==steps[-1][0]
                            phi[i,1]=(a,q) in self.used
                            phi[i,2]=self.visits[q]>1
                            return Evidence(**vars(info),short=i,short_phi=phi)
        return Evidence(**vars(info))


# 優先保留死巷與有新出口且命中的支路。已打算離開時須另有循環證據才能介入。
def mode(name,info,choice):
    if name in LEGACY:
        return prev.mode(name,info,choice)
    if name not in CANDIDATES:
        raise ValueError('未登記走法')
    kind=prev.mode('v13_child',info,choice)
    if kind in ('dead','guard','retreat','trio'):
        return kind
    if choice and info.cycle_phi is not None:
        return 'multi'
    if choice and choice==info.short:
        return 'short'
    return kind


# 每個決策只選一組方向特徵或停步偏好。歷期角色保留自己的原始帳法。
def effective(name,info,choice):
    if name in LEGACY:
        return prev.effective(name,info,choice)
    kind=mode(name,info,choice)
    if kind in ('multi','short'):
        phi=info.cycle_phi if kind=='multi' else info.short_phi
        return replace(info,raw=phi,phi=phi,pulse=-1,pooled=True)
    facts=prev.effective('v13_child',info,choice)
    if kind in ('retreat','trio') and choice==info.short:
        return replace(facts,pooled=True)
    return facts


@dataclass(frozen=True)
class Attempt(prev.Attempt):
    timed: float
    pooled: bool


# 十六期仍驗算原帳。從控制段起點另外重建計時與累計資格，檢查下界、有效上限及真實聯合分布。
def check_payment(name,z,scores,fee,info,ticks):
    if name not in TIMED or info.pulse>=0 or info.raw is None:
        raise ValueError('非計時方向提案')
    pooled=name in CANDIDATES and info.pooled
    timed=min(fee.cap,ticks*LIMITS['rate'])
    expected=Attempt if name in CANDIDATES else prev.Attempt
    if (type(fee) is not expected or fee.floor!=switch_floor(z)
            or fee.window!=(fee.cap if pooled else timed)
            or getattr(fee,'timed',timed)!=timed or getattr(fee,'pooled',False)!=pooled
            or info.pooled!=pooled):
        raise ValueError('時間、累計資格或有效額度不符')
    prev.check_payment(z,scores,fee)


# 在零帳重演上逐幀驗算計時。停步提案與已消費的方向提案歸零，延後不歸零。
def check_sequence(name,base,after,evidence,charges):
    ticks=0
    for z,q,info,fee in zip(base,after,evidence,charges,strict=True):
        ticks=1 if info.reset else ticks+1
        if info.raw is not None and info.pulse<0:
            check_payment(name,z,q,fee,info,ticks)
            if not fee.deferred:
                ticks=0
        elif isinstance(fee,prev.Attempt) or info.pooled:
            raise ValueError('停步與靜默不可介入方向')
        elif info.pulse>=0:
            ticks=0


# 每幀只領一次。沒有符合資格的方向提案時，沿用十六期計時、停步與扣款。
@torch.no_grad()
def payment(name,cash,z,info,weight,offset):
    if name in LEGACY:
        return prev.payment(name,cash,z,info,weight,offset)
    if name not in CANDIDATES:
        raise ValueError('未登記扣款角色')
    if info.raw is None or info.pulse>=0:
        return prev.payment('v13_child',cash,z,info,weight,offset)
    if info.reset:
        cash.reset()
    cash.ticks+=1
    cash.credit+=LIMITS['rate']
    cap=min(cash.credit,LIMITS['peak'])
    timed=min(cap,cash.ticks*LIMITS['rate'])
    window=cap if info.pooled else timed
    floor=switch_floor(z)
    defer=floor is None or floor>window
    if defer:
        scores,spent=z,0.
    else:
        scores,spent=project(z,info.raw,weight,window,False)
        cash.credit-=spent
        cash.ticks=0
    fee=Attempt(cap,spent,cash.credit,window,floor,defer,timed,info.pooled)
    prev.check_payment(z,scores,fee)
    return scores,fee


# 使用同一觀察的父代首選及本版權重，回傳正式分布和帳目。
def adjust(name,z,info,net,cash):
    return payment(name,cash,z,effective(name,info,int(z.argmax())),net.weight,net.offset)


# 由起點重演實採，前綴始終在消費當幀動作前取得。
def prefixes(c,episode):
    world=m.World(c)
    history=History()
    result=[]
    for r in episode.rows:
        obs=world.observe_local()
        if obs!=r.obs:
            raise ValueError('重演觀察不符')
        result.append(history.before(obs,world.event))
        actual,_=world.advance(0 if obs[-1]==3 else r.action)
        if (actual.control,actual.action,actual.reason)!=(r.control,r.action,r.reason):
            raise ValueError('重演實採或終局不符')
        history.advance(obs,actual.action)
    if not world.reason:
        raise ValueError('路徑未完成')
    return result


# 正式走法取首選。固定回歸可另以同一組逐幀亂數診斷自發停步。
@torch.no_grad()
def choose(net,obs,h,info,cash,name,rng=None,uniform=None,probe=None):
    if obs[-1]:
        cash.reset()
        return 0,0.,0.,None,False
    if net is None:
        return obs[1],0.,0.,None,False
    adapter=isinstance(net,old.Adapter)
    base,v,h=(net.base if adapter else net)(features(obs),h)
    scores=adjust(name,base,info,net,cash)[0] if adapter else base
    if not all(torch.isfinite(t).all() for t in (scores,h,v)):
        raise ValueError('策略輸出非有限')
    if uniform is not None:
        if rng is not None or not adapter or not 0<=uniform<1:
            raise ValueError('抽樣條件不符')
        cdf=scores.double().softmax(-1).cumsum(0)
        a=int((cdf<=uniform*cdf[-1]).sum())
        if probe is not None and mode(name,info,int(base.argmax()))=='pause':
            probe['opportunities']+=1
            probe['before']+=float(base.double().softmax(-1)[0])
            probe['after']+=float(cdf[0])
    elif rng is None:
        a=int(pick(base,scores,adapter))
    elif adapter:
        raise ValueError('校正版本不得進入父代收集')
    else:
        a=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
    if not obs[0]&(1<<a):
        raise ValueError('超出合法遮罩')
    active=adapter and (info.raw is not None or mode(name,info,int(base.argmax()))!='regular')
    return a,float(scores.log_softmax(-1)[a]),float(v),h,active


# 每個版本都從起點用自己的歷史行走，耗時涵蓋校正、扣款及動作消費。
def rollout(c,net,rng=None,latency=None,*,name='parent',stats=None,draws=None,probe=None):
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v13_child','v14_child')
                              or len(draws)!=m.CONTRACT['steps'] or rng is not None):
        raise ValueError('限回歸抽樣檢查')
    world=m.World(c)
    history=History()
    cash=Meter()
    h=None
    actions=[]
    estimates=[]
    while not world.reason:
        obs=world.observe_local()
        start=perf_counter_ns()
        info=history.before(obs,world.event)
        uniform=None if draws is None else draws[world.tick]
        a,lp,v,h,active=choose(net,obs,h,info,cash,name,rng,uniform,probe)
        row,_=world.advance(a)
        history.advance(obs,row.action)
        if latency is not None and active:
            latency.append((perf_counter_ns()-start)/1e6)
        if stats is not None:
            stats['longest']=max(stats['longest'],history.span)
            stats['long_frames']+=int(history.span>=LIMITS['long'])
        actions.append(row.action)
        estimates.append((lp,v))
    result=m.play(c,actions=actions)
    return replace(result,rows=tuple(replace(r,logp=p,value=v)
                                    for r,(p,v) in zip(result.rows,estimates,strict=True)))
