"""FR-32　先保護已能避開死巷的首選，脫困僅依實採歷史和眼前出口。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v4.motion import DIR
from walk_v5 import escape as old
from walk_v7.escape import Meter,pick
from walk_v9 import escape as last
from .cycles import Trail,avoidable

LIMITS={**last.LIMITS,'span':55}
CANDIDATES=('v10_control','v10_child')
METERED=('v8_child','v9_child',*CANDIDATES)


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
    dead: int
    dead_phi: torch.Tensor | None
    cycle_phi: torch.Tensor | None


# 只看最近兩輪的鄰格、來路和已走過的出邊。路口確有離開這個週期的出口才提案。
def recent(trail,obs):
    n=trail.period
    if not n:
        return None
    recent=trail.steps[-2*n:]
    p=obs[2:4]
    cells={start for start,_,_ in recent}
    exits={a:old.destination(p,a) for a in range(1,9) if obs[0]&(1<<a)}
    if not any(q not in cells for q in exits.values()):
        return None
    outgoing={end for start,end,_ in recent if start==p}
    facts=torch.zeros(9,old.WIDTH)
    for a,q in exits.items():
        facts[a,0]=q==recent[-1][0]
        facts[a,1]=q in outgoing
        facts[a,2]=q in cells
    return facts


class History(last.History):
    # 同一局同時保留舊版提案證據和不受死巷標記影響的週期。
    def __init__(self):
        super().__init__()
        self.trail=Trail()

    # 先檢查出口變化。已知死路只描述該方向的事實，其他方向不加分或扣分。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        self.trail.before(obs,changed)
        dead=0 if info.reset else avoidable(obs)
        phi=None
        if dead:
            p=obs[2:4]
            phi=torch.zeros(9,old.WIDTH)
            for a in range(1,9):
                if dead&(1<<a):
                    q=old.destination(p,a)
                    phi[a,0]=bool(self.tail and q==self.tail[-1][0])
                    phi[a,1]=self.edges[p,q]>0
                    phi[a,2]=self.visits[q]>1
        return Evidence(**vars(info),dead=dead,dead_phi=phi,cycle_phi=None if dead else recent(self.trail,obs))

    # 消費後才更新，該步的實採不能改寫自己的事前證據。
    def advance(self,obs,action):
        self.trail.advance(obs,action)
        super().advance(obs,action)


# 指出本幀真正採用的決策規則。父代本來就會避開死路時不讓舊提案改選。
def mode(name,info,choice):
    if name in CANDIDATES:
        if info.dead:
            return 'dead' if info.dead&(1<<choice) else 'guard'
        if choice and info.cycle_phi is not None:
            return 'multi'
    if name!='v8_child' and info.early and choice==info.early:
        return 'early'
    return 'regular'


# 舊版仍用自己的證據。新版有局部事實才改用該項，沒有時沿用十二期。
def effective(name,info,choice):
    if name not in METERED:
        raise ValueError('未登記走法')
    kind=mode(name,info,choice)
    if kind in ('dead','guard','multi'):
        phi=info.dead_phi if kind=='dead' else info.cycle_phi if kind=='multi' else None
        return replace(info,raw=phi,phi=phi)
    return last.effective('v8_child' if name=='v8_child' else 'v9_child',info,choice)


# 各版本使用同一個父代首選，各自按實際分布扣款。
def adjust(name,z,info,net,cash):
    facts=effective(name,info,int(z.argmax()))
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
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v9_child','v10_child')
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
