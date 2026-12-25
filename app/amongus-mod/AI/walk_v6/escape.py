"""FR-32　局部歷史與逐段累計 KL 限制。八期比較版只用未縮放特徵。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns
import math
import torch
from walk_v4 import motion as m
from walk_v4.motion import DIR
from walk_v5 import escape as old

LIMITS=dict(rate=.049,peak=.32,total=1.6,span=38)


# 保留原本十二欄及正規化，只放寬本期兩軸的輸入界線。
def features(obs):
    mask,_,x,y,prev,blocked,visited,dead,visible,ctl=obs
    if (any(type(i) is not int for i in obs) or not mask&1 or max(abs(x),abs(y))>38 or
            not all(0<=v<512 for v in (mask,visited,dead,visible)) or not 0<=prev<9 or
            not 0<=blocked<=20 or not 0<=ctl<=4 or (ctl and mask!=1)):
        raise ValueError('局部觀察不合法')
    scale=max(abs(x),abs(y),1)
    return torch.tensor([[dx,dy,(x*dx+y*dy)/(2*scale),x/scale,y/scale,i==prev,
                          i==0,blocked/20,(visited>>i)&1,(dead>>i)&1,(visible>>i)&1,(mask>>i)&1]
                         for i,(dx,dy) in enumerate(DIR)],dtype=torch.float32)


class Pilot(old.Adapter):
    """九期同形校正層，分開決定是否停步和移動方向。"""


@dataclass(frozen=True)
class Evidence:
    raw: torch.Tensor | None
    phi: torch.Tensor | None
    cap: float
    reset: bool


class History(old.History):
    # 每條新路線有獨立的控制段，不能累積上次目標的額度。
    def __init__(self):
        super().__init__()
        self.credit=0.

    # 在實採前分配額度。移動分數改變全距至多為根號 8b，KL 至多為 b。
    def before(self,obs,changed):
        raw=super().before(obs,changed)
        reset=bool(obs[-1] or changed)
        if reset:
            self.credit=0.
        if not obs[-1]:
            self.credit+=LIMITS['rate']
        if raw is None:
            return Evidence(None,None,0.,reset)
        cap=min(self.credit,LIMITS['peak'])
        self.credit-=cap
        phi=raw*min(1.,math.sqrt(8*cap)/LIMITS['total'])
        return Evidence(raw,phi,cap,reset)


# 回傳正式首選。九期若父代要走才選方向，八期保留含停留的聯合首選。
def pick(base,scores,hierarchical):
    if not hierarchical:
        return scores.argmax(-1)
    return torch.where(base.argmax(-1)==0,0,1+scores[...,1:].argmax(-1))


# 還原每步決策前的可見資訊與額度，並從起點核對控制和終局。
def prefixes(c,episode):
    w=m.World(c)
    history=History()
    states=[]
    for r in episode.rows:
        obs=w.observe_local()
        if obs!=r.obs:
            raise ValueError('重演觀察不一致')
        states.append(history.before(obs,w.event))
        actual,_=w.advance(0 if obs[-1]==3 else r.action)
        if (actual.control,actual.action,actual.reason)!=(r.control,r.action,r.reason):
            raise ValueError('實採或控制有誤')
        history.advance(obs,r.action)
    if not w.reason:
        raise ValueError('軌跡不完整')
    return states


# 統一父代和兩期校正版的決策。只在收集 PPO 開發軌跡時隨機取樣。
@torch.no_grad()
def choose(net,obs,h,info,rng=None):
    if obs[-1]:
        return 0,0.,0.,None
    if net is None:
        return obs[1],0.,0.,None
    adapter=isinstance(net,old.Adapter)
    ninth=isinstance(net,Pilot)
    base,v,h=(net.base if adapter else net)(features(obs),h)
    scores=old.correct(base,info.phi if ninth else info.raw,net.weight) if adapter else base
    if not all(t.isfinite().all() for t in (scores,h,v)):
        raise ValueError('策略輸出非有限')
    if rng is None:
        a=int(pick(base,scores,ninth))
    elif adapter:
        raise ValueError('校正版本只執行正式首選')
    else:
        a=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
    if not obs[0]&(1<<a):
        raise ValueError('首選超出合法遮罩')
    return a,float(scores.log_softmax(-1)[a]),float(v),h


# 各版獨自走完後，以原世界規則重演實採，另存策略機率及脫困耗時。
def rollout(c,net,rng=None,latency=None):
    w=m.World(c)
    history=History()
    h=None
    actions=[]
    estimates=[]
    while not w.reason:
        obs=w.observe_local()
        start=perf_counter_ns()
        info=history.before(obs,w.event)
        a,lp,v,h=choose(net,obs,h,info,rng)
        row,_=w.advance(a)
        history.advance(obs,row.action)
        if latency is not None and info.raw is not None:
            latency.append((perf_counter_ns()-start)/1e6)
        actions.append(row.action)
        estimates.append((lp,v))
    result=m.play(c,actions=actions)
    return replace(result,rows=tuple(replace(r,logp=p,value=v)
                                    for r,(p,v) in zip(result.rows,estimates,strict=True)))
