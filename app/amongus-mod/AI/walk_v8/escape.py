"""FR-32　只依消費過的合法移動辨認長往返。"""
from dataclasses import dataclass,replace
from time import perf_counter_ns

import torch
from walk_v4 import motion as m
from walk_v5 import escape as old
from walk_v7 import escape as prev
from walk_v7.escape import Meter,features,pick

LIMITS={**prev.LIMITS,'long':6,'stride':5}
METERED=('v7_child','v8_control','v8_child')


@dataclass(frozen=True)
class Evidence(prev.Evidence):
    span: int


class History(prev.History):
    # 每個目標獨立建立記憶，往返長度是已走完的連續移動數。
    def __init__(self):
        super().__init__()
        self.span=0

    # 本幀先套用舊證據，再檢查該格的出口是否已經改變。
    def before(self,obs,changed):
        info=super().before(obs,changed)
        if info.reset or self.span>=2 and self.tail[-2][2]!=obs[0]:
            self.span=0
        return Evidence(info.raw,info.phi,info.cap,info.reset,self.span)

    # 方向正好相反且仍走同一條邊才續算，事件幀和停留都不能為下次累積。
    def advance(self,obs,action):
        if obs[-1] or self.event is not None or action==0:
            self.span=0
        else:
            p=obs[2:4]
            q=old.destination(p,action)
            self.span=self.span+1 if self.span and self.tail[-1][:2]==(q,p) else 1
        super().advance(obs,action)


# 至少三圈後，兩格間唯一回頭方向也恰為最近六步唯一重踩的出邊和多訪鄰格。
def local(info):
    if info.span<LIMITS['long'] or info.raw is None:
        return info
    # 未到重新提案的步數仍由父代立即行動。奇數間距可交替考慮兩端。
    phi=None if info.span%LIMITS['stride'] else info.raw[:,:1].expand(-1,3)
    return replace(info,raw=phi,phi=phi)


# 十一期間隔提案，十期維持原實扣，八期共用權重並依聯合最高分決定。
def adjust(name,z,info,net,cash):
    if name in ('v8_control','v8_child'):
        return cash.apply('v7_child',z,local(info),net.weight)
    return prev.adjust(name,z,info,net,cash)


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
def rollout(c,net,rng=None,latency=None,*,name='parent',stats=None):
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
        if stats is not None:
            stats['longest']=max(stats['longest'],history.span)
            stats['long_frames']+=int(history.span>=LIMITS['long'])
        actions.append(row.action)
        estimates.append((lp,v))
    result=m.play(c,actions=actions)
    return replace(result,rows=tuple(replace(r,logp=p,value=v)
                                    for r,(p,v) in zip(result.rows,estimates,strict=True)))
