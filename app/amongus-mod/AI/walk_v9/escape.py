"""FR-32　僅在三步往返後，依可見出口和父代當下首選評估下一步。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v4.motion import DIR
from walk_v5 import escape as old
from walk_v7.escape import Meter,pick
from walk_v8 import escape as last

LIMITS={**last.LIMITS,'span':50,'early':3}
CANDIDATES=('v9_control','v9_child')
METERED=('v7_child','v8_child',*CANDIDATES)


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
    early: int


class History(last.History):
    # 舊記憶仍按兩圈啟用。額外記下有其他出口時第四步可能重踩的方向。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        back=0
        if info.span==LIMITS['early'] and info.raw is None:
            mask=obs[0]
            p=obs[2:4]
            for a in range(1,9):
                if (mask&(1<<a) and old.destination(p,a)==self.tail[-1][0]
                        and mask&~(1|1<<a|obs[7])):
                    back=a
                    break
        return Evidence(info.raw,info.phi,info.cap,info.reset,info.span,back)


# 僅當原本還要折返才提案。三步內這條出邊已走過，目的格也已造訪兩次。
def effective(name,info,choice):
    if name in CANDIDATES and info.early and choice==info.early:
        facts=torch.zeros(9,old.WIDTH)
        facts[choice]=1.
        return replace(info,raw=facts,phi=facts)
    return last.local(info) if name in (*CANDIDATES,'v8_child') else info


# 各版本使用同一個父代首選，各自按實際分布扣款。
def adjust(name,z,info,net,cash):
    if name=='v5_child':
        return last.adjust(name,z,info,net,cash)
    if name not in METERED:
        raise ValueError('未登記走法')
    facts=effective(name,info,int(z.argmax()) if info.early else 0)
    return cash.apply('v7_child',z,facts,net.weight)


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
        a=int(pick(base,scores,adapter and name!='v5_child'))
    elif adapter:
        raise ValueError('校正版本不得進入父代收集')
    else:
        a=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
    if not obs[0]&(1<<a):
        raise ValueError('超出合法遮罩')
    early=name in CANDIDATES and info.early!=0 and int(base.argmax())==info.early
    return a,float(scores.log_softmax(-1)[a]),float(v),h,early


# 每個版本都從起點用自己的歷史行走，耗時涵蓋校正、扣款及動作消費。
def rollout(c,net,rng=None,latency=None,*,name='parent',stats=None,draws=None):
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v8_child','v9_child')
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
        a,lp,v,h,early=choose(net,obs,h,info,cash,name,rng,uniform)
        row,_=world.advance(a)
        history.advance(obs,row.action)
        if latency is not None and (early or info.raw is not None):
            latency.append((perf_counter_ns()-start)/1e6)
        if stats is not None:
            stats['longest']=max(stats['longest'],history.span)
            stats['long_frames']+=int(history.span>=LIMITS['long'])
        actions.append(row.action)
        estimates.append((lp,v))
    result=m.play(c,actions=actions)
    return replace(result,rows=tuple(replace(r,logp=p,value=v)
                                    for r,(p,v) in zip(result.rows,estimates,strict=True)))
