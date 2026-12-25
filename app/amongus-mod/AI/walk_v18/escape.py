"""FR-32　同一個聯合分布供正式首選與抽樣。所有校正只依當幀可見的事實。"""
from dataclasses import dataclass, replace
import math
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v7.escape import Charge, cost
from walk_v17 import escape as prior
from walk_v17.escape import Adapter, Meter

LIMITS = dict(prior.LIMITS, span=75, reserve=.32, increments=16, support=4, pace_share=.05)
BASE, CHILD = 'v17_child', 'v18_child'
METERED = ('v17_control', BASE, CHILD)
EMPTY = torch.zeros(9, 3)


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


class History(prior.History):
    restart=True

    # 控制交還後第一幀的實走和事後核帳都要從零開始。策略停步不額外重設帳本。
    def advance(self,obs,action):
        super().advance(obs,action)
        self.restart=bool(obs[-1])


@dataclass(frozen=True)
class Context:
    info: object
    fresh: int
    opening: bool


# 只在抵達當下辨認由窄路進入開闊處。新出口依合法遮罩，無需額外射線。
def state(history,world,obs):
    info=prior.observe(history,world,obs)
    if history.restart:
        info=replace(info,reset=True)
    fresh=obs[0]&~(1|obs[6]|obs[7])
    path=history.trail.steps
    opening=(not info.reset and info.context==1 and not obs[5] and not obs[8]
             and fresh.bit_count()>=3 and len(path)>=3 and (path[-1][2]>>1).bit_count()==2)
    return Context(info,fresh,opening)


# 兩類計數都來自開發集。有四筆正例且正例佔優時才回傳平滑的對數勝算。
def preference(good,bad):
    if not all(type(v) is int and v>=0 for v in (good,bad)):
        raise ValueError('校正證據數量無效')
    if good<LIMITS['support'] or good<=bad:
        return 0.
    return min(LIMITS['pause_cap'],math.log((good+1)/(bad+1)))


# 拒絕額外欄位、非有限數及越界偏好。
def validate(style):
    if (not isinstance(style,dict) or set(style)!={'pause','pace'} or
            any(type(t) not in (float,int) or not 0<=t<=LIMITS['pause_cap'] for t in style.values())):
        raise ValueError('情境偏好超限或不完整')


# 只改一項機率。延續時在移動條件分布內正規化，停步時不動任何方向。
def shift(scores,index,delta):
    out=scores.clone()
    out[index]+=delta
    if index:
        moves=scores[1:]
        norm=out[1:].logsumexp(0)-moves.logsumexp(0)
        out[1:]=torch.where(moves>-1e8,out[1:]-norm,moves)
    return out


# 保留脫困餘額。沿原提案到目標做二分，扣款只取最後實際採用的完整聯合分布。
def project(z,scores,index,delta,allowance):
    before=cost(z,scores)
    best=(scores,before)
    lo,hi=0.,delta
    # 延續只移動單一方向的相對分數，先以條件機率求可用幅度，最後仍核帳完整分布。
    if index:
        p=z.double().softmax(-1)
        mass=float(p[1:].sum())
        share=float(p[index])/mass
        for i in range(1+LIMITS['rounds']):
            step=hi if not i else (lo+hi)/2
            change=math.log1p(share*math.expm1(step))-share*step
            if before+mass*change<=allowance:
                lo=step
                if not i:
                    break
            else:
                hi=step
        if not lo:
            return best
        hi=lo
        lo=0.
    for i in range(1+LIMITS['rounds']):
        value=hi if not i else (lo+hi)/2
        trial=shift(scores,index,value)
        spent=cost(z,trial)
        if spent<=allowance:
            best=trial,spent
            if not i:
                break
            lo=value
        else:
            hi=value
    return best


# 在原本可短停的路口只給一次情境競爭。移動首選明確時延續，其他沿用前期。
def proposal(ctx,z,scores,choice,kind,style):
    if ctx.info.reset or not choice or not ctx.fresh&(1<<choice) or kind not in ('regular','pause'):
        return None
    if kind=='pause' and ctx.opening:
        if not style['pause']:
            return None
        values=[i for i in range(1,9) if ctx.fresh&(1<<i)]
        neutral=float(z[values].logsumexp(0))-math.log(len(values))
        delta=neutral+style['pause']-math.log(2)-float(scores[0])
        return (0,delta) if delta>0 else None
    if (style['pace'] and float(z[choice])-float(z[0])>LIMITS['pause_cap']+1e-6
            and int((z[1:]>-1e8).sum())>1 and float(scores[choice])>float(scores[0])):
        return choice,style['pace']
    return None


# 每幀只領一次。舊版計時沿用，若有新提案，以最後聯合分布替換暫算的舊費用。
@torch.no_grad()
def adjust(name,z,ctx,net,cash,style,alpha=1.):
    validate(style)
    if name not in METERED or not 0<=alpha<=1 or not torch.isfinite(z).all():
        raise ValueError('版本或插值無效')
    role=BASE if name==CHILD else name
    info=prior.bind(ctx.info,z)
    choice=int(z.argmax())
    kind=prior.mode(role,info,choice)
    facts=prior.effective(role,info,choice)
    scores,fee=prior.payment(role,cash,z,facts,net.weight,net.offset)
    action=prior.selected(z,scores,choice)
    if (name!=CHILD or not alpha or action!=choice or not action
            or facts.raw is not None and facts.pulse<0):
        return scores,action,kind,facts,fee
    item=proposal(ctx,z,scores,choice,kind,style)
    if item is None or fee.left<=LIMITS['reserve']:
        return scores,action,kind,facts,fee
    index,delta=item
    balance=fee.left+fee.spent
    cap=min(LIMITS['peak'],balance)
    allowance=min(cap,balance-LIMITS['reserve'])
    # 延續可以連續發生，每步只動用可支配餘額的百分之五，避免下一格短停的額度陡降。
    if index:
        allowance=min(allowance,fee.spent+min(LIMITS['rate'],(fee.left-LIMITS['reserve'])*LIMITS['pace_share']))
    out,spent=project(z,scores,index,alpha*delta,allowance)
    if out is scores:
        return scores,action,kind,facts,fee
    if index==0:
        action=0 if float(out[0])>float(out[1:].max()) else choice
    elif int(out[1:].argmax())+1!=choice:
        raise ValueError('延續不應改變移動首選')
    cash.credit=balance-spent
    return out,action,'pace' if index else 'rest',replace(facts,raw=EMPTY,phi=EMPTY),Charge(cap,spent,cash.credit)


# 依本幀的完整合法分布反查累積機率，保留非首選和停步。
def draw(scores,u):
    if not 0<=u<1 or not torch.isfinite(scores).all():
        raise ValueError('抽樣條件不符')
    cdf=scores.double().softmax(-1).cumsum(0)
    return int((cdf<=u*cdf[-1]).sum())


# 由已實採路徑重建事前資料。控制、觀察或終局不同立即停止。
def contexts(c,e):
    world=m.World(c)
    history=History()
    for row in e.rows:
        obs=world.observe_local()
        if obs!=row.obs:
            raise ValueError('重演觀察不符')
        yield state(history,world,obs)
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
    if draws is not None and (c.split not in ('smoke','regression') or name not in (BASE,CHILD)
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
        ctx=state(history,world,obs)
        u=None if draws is None else draws[world.tick]
        a,lp,v,h,note=choose(net,obs,h,ctx,cash,name,style,u)
        r,_=world.advance(a)
        history.advance(obs,r.action)
        if times is not None and note and (note[0]!='regular' or note[3]):
            times.append((perf_counter_ns()-start)/1e6)
        notes.append((note,getattr(ctx.info,'view',None),ctx.opening,ctx.fresh,history.span))
        values.append((lp,v))
        actions.append(r.action)
    e=m.play(c,actions=actions)
    rows=tuple(replace(r,logp=lp,value=v) for r,(lp,v) in zip(e.rows,values,strict=True))
    return replace(e,rows=rows),notes
