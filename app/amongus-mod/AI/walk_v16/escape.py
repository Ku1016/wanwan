"""FR-32　同一段內曾在相同朝向的三岔口直走碰壁，才考慮另一個新岔口的側路。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns
import math

import torch
from walk_v4 import motion as m
from walk_v5 import escape as old
from walk_v15 import escape as prior
from walk_v15.escape import LIMITS,features,pick,Adapter,Meter,prev,cost,selected

LEGACY=(*prior.LEGACY,'v15_child')
CANDIDATES=('v16_control','v16_child')
METERED=(*LEGACY,*CANDIDATES)
TIMED=('v13_child','v14_child','v15_child',*CANDIDATES)


@dataclass(frozen=True)
class Evidence(prior.Evidence):
    example: dict | None=None
    ready: bool=False


class History(prior.History):
    # 往前核對一趟筆直的實際去回。中段每格只有兩出口，盡頭只有原路。
    def round_trip(self,start,front,back,side,mask):
        steps=self.trail.steps
        origin=steps[start][0]
        outward=old.destination(origin,front)
        if (steps[start-1][:2]!=(old.destination(origin,back),origin)
                or any(r[0]==origin for r in steps[:start])
                or steps[start]!=(origin,outward,mask)):
            return None
        line=1|(1<<front)|(1<<back)
        p=outward
        j=start+1
        while j<len(steps) and steps[j]==(p,old.destination(p,front),line):
            p=steps[j][1]
            j+=1
        depth=j-start
        end=j+depth
        if depth<2 or end>=len(steps) or steps[end]!=(origin,old.destination(origin,side),mask):
            return None
        for k in range(depth):
            u,v,exits=steps[start+k]
            rev=1|(1<<back) if k==depth-1 else line
            if (steps[end-1-k]!=(v,u,rev) or self.trail.masks.get(u)!=exits
                    or self.trail.masks.get(v)!=rev or (u,v) not in self.used or (v,u) not in self.used
                    or k<depth-1 and (u,v) not in self.returned):
                return None
        if self.visits[outward]<2:
            return None
        return dict(origin=origin,front=front,side=side,depth=depth)

    # 只找同段已走完的前例。新格仍是未知，不能把類似當成前方已知死巷。
    def precedent(self,obs):
        mask,_,x,y,front,blocked,visited,dead,visible,control=obs
        steps=self.trail.steps
        if (control or blocked or dead or visible or front not in (1,3,5,7)
                or len(steps)<7 or (mask>>1).bit_count()!=3):
            return None
        back=(front+3)%8+1
        p=(x,y)
        if (not mask&(1<<front) or mask&visited&~1!=1<<back
                or steps[-1][:2]!=(old.destination(p,back),p) or self.visits[p]!=1):
            return None
        side=(mask&~(1|(1<<front)|(1<<back))).bit_length()-1
        if side not in (1,3,5,7):
            return None
        for a in (front,side):
            dx,dy=m.DIR[a]
            q=old.destination(p,a)
            if x*dx+y*dy<=0 or self.visits[q] or (p,q) in self.used:
                return None
        for start in range(len(steps)-6,0,-1):
            if steps[start][2]==mask:
                example=self.round_trip(start,front,back,side,mask)
                if example:
                    return example
        return None

    # 原有歷史先處理中斷與可見變化。只有首次抵達的岔口才查找前例。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        example=self.precedent(obs) if info.context==1 and not info.reset else None
        return Evidence(**vars(info),example=example)


# 使用相同父代的原分數保護競爭中的停步，包含浮點邊界。其餘幀不做張量運算。
def bind(info,z):
    if info.example is None:
        return info
    gap=float(z[info.example['front']])-float(z[0])
    return replace(info,ready=gap>LIMITS['pause_cap']+1e-6)


# 每種舊走法仍按自己的權限及計時規則處理。兩個新角色共用十八期的帳法。
def role(name):
    if name in LEGACY:
        return name
    if name in CANDIDATES:
        return 'v15_child'
    raise ValueError('未登記走法')


# 直行仍為首選且停步即使加滿也不會勝出時，才允許替換岔口的停步提案。
def mode(name,info,choice):
    kind=prior.mode(role(name),info,choice)
    if (name in CANDIDATES and kind=='pause' and info.ready and info.example
            and choice==info.example['front']):
        return 'fork'
    return kind


# 先前折返時，直廊首格是來路、已用過該出邊且多訪。只改變新側路相對分數。
def effective(name,info,choice):
    if name in CANDIDATES and info.ready and mode(name,info,choice)=='fork':
        phi=torch.zeros(9,old.WIDTH)
        phi[info.example['side']]=-1.
        return replace(info,raw=phi,phi=phi,pulse=-1,pooled=False)
    return prior.effective(role(name),info,choice)


# 複核每筆方向收支與該幀計時，包含十六期尚無累積資格的情況。
def check_payment(name,z,scores,fee,info,ticks):
    return prior.check_payment(role(name),z,scores,fee,info,ticks)


# 每次重演從零計時，逐幀查收支、延後及上限。
def check_sequence(name,base,after,evidence,charges):
    return prior.check_sequence(role(name),base,after,evidence,charges)


# 每個角色獨立領取一次額度，回傳實際聯合分布與支出。
def payment(name,cash,z,info,weight,offset):
    return prior.payment(role(name),cash,z,info,weight,offset)


# 使用同一觀察的父代首選及本版權重，回傳正式分布和帳目。
def adjust(name,z,info,net,cash,choice):
    return payment(name,cash,z,effective(name,info,choice),net.weight,net.offset)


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
    info=bind(info,base)
    choice=int(base.argmax())
    scores=adjust(name,base,info,net,cash,choice)[0] if adapter else base
    if not (math.isfinite(float(v)) and all(map(math.isfinite,scores.tolist()))
            and all(map(math.isfinite,h.tolist()))):
        raise ValueError('策略輸出非有限')
    if uniform is not None:
        if rng is not None or not adapter or not 0<=uniform<1:
            raise ValueError('抽樣條件不符')
        cdf=scores.double().softmax(-1).cumsum(0)
        a=int((cdf<=uniform*cdf[-1]).sum())
        if probe is not None and mode(name,info,choice)=='pause':
            probe['opportunities']+=1
            probe['before']+=float(base.double().softmax(-1)[0])
            probe['after']+=float(cdf[0])
    elif rng is None:
        a=selected(base,scores,choice)
    elif adapter:
        raise ValueError('校正版本不得進入父代收集')
    else:
        a=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
    if not obs[0]&(1<<a):
        raise ValueError('超出合法遮罩')
    active=adapter and (info.raw is not None or mode(name,info,choice)!='regular')
    return a,float(scores.log_softmax(-1)[a]),float(v),h,active


# 每個版本都從起點用自己的歷史行走，耗時涵蓋校正、扣款及動作消費。
def rollout(c,net,rng=None,latency=None,*,name='parent',stats=None,draws=None,probe=None):
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v15_child','v16_child')
                              or len(draws)!=m.CONTRACT['steps'] or rng is not None):
        raise ValueError('限回歸抽樣檢查')
    world=m.World(c)
    history=History()
    cash=Meter()
    h=None
    rows=[]
    frames=[]
    obstructed=False
    retreats=0
    while not world.reason:
        obs=world.observe_local()
        start=perf_counter_ns()
        info=history.before(obs,world.event)
        uniform=None if draws is None else draws[world.tick]
        a,lp,v,h,active=choose(net,obs,h,info,cash,name,rng,uniform,probe)
        obstructed|=world.known is not None
        row,frame=world.advance(a)
        history.advance(obs,row.action)
        if latency is not None and active:
            latency.append((perf_counter_ns()-start)/1e6)
        if stats is not None:
            stats['longest']=max(stats['longest'],history.span)
            stats['long_frames']+=int(history.span>=LIMITS['long'])
        rows.append(replace(row,logp=lp,value=v))
        frames.append(frame)
        retreats+=int(frame['single'] and frame['q']!=frame['p'])
    # 僅整理剛才已消費的幀，正式封存後仍從起點重演。診斷和獎勵與 m.play 同式。
    tags=m.diagnose(frames)
    for i,t in enumerate(tags):
        if t in m.ERRORS:
            rows[i]=replace(rows[i],reward=m.RULES['wrong'])
    return m.Episode(m.s.source(c),tuple(rows),tags,obstructed,obstructed and rows[-1].success,retreats)
