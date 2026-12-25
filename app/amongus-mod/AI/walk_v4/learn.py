"""FR-32　只在公開合成開發軌跡做局間 PPO，兩分支共用同量教師校正。"""
from collections import Counter
import math
import random

import torch
from policy_v1.model import signature
from walk_v2.training import advantages
from . import scenes as s,motion as m

SET=dict(init=877,parent_seed=5877,branch_seed=6877,draw_seed=7877,draws=128,focus_weight=16,
         correction=.75,bc=6,bc_lr=.004,epochs=2,lr=.0015,kl=.05,clip=.2,gamma=.97,gae=.95,norm=.5)


class Drift(ValueError):
    """每一步的分布漂移超限就停止整次試驗。"""


# 從當前策略重採開發批，回傳帶實採機率與價值的完整互動。
def collect(net,seed):
    rng=torch.Generator().manual_seed(seed)
    return tuple(m.play(c,net,rng) for c in s.fixed('dev'))


# 依實採方向核對全部可見資訊、獎勵與終局，只有原始切分及順序能通過。
def verify(episodes,*,demo=False):
    cases=s.fixed('demo' if demo else 'dev')
    for c,e in zip(cases,episodes,strict=True):
        if e.origin!=s.source(c):
            raise ValueError('學習來源不符')
        replay=m.play(c) if demo else m.play(c,actions=[r.action for r in e.rows])
        for a,b in zip(e.rows,replay.rows,strict=True):
            if (not math.isfinite(a.logp) or not math.isfinite(a.value) or
                    (not a.active and (a.logp or a.value)) or a.logp>0 or
                    (a.obs,a.action,a.control,a.reward,a.reason)!=(b.obs,b.action,b.control,b.reward,b.reason)):
                raise ValueError('軌跡不可重演')
        if e.tags!=replay.tags:
            raise ValueError('錯誤證據不符')


# 兩分支使用同一種子抽取 128 個合法索引，僅後半可按已重演的錯誤加權。
def draw(episodes,focus):
    choices=[]
    weights=[]
    for i,e in enumerate(episodes):
        errors=set(e.errors)
        for j,r in enumerate(e.rows):
            if r.active:
                choices.append((i,j))
                weights.append(SET['focus_weight'] if focus and j in errors else 1)
    if not choices:
        raise ValueError('無校正樣本')
    rng=random.Random(SET['draw_seed'])
    n=SET['draws']//2
    return rng.choices(choices,k=n)+rng.choices(choices,weights=weights,k=SET['draws']-n)


# 只有策略控制段連接循環記憶與優勢。教師方向只作離線校正目標，不進入輸入張量。
def loss(net,episodes,indices=None,*,demo=False):
    if indices is not None and (demo or len(indices)!=SET['draws']):
        raise ValueError('校正樣本數錯誤')
    counts=Counter(indices or ())
    terms=[]
    corrections=[]
    for i,e in enumerate(episodes):
        h=None
        for j,(r,adv) in enumerate(zip(e.rows,advantages(e.rows),strict=True)):
            if not r.active:
                h=None
                continue
            logits,v,h=net(m.features(r.obs),h)
            logp=logits.log_softmax(-1)
            if demo:
                terms.append(-logp[r.action])
                continue
            ratio=(logp[r.action]-r.logp).exp()
            clipped=ratio.clamp(1-SET['clip'],1+SET['clip'])
            terms.append(-torch.minimum(ratio*adv,clipped*adv)+.5*(v-r.value-adv).square())
            n=counts.pop((i,j),0)
            if n:
                corrections.append(-n*logp[r.obs[1]])
    if not terms or counts:
        raise ValueError('校正越界或缺少合法策略步')
    result=torch.stack(terms).mean()
    if corrections:
        result=result+SET['correction']*torch.stack(corrections).sum()/len(indices)
    return result


# 只有驗過來源與張量的完整批次能更新一步，回傳當步損失。
def update(net,opt,episodes,indices=None,*,demo=False):
    verify(episodes,demo=demo)
    opt.zero_grad(set_to_none=True)
    value=loss(net,episodes,indices,demo=demo)
    if not torch.isfinite(value):
        raise ValueError('損失不是有限值')
    value.backward()
    torch.nn.utils.clip_grad_norm_(net.parameters(),SET['norm'],error_if_nonfinite=True)
    opt.step()
    if any(not t.isfinite().all() for t in net.parameters()):
        raise ValueError('權重不是有限值')
    return float(value.detach())


# 在相同歷史逐幀比較分布，回傳最大漂移、首選差異和張量距離。
@torch.no_grad()
def difference(a,b,episodes):
    l2=math.sqrt(sum(float((p-q).square().sum()) for p,q in zip(a.parameters(),b.parameters(),strict=True)))
    decisions=different=0
    kl=l1=0.
    for e in episodes:
        h=k=None
        for r in e.rows:
            if not r.active:
                h=k=None
                continue
            x=m.features(r.obs)
            p,_,h=a(x,h)
            q,_,k=b(x,k)
            if not all(torch.isfinite(t).all() for t in (p,q,h,k)):
                raise Drift('非有限分布')
            lp,lq=p.log_softmax(-1),q.log_softmax(-1)
            kl=max(kl,float((lp.exp()*(lp-lq)).sum()))
            l1=max(l1,float((lp.exp()-lq.exp()).abs().sum()))
            decisions+=1
            different+=int(int(p.argmax())!=int(q.argmax()))
    if not decisions:
        raise Drift('缺少可比較分布')
    return dict(l2=l2,l1=l1,kl=kl,decisions=decisions,different=different)


# 每次更新後馬上核對開發資料，回傳所有已通過的測量。
def limited(count,step,measure):
    history=[]
    for _ in range(count):
        value=step()
        kl=measure()
        if not math.isfinite(kl) or not 0<=kl<=SET['kl']:
            raise Drift('開發分布漂移超限')
        history.append(dict(loss=value,kl=kl))
    return history


# 留存可重演的輸入、控制、動作和診斷，回傳本輪資料及模型指紋。
def trace(episodes,net,seed):
    return dict(model=signature(net),seed=seed,games=[
        dict(source=e.origin,errors=e.errors,tags=e.tags,
             steps=[[r.obs,r.action,r.control,r.reward,r.reason,r.logp,r.value] for r in e.rows])
        for e in episodes])
