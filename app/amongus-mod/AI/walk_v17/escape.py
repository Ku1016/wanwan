"""FR-32　只依當幀看見的盡頭調整分數，線索不足時完整沿用十九期。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns
import math

import torch
from walk_v4 import motion as m
from walk_v5 import escape as old
from walk_v16 import escape as prior
from walk_v16.escape import LIMITS,features,pick,Adapter,Meter,prev,cost,selected,History
from . import sight

LEGACY=(*prior.LEGACY,'v16_child')
CANDIDATES=('v17_control','v17_child')
METERED=(*LEGACY,*CANDIDATES)
TIMED=('v13_child','v14_child','v15_child','v16_child',*CANDIDATES)


@dataclass(frozen=True)
class Evidence(prior.Evidence):
    view: tuple | None=None
    confident: bool=False


# 歷史仍只消費實際行動。視線不寫入歷史，接管、中斷及回頭期間不取樣。
def observe(history,world,obs):
    info=history.before(obs,world.event)
    if info.context!=1 or info.reset or world.event:
        return info
    return Evidence(**vars(info),view=sight.scan(world,obs))


# 分數仍可讓短停勝出就完全保留原競爭。十九期類比有自己的啟動界線。
def bind(info,z):
    info=prior.bind(info,z)
    closed=sight.closed(getattr(info,'view',None))
    if not closed:
        return info
    gap=float(z[closed])-float(z[0])
    return replace(info,confident=gap>LIMITS['pause_cap']+1e-6)


# 新兩組沿用十九期計時和投影，歷期角色照原規則。
def role(name):
    if name in LEGACY:
        return name
    if name in CANDIDATES:
        return 'v16_child'
    raise ValueError('未登記走法')


# 若有前例卻看見該側路已封閉，取消此次類比，讓原本的短停繼續競爭。
def cancelled(name,info,choice):
    return bool(name in CANDIDATES and info.example and info.ready
                and sight.closed(getattr(info,'view',None))==info.example['side']
                and prior.mode('v16_child',info,choice)=='fork')


# 既有脫困和停步優先。只調整父代想走進盡頭的情況，不指定替代方向。
def mode(name,info,choice):
    kind=prior.mode(role(name),info,choice)
    if name in CANDIDATES and kind in ('pause','fork') and getattr(info,'view',None):
        if kind=='fork' and cancelled(name,info,choice):
            return 'pause'
        if info.confident and choice and choice==sight.closed(info.view):
            return 'sight'
    return kind


# 只給見底方向三個同號特徵，保留其他方向的相對分數及原停步機率。
def effective(name,info,choice):
    if name in CANDIDATES and getattr(info,'view',None):
        if mode(name,info,choice)=='sight':
            phi=torch.zeros(9,old.WIDTH)
            phi[choice]=1.
            return replace(info,raw=phi,phi=phi,pulse=-1,pooled=False)
        if cancelled(name,info,choice):
            return prior.effective('v16_child',replace(info,ready=False),choice)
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
        result.append(observe(history,world,obs))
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
def rollout(c,net,rng=None,latency=None,*,name='parent',stats=None,draws=None,probe=None,views=None):
    if draws is not None and (c.split not in ('smoke','regression') or name not in ('v16_child','v17_child')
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
        info=observe(history,world,obs)
        if views is not None and getattr(info,'view',None):
            views.append((world.tick,info.view))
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
