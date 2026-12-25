"""FR-32　從完整的原路退回辨認再度誤入。十七期的優先序、方向投影與收支原封沿用。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns
import math

import torch
from walk_v4 import motion as m
from walk_v5 import escape as old
from walk_v7.escape import cost
from walk_v13 import escape as prev
from walk_v14 import escape as prior
from walk_v14.escape import LIMITS,features,pick,Adapter,Meter,switch_floor

LEGACY=(*prior.LEGACY,'v14_child')
CANDIDATES=('v15_control','v15_child')
METERED=(*LEGACY,*CANDIDATES)
TIMED=('v13_child','v14_child',*CANDIDATES)


@dataclass(frozen=True)
class Evidence(prior.Evidence):
    backtrack: int=0
    backtrack_phi: torch.Tensor | None=None


class History(prior.History):
    # 從最近一次離開本格起算，檢查完整的去回邊與原先入口，回傳唯一可排除的方向。
    def retraced(self,obs,info):
        steps=self.trail.steps
        if (info.reset or info.dead or info.fresh or not info.retired or len(steps)<7
                or (obs[0]>>1).bit_count()!=2):
            return 0
        p=obs[2:4]
        q=steps[-1][0]
        exits={old.destination(p,i):i for i in range(1,9) if obs[0]&(1<<i)}
        a=exits.get(q,0)
        if not a or not info.retired&(1<<a):
            return 0
        start=next((i for i in range(len(steps)-1,0,-1) if steps[i][0]==p),0)
        length=len(steps)-start
        if not start or length<6 or length%2:
            return 0
        entry,end,_=steps[start-1]
        if (end!=p or entry==q or entry not in exits or obs[7]&(1<<exits[entry])
                or (p,entry) in self.returned or (entry,p) not in self.used):
            return 0
        half=length//2
        seen={entry,p}
        here=p
        for j in range(half):
            u,v,mask=steps[start+j]
            r,s,back=steps[-1-j]
            if (here!=u or v in seen or (u,v)!=(s,r) or self.trail.masks.get(u)!=mask
                    or self.trail.masks.get(v)!=back or (u,v) not in self.used or (v,u) not in self.used):
                return 0
            # 盡頭只有來路，不會產生 returned。以唯一出口與真正消費的反向邊作證。
            if j==half-1:
                if (back>>1).bit_count()!=1:
                    return 0
            elif (u,v) not in self.returned:
                return 0
            seen.add(v)
            here=v
        return a

    # 先由既有歷史清除中斷段落，再只為確實退回的那一個方向取三欄特徵。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        a=self.retraced(obs,info)
        phi=None
        if a:
            p=obs[2:4]
            q=old.destination(p,a)
            phi=torch.zeros(9,old.WIDTH)
            phi[a,0]=q==self.trail.steps[-1][0]
            phi[a,1]=(p,q) in self.used
            phi[a,2]=self.visits[q]>1
        return Evidence(**vars(info),backtrack=a,backtrack_phi=phi)


# 新兩版只擴充整段折返的證據，時間、投影和停步偏好仍由十七期同一角色核算。
def role(name):
    if name in LEGACY:
        return name
    if name in CANDIDATES:
        return 'v14_child'
    raise ValueError('未登記走法')


# 父代首選正要再度進入死巷且原本無其他介入時，才允許提出校正。
def mode(name,info,choice):
    kind=prior.mode(role(name),info,choice)
    if name in CANDIDATES and kind=='regular' and choice and choice==info.backtrack:
        return 'backtrack'
    return kind


# 新提案僅用累計餘額，對其他方向或停步繼續使用各版原始證據。
def effective(name,info,choice):
    # 一般無提案幀沒有分支、週期、停步或預警，所有版本均原樣保留證據。
    if (name in METERED and info.raw is None and not info.dead and info.branch is None
            and not info.turn and info.context<0 and info.cycle_phi is None and not info.early
            and not info.short and not info.backtrack):
        return info
    if name in CANDIDATES and info.backtrack and mode(name,info,choice)=='backtrack':
        phi=info.backtrack_phi
        return replace(info,raw=phi,phi=phi,pulse=-1,pooled=True)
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


# 若扣款函式原封回傳父代張量，分層首選必等於父代首選，省去再次建立小張量。
def selected(base,scores,choice):
    return choice if scores is base else int(pick(base,scores,True))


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
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v14_child','v15_child')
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
