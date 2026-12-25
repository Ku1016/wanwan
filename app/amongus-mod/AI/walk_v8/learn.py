"""FR-32　從本期示範與開發重建父代。執行規則不參與梯度。"""
from dataclasses import replace
import math

import torch
from walk_v4 import learn as old,motion as m
from walk_v5 import learn as prior,escape as raw
from walk_v7.learn import audit,projected,loss,distance
from . import escape as x,scenes as s


# 回傳原策略在本期固定開發圖的一批新互動。沒有種子時用首選。
def collect(net,seed=None):
    rng=None if seed is None else torch.Generator().manual_seed(seed)
    return tuple(x.rollout(c,net,rng) for c in s.fixed('dev'))


# 逐步重建控制、實採、報酬與診斷。只允許原批示範或開發資料。
def verify(episodes,*,demo=False):
    for c,e in zip(s.fixed('demo' if demo else 'dev'),episodes,strict=True):
        if s.source(c)!=e.origin:
            raise ValueError('不可更換訓練來源')
        replay=m.play(c) if demo else m.play(c,actions=[r.action for r in e.rows])
        if replace(e,rows=replay.rows)!=replay:
            raise ValueError('軌跡或診斷遭替換')
        for a,b in zip(e.rows,replay.rows,strict=True):
            if (replace(a,value=0.,logp=0.)!=b or not math.isfinite(a.logp) or a.logp>0
                    or not math.isfinite(a.value) or not a.active and (a.logp or a.value)):
                raise ValueError('不合法的觀察、實採或獎勵')


# 沿用第七期損失、優勢切段與梯度裁剪，只更換綁定本期來源的入口。
def update(net,opt,episodes,*,demo=False):
    verify(episodes,demo=demo)
    opt.zero_grad(set_to_none=True)
    value=loss(net,episodes,demo=demo)
    if not torch.isfinite(value):
        raise old.Drift('非有限損失')
    value.backward()
    torch.nn.utils.clip_grad_norm_(net.parameters(),old.SET['norm'],error_if_nonfinite=True)
    opt.step()
    if not all(t.isfinite().all() for t in net.parameters()):
        raise old.Drift('模型更新無效')
    return float(value.detach())


# 依固定父代重演同一批可校正的方向事實及閉環標籤。
@torch.no_grad()
def samples(games,parent):
    verify(games)
    keys,z,evidence,errors,positive,negative=[],[],[],[],[],[]
    for i,(c,e) in enumerate(zip(s.fixed('dev'),games,strict=True)):
        h=None
        for j,(r,info) in enumerate(zip(e.rows,x.prefixes(c,e),strict=True)):
            if not r.active:
                h=None
                continue
            scores,v,next_h=parent(x.features(r.obs),h)
            pos=r.obs[1]
            if (int(scores.argmax())!=r.action or not pos or not r.obs[0]&(1<<pos)
                    or float(scores.log_softmax(-1)[r.action])!=r.logp or float(v)!=r.value):
                raise ValueError('父代首選、機率、價值或教師標記不符')
            phi=info.raw
            if (phi is not None and phi.any() and e.tags[j]=='loop' and r.action
                    and r.action!=pos and not torch.equal(phi[pos],phi[r.action])):
                errors.append(len(keys))
            keys.append((i,j))
            z.append(scores)
            evidence.append(replace(info,reset=info.reset or h is None))
            h=next_h
            positive.append(pos)
            negative.append(r.action)
    pool=dict(keys=keys,z=torch.stack(z),errors=errors,evidence=evidence,
              positive=torch.tensor(positive),negative=torch.tensor(negative))
    empty=torch.zeros(9,raw.WIDTH)
    pool['phi']=torch.stack([r.raw if r.raw is not None else empty for r in evidence])
    return pool


# 兩支同形原始方向更新。八期直接讀聚焦版原始提案，十期另查每一步實扣後的分布。
def calibrate(net,opt,pool,indices,name):
    base=pool['z']
    previous=last=ten=base
    local=dict(pool,evidence=[x.local(r) for r in pool['evidence']])
    history=[]
    if name not in ('v8_child','v8_control') or torch.count_nonzero(net.weight):
        raise ValueError('方向層角色或起點不符')
    for _ in range(prior.RULES['epochs']):
        opt.zero_grad(set_to_none=True)
        loss=prior.objective(pool,net.weight,indices)
        if not torch.isfinite(loss):
            raise old.Drift('校正損失非有限')
        loss.backward()
        net.weight.grad=prior.limit_gradient(net.weight.grad)
        before=net.weight.detach().clone()
        opt.step()
        weight=net.weight.detach()
        raw_scores=raw.correct(base,pool['phi'],weight)
        proposal=prior.compare(previous,raw_scores)
        total=prior.compare(base,raw_scores)
        if (proposal['kl']>prior.RULES['kl'] or total['kl']>prior.RULES['active_kl']
                or float((weight-before).abs().sum())>prior.RULES['step']+1e-6
                or float(weight.abs().sum())>x.LIMITS['total']+1e-6):
            raise old.Drift('原始方向校正超出限制')
        scores,actual=projected(local,weight,'v7_child')
        step=prior.compare(last,scores)
        if step['kl']>prior.RULES['kl']:
            raise old.Drift('實扣策略相對上一步漂移超限')
        history.append(dict(loss=float(loss.detach()),step=step,total=actual,
                            raw_step=proposal,raw_total=total))
        if name=='v8_child':
            older,stats=projected(pool,weight,'v7_child')
            change=prior.compare(ten,older)
            if change['kl']>prior.RULES['kl']:
                raise old.Drift('十期重建單步漂移超限')
            history[-1].update(ten_step=change,ten_total=stats)
            ten=older
        previous,last=raw_scores,scores
    return history,scores
