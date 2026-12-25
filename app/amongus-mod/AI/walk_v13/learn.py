"""FR-32　從本期示範與開發重建父代。執行規則不參與梯度。"""
from dataclasses import replace
import math

import torch
from walk_v4 import learn as old,motion as m
from walk_v5 import learn as prior,escape as raw
from walk_v7.learn import audit
from walk_v6 import pauses as p
from walk_v11.learn import offsets
from walk_v10 import cycles
from . import measures
from walk_v2.training import advantages
from . import escape as x,fresh as s


# 僅在開發探索時把停步和所有移動的總機率調成相等，不指定動作。
def explore_logits(z,active):
    if not active:
        return z
    moves=z[1:]
    if not torch.isfinite(z).all() or not (moves>-1e8).any() or z[0]<=-1e8:
        raise ValueError('探索需要停步及可用的移動方向')
    return torch.cat((moves.logsumexp(0).reshape(1),moves))


# 從同批開發圖抽取額外停步機會，移動或控制中斷就結束連停探索。
@torch.no_grad()
def explore_episode(c,parent,rng):
    if c.split!='dev' or type(parent) is not m.Policy:
        raise ValueError('只能在開發圖探索凍結的父代')
    world=m.World(c)
    history=x.History()
    h=None
    pending=None
    actions=[]
    estimates=[]
    while not world.reason:
        obs=world.observe_local()
        info=history.before(obs,world.event)
        key=(obs[0],obs[2:4])
        if obs[-1]:
            action,logp,value,h,pending=0,0.,0.,None,None
        else:
            z,v,h=parent(x.features(obs),h)
            enabled=not world.event and (info.context>=0 or pending==key and obs[5]>0)
            scores=explore_logits(z,enabled)
            action=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
            logp=float(scores.log_softmax(-1)[action])
            value=float(v)
            pending=key if enabled and not action else None
        row,_=world.advance(action)
        history.advance(obs,row.action)
        actions.append(row.action)
        estimates.append((logp,value))
    e=m.play(c,actions=actions)
    return replace(e,rows=tuple(replace(r,logp=lp,value=v) for r,(lp,v) in zip(e.rows,estimates,strict=True)))


# 原分布、額外探索的亂數和來源各自固定。方向校正及 PPO 均不接收探索局。
def collect(net,seed=None,*,explore=False):
    rng=None if seed is None else torch.Generator().manual_seed(seed)
    if explore:
        if seed not in EXPLORE_SEEDS:
            raise ValueError('探索種子未登記')
        return tuple(explore_episode(c,net,rng) for c in s.fixed('dev'))
    if seed in EXPLORE_SEEDS:
        raise ValueError('探索種子不得當作原分布')
    return tuple(x.rollout(c,net,rng) for c in s.fixed('dev'))


# 凍結同一個父代，以獨立亂數重演動作，另從已消費的觀察重算實際抽樣機率。
@torch.no_grad()
def recheck(parent,games,seed,explore):
    if seed not in (EXPLORE_SEEDS if explore else STOP_SEEDS):
        raise ValueError('停步來源或種子不符')
    verify(games)
    rng=torch.Generator().manual_seed(seed)
    for c,e in zip(s.fixed('dev'),games,strict=True):
        h=None
        pending=False
        for r,info in zip(e.rows,x.prefixes(c,e),strict=True):
            if not r.active:
                h=None
                pending=False
                continue
            z,value,h=parent(x.features(r.obs),h)
            enabled=explore and not info.reset and (info.context>=0 or pending and r.obs[5]>0)
            scores=explore_logits(z,enabled)
            if enabled and abs(float(scores.softmax(-1)[0])-.5)>1e-6:
                raise ValueError('探索抽樣分布不符')
            expected=int(torch.multinomial(scores.softmax(-1),1,generator=rng))
            if (expected!=r.action or float(value)!=r.value or
                    float(scores.log_softmax(-1)[r.action])!=r.logp):
                raise ValueError('實採、價值或抽樣機率與重演不符')
            pending=enabled and r.action==0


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


# 只在核准的資料集執行一次更新，回傳損失。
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


STOP_SEEDS=tuple(range(58900,58904))
EXPLORE_SEEDS=tuple(range(68900,68904))


# 只取核過的開發局停步段首。將事後標籤和操作前已知情境分開擷取。
def labels(games):
    verify(games)
    samples=[]
    for i,(c,e) in enumerate(zip(s.fixed('dev'),games,strict=True)):
        runs=p.episodes(c,e)
        measures.account(cycles.replay(c,e),runs)
        if not runs:
            continue
        past=x.prefixes(c,e)
        for row in runs:
            j=row['start']
            context=past[j].context
            if context>=0:
                if not e.rows[j].active or e.rows[j].action:
                    raise ValueError('短停標籤未對準策略停步')
                samples.append(dict(game=i,step=j,kind=row['kind'],context=context))
    return samples


# 前兩格只用原分布，後兩格另加開發探索。兩者都不從未知和事件推斷偏好。
def preferences(natural,explored):
    return torch.cat((offsets(natural),offsets(natural+explored)))


# 八批資料各自綁定分布和種子，逐幀核對後才記錄來源和正反樣本。
def stop_data(parent):
    batches=[]
    for explore,seeds in ((False,STOP_SEEDS),(True,EXPLORE_SEEDS)):
        for seed in seeds:
            games=collect(parent,seed,explore=explore)
            recheck(parent,games,seed,explore)
            batches.append(dict(source=old.trace(games,parent,seed),labels=labels(games),explore=explore))
    return batches


# 依序從零額度重算本次方向和停步校正，聯合分布與線上採取的相同。
@torch.no_grad()
def projected(pool,net):
    cash=x.Meter()
    scores,charges=zip(*(x.payment(pool['role'],cash,z,info,net.weight,net.offset)
                         for z,info in zip(pool['z'],pool['evidence'],strict=True)))
    out=torch.stack(scores)
    if pool['role'] in x.CANDIDATES:
        for z,q,fee in zip(pool['z'],out,charges,strict=True):
            x.check_payment(z,q,fee)
    stats=audit(pool['z'],out,pool['evidence'],charges)
    stats['selected']=int((x.pick(pool['z'],out,True)!=pool['z'].argmax(-1)).sum())
    return out,stats


# 各版在同一批父代首選上重建事前特徵，扣款只用於部署分布的離線檢查。
def view(pool,name):
    facts=[x.effective(name,r,a) for r,a in zip(pool['evidence'],pool['negative'].tolist(),strict=True)]
    return dict(pool,evidence=facts,role=name)


# 方向層只用重演確認的原始兩圈證據學習。逐步核對原始與各版實扣的漂移。
def calibrate(net,opt,pool,indices,name,offset):
    if (name not in x.CANDIDATES or torch.count_nonzero(net.weight) or torch.count_nonzero(net.offset)
            or offset.shape!=(4,) or not offset.isfinite().all() or float(offset.abs().max())>x.LIMITS['pause_cap']+1e-6):
        raise ValueError('方向層角色或起點不符')
    base=pool['z']
    previous=base
    paths={'':view(pool,name)}
    if name=='v13_child':
        paths.update(fourteen_=view(pool,'v11_child'),fifteen_=view(pool,'v12_child'))
    last={k:base for k in paths}
    history=[]
    for epoch in range(prior.RULES['epochs']):
        opt.zero_grad(set_to_none=True)
        value=prior.objective(pool,net.weight,indices)
        if not torch.isfinite(value):
            raise old.Drift('校正損失非有限')
        value.backward()
        net.weight.grad=prior.limit_gradient(net.weight.grad)
        before=net.weight.detach().clone()
        opt.step()
        net.offset.copy_(offset*((epoch+1)/prior.RULES['epochs']))
        weight=net.weight.detach()
        scores=raw.correct(base,pool['phi'],weight)
        proposal=prior.compare(previous,scores)
        total=prior.compare(base,scores)
        if (proposal['kl']>prior.RULES['kl'] or total['kl']>prior.RULES['active_kl']
                or float((weight-before).abs().sum())>prior.RULES['step']+1e-6
                or float(weight.abs().sum())>x.LIMITS['total']+1e-6):
            raise old.Drift('原始方向校正超出限制')
        previous=scores
        row=dict(loss=float(value.detach()),raw_step=proposal,raw_total=total)
        for key,path in paths.items():
            adjusted,stats=projected(path,net)
            step=prior.compare(last[key],adjusted)
            if step['kl']>prior.RULES['kl']:
                raise old.Drift(f"實扣策略相對上一步漂移超限，走法 {path['role']}，第 {epoch+1} 步，KL {step['kl']:.8f}")
            row[key+'step']=step
            row[key+'total']=stats
            last[key]=adjusted
        history.append(row)
    return history,last['']
