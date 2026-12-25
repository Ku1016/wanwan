"""FR-32　同一套事前閉環證據，各條路徑只計自己真正用掉的漂移。"""
from dataclasses import dataclass,replace
import math
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v4.motion import DIR
from walk_v5 import escape as old
from walk_v6.escape import Evidence,History,prefixes,pick,LIMITS as PREPAID

LIMITS={**PREPAID,'span':44,'margin':.02,'rounds':9}
METERED=('refund','v7_control','v7_child')


# 保留原本十二欄及正規化，只放寬本期兩軸的輸入界線。
def features(obs):
    mask,_,x,y,prev,blocked,visited,dead,visible,ctl=obs
    if (any(type(i) is not int for i in obs) or not mask&1 or max(abs(x),abs(y))>44 or
            not all(0<=v<512 for v in (mask,visited,dead,visible)) or not 0<=prev<9 or
            not 0<=blocked<=20 or not 0<=ctl<=4 or (ctl and mask!=1)):
        raise ValueError('局部觀察不合法')
    scale=max(abs(x),abs(y),1)
    return torch.tensor([[dx,dy,(x*dx+y*dy)/(2*scale),x/scale,y/scale,i==prev,
                          i==0,blocked/20,(visited>>i)&1,(dead>>i)&1,(visible>>i)&1,(mask>>i)&1]
                         for i,(dx,dy) in enumerate(DIR)],dtype=torch.float32)


@dataclass(frozen=True)
class Charge:
    cap: float
    spent: float
    left: float


# 只計合法移動的分差。取足以讓新首選勝過每一個競爭方向的最小倍率。
def trim(z,delta):
    moves=z[1:]
    top=int((moves+delta).argmax())
    if int(z.argmax())==0 or int(moves.argmax())==top:
        return 1.
    gain=delta[top]-delta
    ahead=(gain>0)&(moves>-1e8)
    if not ahead.any():
        return 1.
    required=(moves[ahead]-moves[top]+LIMITS['margin'])/gain[ahead]
    return max(0.,min(1.,float(required.max())))



def cost(base,scores):
    p=base.double().log_softmax(-1)
    value=float((p.exp()*(p-scores.double().log_softmax(-1))).sum())
    if not math.isfinite(value):
        raise ValueError('方向分布不是有限值')
    return max(0.,value)


# 只在超支時沿提案往回縮，固定次數二分，永遠採用已量過的安全一端。
def project(z,phi,weight,cap,refund):
    if refund:
        # 九期診斷的縮放運算與原版同序，僅保留本幀的未用額度。
        scale=min(1.,math.sqrt(8*cap)/LIMITS['total'])
    else:
        scale=trim(z,phi[1:]@weight)
    scores=old.correct(z,phi*scale,weight)
    spent=cost(z,scores)
    if spent<=cap:
        return scores,spent
    if refund:
        raise ValueError('九期縮放超出保證額度')
    low,high=0.,scale
    best=(z,0.)
    for _ in range(LIMITS['rounds']):
        mid=(low+high)/2
        scores=old.correct(z,phi*mid,weight)
        spent=cost(z,scores)
        if spent<=cap:
            best=(scores,spent)
            low=mid
        else:
            high=mid
    return best


class Meter:
    # 每條路線、每個版本都建立新帳。
    def __init__(self):
        self.reset()

    # 接管、控制鎖、換目標或可見事件一律清空。
    def reset(self):
        self.credit=0.

    # 僅策略幀可增加額度。回傳修正分數及當幀收支，是否改選不影響扣款。
    @torch.no_grad()
    def apply(self,name,z,info,weight):
        if name not in METERED:
            raise ValueError('不是實扣角色')
        if info.reset:
            self.reset()
        self.credit+=LIMITS['rate']
        if info.raw is None:
            return z,Charge(0.,0.,self.credit)
        cap=min(self.credit,LIMITS['peak'])
        scores,spent=project(z,info.raw,weight,cap,name=='refund')
        self.credit-=spent
        if not 0<=spent<=cap or not math.isfinite(self.credit):
            raise ValueError('實扣超過可用額度')
        return scores,Charge(cap,spent,self.credit)


# 八期聯合首選、九期原預扣與三個實扣角色共用相同父代分數。
def adjust(name,z,info,net,cash):
    if name in METERED:
        return cash.apply(name,z,info,net.weight)
    if name not in ('v5_child','v6_child'):
        raise ValueError('未知的方向修正')
    phi=info.raw if name=='v5_child' else info.phi
    return old.correct(z,phi,net.weight),None


# 只允許父代收集時取樣。首選與行動合法性在每個版本各自核對。
@torch.no_grad()
def choose(net,obs,h,info,cash,name,rng=None):
    if obs[-1]:
        cash.reset()
        return 0,0.,0.,None
    if net is None:
        return obs[1],0.,0.,None
    adapter=isinstance(net,old.Adapter)
    base,v,h=(net.base if adapter else net)(features(obs),h)
    scores=adjust(name,base,info,net,cash)[0] if adapter else base
    if not all(t.isfinite().all() for t in (scores,h,v)):
        raise ValueError('策略輸出非有限')
    if rng is None:
        a=int(pick(base,scores,adapter and name!='v5_child'))
    elif adapter:
        raise ValueError('校正版本只執行正式首選')
    else:
        a=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
    if not obs[0]&(1<<a):
        raise ValueError('首選超出合法遮罩')
    return a,float(scores.log_softmax(-1)[a]),float(v),h


# 每個版本都從起點用自己的歷史行走，耗時涵蓋校正、扣款及動作消費。
def rollout(c,net,rng=None,latency=None,*,name='parent'):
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
        a,lp,v,h=choose(net,obs,h,info,cash,name,rng)
        row,_=world.advance(a)
        history.advance(obs,row.action)
        if latency is not None and info.raw is not None:
            latency.append((perf_counter_ns()-start)/1e6)
        actions.append(row.action)
        estimates.append((lp,v))
    result=m.play(c,actions=actions)
    return replace(result,rows=tuple(replace(r,logp=p,value=v)
                                    for r,(p,v) in zip(result.rows,estimates,strict=True)))
