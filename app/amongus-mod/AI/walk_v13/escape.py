"""FR-32　以合法新出口限制支路提案，從父代事前估算改選成本，讓可用的校正逐步生效。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns
import math

import torch
from walk_v4 import motion as m
from walk_v4.motion import DIR
from walk_v5 import escape as old
from walk_v7.escape import Meter as Balance,Charge,cost,project
from walk_v11.escape import pick,payment as previous_payment
from walk_v12 import escape as last
from walk_v12.escape import Adapter

LIMITS={**last.LIMITS,'span':70}
CANDIDATES=('v13_control','v13_child')
METERED=('v11_child','v12_child',*CANDIDATES)


# 保留原本十二欄及正規化，只放寬本期兩軸的輸入界線。
def features(obs):
    mask,_,x,y,prev,blocked,visited,dead,visible,ctl=obs
    if (any(type(i) is not int for i in obs) or not mask&1 or max(abs(x),abs(y))>LIMITS['span'] or
            not all(0<=v<512 for v in (mask,visited,dead,visible)) or not 0<=prev<9 or
            not 0<=blocked<=20 or not 0<=ctl<=4 or (ctl and mask!=1)):
        raise ValueError('局部觀察不合法')
    scale=max(abs(x),abs(y),1)
    return torch.tensor([[dx,dy,(x*dx+y*dy)/(2*scale),x/scale,y/scale,i==prev,
                          i==0,blocked/20,(visited>>i)&1,(dead>>i)&1,(visible>>i)&1,(mask>>i)&1]
                         for i,(dx,dy) in enumerate(DIR)],dtype=torch.float32)


@dataclass(frozen=True)
class Evidence(last.Evidence):
    fresh: int=0


class History(last.History):
    # 保留十五期的完整支路證據供基準重演。另記錄此刻確實可見且沒走過的其他出口。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        fresh=0
        if info.branch is not None:
            p=obs[2:4]
            other=obs[0]&~(1|obs[6]|obs[7]|info.retired|info.trio)
            for a in range(1,9):
                if other&(1<<a) and (p,old.destination(p,a)) not in self.used:
                    fresh|=1<<a
        return Evidence(**vars(info),fresh=fresh)


# 只有新角色在其他出口都走過時暫不用退回證據，仍保留十四期直接死巷、往返和週期處置。
def decision(name,info):
    if name not in METERED:
        raise ValueError('未登記走法')
    if name not in CANDIDATES:
        return name,info
    if info.branch is not None and not info.fresh:
        info=replace(info,branch=None,retired=0,trio=0)
    return 'v12_child',info


# 取得實際走法的介入種類，與分數計算共用分支判斷。
def mode(name,info,choice):
    return last.mode(*decision(name,info),choice)


# 產生各版自己的事前事實，十四期使用原分布偏好，其餘使用探索後的偏好。
def effective(name,info,choice):
    return last.effective(*decision(name,info),choice)


class Meter(Balance):
    # 連續段同時重設實際餘額和幀數。幀數只限制嘗試時點，不能增加餘額。
    def reset(self):
        super().reset()
        self.ticks=0


@dataclass(frozen=True)
class Attempt(Charge):
    window: float
    floor: float | None
    deferred: bool


# 改選至少要讓兩個方向平手。最省的情形是兩者平分原有機率，其他項目都不變。
def switch_floor(z):
    if int(z.argmax())==0:
        return None
    legal=z[1:]>-1e8
    if int(legal.sum())<2:
        return None
    a,b=z.double().softmax(-1)[1:][legal].topk(2).values.tolist()
    mid=(a+b)/2
    return max(0.,a*math.log(a/mid)+(b*math.log(b/mid) if b else 0.))


# 延後必須原樣保留。已嘗試時按最後的聯合分布驗算，不能拿下界作實扣。
def check_payment(z,scores,fee):
    if not isinstance(fee,Attempt):
        return
    skip=fee.floor is None or fee.floor>fee.window
    if (skip!=fee.deferred or not 0<=fee.spent<=fee.window<=fee.cap<=LIMITS['peak']
            or not math.isfinite(fee.left) or fee.left<0
            or skip and (fee.spent!=0 or not torch.equal(z,scores))
            or abs(cost(z,scores)-fee.spent)>1e-8):
        raise ValueError('方向提案的可用額度、分布或實扣不符')


# 舊版本、停步均保持原帳。方向是否延後只由父代分數和累計幀數決定，不看提案首選。
@torch.no_grad()
def payment(name,cash,z,info,weight,offset):
    if name not in METERED:
        raise ValueError('未登記扣款角色')
    if name not in CANDIDATES:
        return previous_payment(cash,z,info,weight,offset)
    if info.reset:
        cash.reset()
    if info.pulse>=0:
        cash.ticks=0
        return previous_payment(cash,z,info,weight,offset)
    cash.ticks+=1
    cash.credit+=LIMITS['rate']
    if info.raw is None:
        return z,Charge(0.,0.,cash.credit)
    cap=min(cash.credit,LIMITS['peak'])
    window=min(cap,cash.ticks*LIMITS['rate'])
    floor=switch_floor(z)
    defer=floor is None or floor>window
    if defer:
        scores,spent=z,0.
    else:
        scores,spent=project(z,info.raw,weight,window,False)
        cash.credit-=spent
        cash.ticks=0
    fee=Attempt(cap,spent,cash.credit,window,floor,defer)
    check_payment(z,scores,fee)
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
def choose(net,obs,h,info,cash,name,rng=None,uniform=None):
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
def rollout(c,net,rng=None,latency=None,*,name='parent',stats=None,draws=None):
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v12_child','v13_child')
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
        a,lp,v,h,active=choose(net,obs,h,info,cash,name,rng,uniform)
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
