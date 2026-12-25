"""FR-32　用已走過的有向邊提早脫困，讓新路口的停步和移動共用聯合分布。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v4.motion import DIR
from walk_v5 import escape as old
from walk_v7.escape import Meter,Charge,cost,pick as original_pick
from walk_v10 import escape as last

LIMITS={**last.LIMITS,'span':60,'pause_cap':1.6}
CANDIDATES=('v11_control','v11_child')
METERED=('v8_child','v10_child',*CANDIDATES)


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
    # 方向層仍只訓練三個權重。兩個情境的停步偏好隨檢查點一併保存。
    def __init__(self,parent):
        super().__init__(parent)
        self.register_buffer('offset',torch.zeros(2))


@dataclass(frozen=True)
class Evidence(last.Evidence):
    turn: int
    repeated: bool
    context: int
    pulse: int=-1


class History(last.History):
    # 同一格的兩個實採出入口都須可追溯。每次決策只使用當前觀察與已消費的步。
    def before(self,obs,changed):
        p=obs[2:4]
        if self.tail and self.tail[-1][1]!=p:
            changed=True
        info=super().before(obs,changed)
        turn=0
        repeated=False
        context=-1
        moves=obs[0]&~1
        steps=self.trail.steps
        if not info.reset and not info.dead and info.cycle_phi is None:
            if (info.span>=2 and len(steps)>=2 and steps[-2][0]==p and steps[-2][2]==obs[0]
                    and steps[-2][1]==steps[-1][0]):
                q=steps[-1][0]
                for a in range(1,9):
                    bit=1<<a
                    if moves&bit and old.destination(p,a)==q and moves&~(bit|obs[7]):
                        turn=a
                        repeated=self.visits[q]>1
                        break
            # 只在首次走到、尚有新出口的岔路或轉角考慮短停。連停和脫困不共用。
            if (steps and info.span==1 and not obs[5] and obs[4] and info.raw is None
                    and self.visits[p]==1 and moves&~(obs[6]|obs[7]) and moves.bit_count()>=2):
                if moves.bit_count()>=3:
                    context=1
                elif not moves&(1<<obs[4]):
                    context=0
        return Evidence(**vars(info),turn=turn,repeated=repeated,context=context)


# 已知死路與多格循環保留十三期優先權，其餘才可用剛走完的折返或新路口。
def mode(name,info,choice):
    if name in CANDIDATES:
        if info.turn:
            return 'bounce' if choice==info.turn else 'keep'
        if choice and info.context>=0:
            return 'pause'
        name='v10_child'
    if name not in ('v8_child','v10_child'):
        raise ValueError('未登記走法')
    return last.mode(name,info,choice)


# 轉出時維持原分布。若還想往返，只標示剛實際走過的方向，第二次造訪才設多訪。
def effective(name,info,choice):
    kind=mode(name,info,choice)
    if kind=='keep':
        return replace(info,raw=None,phi=None)
    if kind in ('bounce','pause'):
        facts=torch.zeros(9,old.WIDTH)
        if kind=='bounce':
            facts[choice,0:2]=1.
            facts[choice,2]=info.repeated
        return replace(info,raw=facts,phi=facts,pulse=info.context if kind=='pause' else -1)
    return last.effective('v8_child' if name=='v8_child' else 'v10_child',info,choice)


# 原方向校正保持父代的停步分數。只有新版停步分數確實升高且成為聯合首選才可新增停步。
def pick(base,scores,hierarchical):
    selected=original_pick(base,scores,hierarchical)
    if not hierarchical:
        return selected
    pause=(scores[...,0]>base[...,0])&(scores.argmax(-1)==0)
    return torch.where(pause,0,selected)


# 將停步分數的偏移限制在當幀額度，方向分數保持不變。每次只扣實際消費的聯合分布差。
@torch.no_grad()
def payment(cash,z,info,weight,offset):
    if info.pulse<0:
        return cash.apply('v7_child',z,info,weight)
    if info.reset:
        cash.reset()
    cash.credit+=LIMITS['rate']
    cap=min(cash.credit,LIMITS['peak'])
    delta=offset[info.pulse]
    if not torch.isfinite(delta) or float(delta.abs())>LIMITS['pause_cap']+1e-6:
        raise ValueError('停步偏移超限')
    best,spent=z,0.
    low,high=0.,1.
    for i in range(1+LIMITS['rounds']):
        scale=1. if not i else (low+high)/2
        alternative=z.clone()
        alternative[0]+=scale*delta
        value=cost(z,alternative)
        if value<=cap:
            low,best,spent=scale,alternative,value
            if not i:
                break
        else:
            high=scale
    cash.credit-=spent
    return best,Charge(cap,spent,cash.credit)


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
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v10_child','v11_child')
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
