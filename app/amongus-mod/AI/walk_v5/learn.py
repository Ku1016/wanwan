"""FR-32　新圖來源驗證、原版循環 PPO 與同量的方向校正。"""
from dataclasses import replace
import math
import random

import torch
from torch.nn import functional as F
from walk_v4 import learn as old, motion as m
from . import escape as x, scenes as s

RULES=dict(draws=128,seed=7878,epochs=4,lr=.25,margin=1.,step=.4,kl=.05,active_kl=.35,
           stay=.02,window=x.WINDOW,recovery=x.RECOVERY,width=x.WIDTH)


# 回傳原策略在本期固定開發圖的一批新互動。沒有種子時用首選。
def collect(net,seed=None):
    rng=None if seed is None else torch.Generator().manual_seed(seed)
    return tuple(m.play(c,net,rng) for c in s.fixed('dev'))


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
def update(net,opt,episodes,indices=None,*,demo=False):
    verify(episodes,demo=demo)
    opt.zero_grad(set_to_none=True)
    value=old.loss(net,episodes,indices,demo=demo)
    if not torch.isfinite(value):
        raise old.Drift('非有限損失')
    value.backward()
    torch.nn.utils.clip_grad_norm_(net.parameters(),old.SET['norm'],error_if_nonfinite=True)
    opt.step()
    if not all(t.isfinite().all() for t in net.parameters()):
        raise old.Drift('模型更新無效')
    return float(value.detach())


# 同一歷史比較兩組合法分布，回傳最大與平均漂移、停留降幅、首選差異。
@torch.no_grad()
def compare(a,b):
    if a.shape!=b.shape or not len(a) or not (a.isfinite().all() and b.isfinite().all()):
        raise ValueError('分布缺漏或非有限')
    p,q=a.log_softmax(-1),b.log_softmax(-1)
    div=(p.exp()*(p-q)).sum(-1).clamp_min(0.)
    diff=p.exp()-q.exp()
    drop=diff[:,0].clamp_min(0.)
    return dict(n=len(a),different=int((a.argmax(-1)!=b.argmax(-1)).sum()),
                l1=float(diff.abs().sum(-1).max()),kl=float(div.max()),mean=float(div.mean()),
                stay_mean=float(drop.mean()),stay_max=float(drop.max()))


# 重建凍結父代每一步首選。教師和事後診斷只決定訓練標籤，不參與前向特徵。
@torch.no_grad()
def samples(games,parent):
    verify(games)
    z,phi,positive,negative,errors,keys=[],[],[],[],[],[]
    for i,(c,e) in enumerate(zip(s.fixed('dev'),games,strict=True)):
        h=None
        for j,(r,features) in enumerate(zip(e.rows,x.prefixes(c,e),strict=True)):
            if not r.active:
                h=None
                continue
            scores,v,h=parent(m.features(r.obs),h)
            pos=r.obs[1]
            if (int(scores.argmax())!=r.action or not pos or not r.obs[0]&(1<<pos)
                    or float(scores.log_softmax(-1)[r.action])!=r.logp or float(v)!=r.value):
                raise ValueError('預測與父代首選不符')
            if (features is not None and features.any() and e.tags[j]=='loop'
                    and r.action and r.action!=pos and not torch.equal(features[pos],features[r.action])):
                errors.append(len(keys))
            keys.append((i,j))
            z.append(scores)
            phi.append(features if features is not None else torch.zeros(9,x.WIDTH))
            positive.append(pos)
            negative.append(r.action)
    return dict(keys=keys,errors=errors,z=torch.stack(z),phi=torch.stack(phi),
                positive=torch.tensor(positive),negative=torch.tensor(negative))


# 保留兩組相同的前半抽樣。只有子代後半集中於具有實際可學差異的閉環。
def draw(pool,focus):
    rng=random.Random(RULES['seed'])
    half=RULES['draws']//2
    indices=range(len(pool['keys']))
    latter=pool['errors'] if focus and pool['errors'] else indices
    return rng.choices(indices,k=half)+rng.choices(latter,k=half)


# 回傳同量教師交叉熵與有證據的成對排序損失。停步不是負例。
def objective(pool,weight,indices):
    if len(indices)!=RULES['draws'] or any(type(i) is not int or not 0<=i<len(pool['keys']) for i in indices):
        raise ValueError('校正索引越界')
    z=x.correct(pool['z'][indices],pool['phi'][indices],weight)
    pos,neg=pool['positive'][indices],pool['negative'][indices]
    ok=torch.isin(torch.tensor(indices),torch.tensor(pool['errors'],dtype=torch.long)) & (neg!=0) & (pos!=neg)
    idx=torch.arange(len(indices))
    pair=F.softplus(RULES['margin']+z[idx,neg]-z[idx,pos])
    return (F.cross_entropy(z,pos,reduction='none')*(neg!=0)+pair*ok).mean()


# 限制單次權重增量的 L1 距離，回傳縮放後的有限梯度。
def limit_gradient(grad):
    if not grad.isfinite().all():
        raise old.Drift('殘差梯度無效')
    return grad/max(1.,float(grad.abs().sum())*RULES['lr']/RULES['step'])


# 同一凍結骨幹與已重建的前綴可共用分數。每一步後檢查整個開發批，不按結果重試。
def calibrate(net,opt,pool,indices):
    before=pool['z']
    history=[]
    if torch.count_nonzero(net.weight) or not torch.equal(x.correct(before,pool['phi'],net.weight),before):
        raise ValueError('殘差起點不等於父代')
    for _ in range(RULES['epochs']):
        opt.zero_grad(set_to_none=True)
        loss=objective(pool,net.weight,indices)
        if not torch.isfinite(loss):
            raise old.Drift('校正損失無效')
        loss.backward()
        net.weight.grad=limit_gradient(net.weight.grad)
        opt.step()
        after=x.correct(pool['z'],pool['phi'],net.weight.detach())
        step=compare(before,after)
        total=compare(pool['z'],after)
        if (step['kl']>RULES['kl'] or total['kl']>RULES['active_kl'] or
                float(net.weight.detach().abs().sum())>RULES['epochs']*RULES['step']+1e-6):
            raise old.Drift('局部校正超出預鎖界線')
        empty=~pool['phi'].any(dim=(1,2))
        if not torch.equal(after[empty],pool['z'][empty]):
            raise old.Drift('沒有閉環仍改動方向')
        history.append(dict(loss=float(loss.detach()),step=step,total=total,weight=net.weight.detach().tolist()))
        before=after
    return history
