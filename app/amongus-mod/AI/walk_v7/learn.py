"""FR-32　新圖來源驗證、原版循環 PPO 與同量的方向校正。"""
from dataclasses import replace
import math

import torch
from walk_v2.training import advantages
from walk_v5 import learn as prior, escape as raw
from walk_v4 import learn as old, motion as m
from walk_v6.learn import certify,calibrate as prepaid
from . import escape as x, scenes as s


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


# 保留原示範及 PPO 損失，使用本期統一的特徵，不訓練舊七期分支。
def loss(net,episodes,*,demo=False):
    terms=[]
    for e in episodes:
        h=None
        for r,adv in zip(e.rows,advantages(e.rows),strict=True):
            if not r.active:
                h=None
                continue
            logits,v,h=net(x.features(r.obs),h)
            logp=logits.log_softmax(-1)
            if demo:
                terms.append(-logp[r.action])
                continue
            ratio=(logp[r.action]-r.logp).exp()
            clipped=ratio.clamp(1-old.SET['clip'],1+old.SET['clip'])
            terms.append(-torch.minimum(ratio*adv,clipped*adv)+.5*(v-r.value-adv).square())
    if not terms:
        raise ValueError('校正越界或缺少合法策略步')
    return torch.stack(terms).mean()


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


# 在固定完整軌跡上比對前後版本，回傳逐幀最大 KL。
@torch.no_grad()
def distance(a,b,episodes):
    first,second=[],[]
    for e in episodes:
        h=k=None
        for r in e.rows:
            if not r.active:
                h=k=None
                continue
            features=x.features(r.obs)
            p,_,h=a(features,h)
            q,_,k=b(features,k)
            first.append(p)
            second.append(q)
    return prior.compare(torch.stack(first),torch.stack(second))['kl']


# 同一路徑只編一次分數，分別回傳八期原始池和九期額度縮放池。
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
    return tuple(dict(pool,phi=torch.stack([getattr(r,key) if r.raw is not None else empty for r in evidence]))
                 for key in ('raw','phi'))



# 從兩組原始分數獨立重算每次實扣與餘額，再以九期檢查器核對所有前綴。
@torch.no_grad()
def audit(base,after,evidence,charges):
    p=base.double()
    q=after.double()
    delta=(q.logsumexp(-1)-p.logsumexp(-1)+(p.softmax(-1)*(p-q)).sum(-1)).clamp_min(0.)
    if not torch.isfinite(delta).all():
        raise ValueError('實扣分布非有限')
    check=[]
    balance=0.
    for i,(info,payment,value) in enumerate(zip(evidence,charges,delta.tolist(),strict=True)):
        if info.reset or not i:
            balance=0.
        balance+=x.LIMITS['rate']
        cap=min(balance,x.LIMITS['peak']) if info.raw is not None else 0.
        balance-=value
        if (not 0<=payment.spent<=payment.cap<=x.LIMITS['peak'] or not payment.left>=0
                or not abs(cap-payment.cap)<1e-8 or not abs(value-payment.spent)<1e-8
                or not abs(balance-payment.left)<1e-8):
            raise ValueError('觸發額度、實扣或餘額不一致')
        check.append(replace(info,cap=payment.cap))
    result=certify(base,after,check)
    result.update(spent=float(delta.sum()),last_balance=balance,
                  capped=sum(r.cap>0 and r.spent>=r.cap*.99 for r in charges))
    return result


# 凍結父代觀察逐幀還原完整實扣決策，額度不進入方向學習的梯度。
@torch.no_grad()
def projected(pool,weight,name):
    cash=x.Meter()
    scores,charges=zip(*(cash.apply(name,z,info,weight)
                         for z,info in zip(pool['z'],pool['evidence'],strict=True)))
    out=torch.stack(scores)
    return out,audit(pool['z'],out,pool['evidence'],charges)


# 兩支同形原始方向更新。八期直接讀聚焦版原始提案，十期另查每一步實扣後的分布。
def calibrate(net,opt,pool,indices,name):
    base=pool['z']
    previous=last=base
    history=[]
    if name not in ('v7_child','v7_control') or torch.count_nonzero(net.weight):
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
        scores,actual=projected(pool,weight,name)
        step=prior.compare(last,scores)
        if step['kl']>prior.RULES['kl']:
            raise old.Drift('實扣策略相對上一步漂移超限')
        history.append(dict(loss=float(loss.detach()),step=step,total=actual,
                            raw_step=proposal,raw_total=total))
        previous,last=raw_scores,scores
    return history,scores
