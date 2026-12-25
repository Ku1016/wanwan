"""FR-32　依連續退回的出口和已經走完的一輪三格路徑進行事前校正。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v4.motion import DIR
from walk_v5 import escape as old
from walk_v7.escape import Meter
from walk_v11.escape import pick,payment
from walk_v11 import escape as last

LIMITS={**last.LIMITS,'span':65,'pause_cap':1.6}
CANDIDATES=('v12_control','v12_child')
METERED=('v10_child','v11_child',*CANDIDATES)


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


class Adapter(old.Adapter):
    # 方向層仍只訓練三個權重。前兩格存十四期偏好，後兩格存十五期偏好。
    def __init__(self,parent):
        super().__init__(parent)
        self.register_buffer('offset',torch.zeros(4))


@dataclass(frozen=True)
class Evidence(last.Evidence):
    retired: int=0
    trio: int=0
    branch: torch.Tensor | None=None


class History(last.History):
    # 每段獨立追蹤已試的出邊和實際從該支路退回的方向。
    def __init__(self):
        super().__init__()
        self.returned=set()
        self.used=set()

    # 清除只屬於本期的支路觀察。歷史版本仍由原本的控制段規則處理。
    def clear_branch(self):
        self.returned.clear()
        self.used.clear()

    # 判斷本格哪些合法方向曾退回，以及是否有一輪三格四步和未走過的出口。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        steps=self.trail.steps
        if not steps:
            self.clear_branch()
        if info.reset or info.dead or not self.returned and len(steps)<4:
            return Evidence(**vars(info))
        p=obs[2:4]
        exits={a:old.destination(p,a) for a in range(1,9) if obs[0]&(1<<a) and not obs[7]&(1<<a)}
        retired=sum(1<<a for a,q in exits.items() if (p,q) in self.returned)
        if not any(not retired&(1<<a) for a in exits):
            retired=0
        trio=0
        if not retired and len(steps)>=4 and steps[-4][0]==p:
            cells={src for src,_,_ in steps[-4:]}
            if len(cells)==3 and any(q not in cells and not obs[6]&(1<<a) and
                                     (p,q) not in self.used for a,q in exits.items()):
                trio=sum(1<<a for a,q in exits.items() if q in cells)
        mask=retired or trio
        facts=None
        if mask:
            facts=torch.zeros(9,old.WIDTH)
            for a,q in exits.items():
                if mask&(1<<a):
                    # 只標直接來回、實採過的出邊及多訪。沿路退回不冒充兩步來回。
                    facts[a,0]=info.turn==a
                    facts[a,1]=(p,q) in self.used
                    facts[a,2]=self.visits[q]>1
        return Evidence(**vars(info),retired=retired,trio=trio,branch=facts)

    # 已從 A 來過，且 B 其餘出口全有死巷或退回證據，消費 B→A 後才能標記 A→B。
    def advance(self,obs,action):
        if not action or self.trail.skip:
            self.clear_branch()
        else:
            p=obs[2:4]
            q=old.destination(p,action)
            other=obs[0]&~(1|1<<action)
            if other and (q,p) in self.used and all(
                    obs[7]&(1<<a) or (p,old.destination(p,a)) in self.returned
                    for a in range(1,9) if other&(1<<a)):
                self.returned.add((q,p))
            self.used.add((p,q))
        super().advance(obs,action)


# 只在仍有其他出口時介入。原本就要離開或停步，分數保持不變。
def mode(name,info,choice):
    if name in CANDIDATES:
        if info.branch is not None:
            if not (info.retired|info.trio)&(1<<choice):
                return 'leave'
            return 'retreat' if info.retired else 'trio'
        name='v11_child'
    if name not in ('v10_child','v11_child'):
        raise ValueError('未登記走法')
    return last.mode(name,info,choice)


# 十三、十四期沿用原規則。十五期使用獨立的兩格停步偏好，不能參與方向提案。
def effective(name,info,choice):
    if name not in CANDIDATES:
        if name not in METERED:
            raise ValueError('未登記走法')
        return last.effective(name,info,choice)
    kind=mode(name,info,choice)
    if kind in ('leave','retreat','trio'):
        facts=None if kind=='leave' else info.branch
        return replace(info,raw=facts,phi=facts,pulse=-1)
    facts=last.effective('v11_child',info,choice)
    return replace(facts,pulse=facts.pulse+2) if facts.pulse>=0 else facts


# 對同一幀的方向或短停提案擇一收費，對照與候選各自使用自己的帳。
def adjust(name,z,info,net,cash):
    return payment(cash,z,effective(name,info,int(z.argmax())),net.weight,net.offset)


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
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v11_child','v12_child')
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
