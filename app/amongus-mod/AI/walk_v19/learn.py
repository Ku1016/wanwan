"""FR-32　第22期只從新示範與已核對的開發軌跡校正，沿用原示範及 PPO 損失。"""
from dataclasses import replace
import math

import torch
from walk_v4 import learn as old,motion as m
from walk_v5 import learn as prior,escape as raw
from walk_v6 import pauses as p
from walk_v10 import cycles
from walk_v11.learn import offsets
from walk_v13.learn import explore_logits,preferences
from walk_v17 import measures
from walk_v17.learn import calibrate
from walk_v18.learn import explore_episode,interact,loss,distance,fit,check as previous_check
from . import escape as x,scenes as s


# 原分布、額外探索的亂數和來源各自固定。方向校正及 PPO 均不接收探索局。
def collect(net,seed=None,*,explore=False):
    rng=None if seed is None else torch.Generator().manual_seed(seed)
    if explore:
        if seed not in EXPLORE_SEEDS:
            raise ValueError('探索種子未登記')
        return tuple(explore_episode(c,net,rng) for c in s.fixed('dev'))
    if seed in EXPLORE_SEEDS:
        raise ValueError('探索種子不得當作原分布')
    return tuple(interact(c,net,rng) for c in s.fixed('dev'))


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
        for r,info in zip(e.rows,x.prior.prefixes(c,e),strict=True):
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
def samples(games,parent,cue):
    verify(games)
    keys,z,evidence,errors,positive,negative=[],[],[],[],[],[]
    contexts=[]
    for i,(c,e) in enumerate(zip(s.fixed('dev'),games,strict=True)):
        h=None
        for j,(r,ctx) in enumerate(zip(e.rows,x.contexts(c,e,cue),strict=True)):
            info=ctx.info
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
            contexts.append(ctx)
            keys.append((i,j))
            z.append(scores)
            evidence.append(replace(info,reset=info.reset or h is None))
            h=next_h
            positive.append(pos)
            negative.append(r.action)
    pool=dict(keys=keys,contexts=contexts,z=torch.stack(z),errors=errors,evidence=evidence,
              normal=torch.tensor([games[i].rows[j].obs[5]<2 for i,j in keys]),
              positive=torch.tensor(positive),negative=torch.tensor(negative))
    empty=torch.zeros(9,raw.WIDTH)
    pool['phi']=torch.stack([r.raw if r.raw is not None else empty for r in evidence])
    return pool


STOP_SEEDS=tuple(range(58970,58974))
EXPLORE_SEEDS=tuple(range(68970,68974))


# 只取核過的開發局停步段首。將事後標籤和操作前已知情境分開擷取。
def labels(games):
    verify(games)
    samples=[]
    for i,(c,e) in enumerate(zip(s.fixed('dev'),games,strict=True)):
        runs=p.episodes(c,e)
        measures.account(cycles.replay(c,e),runs)
        if not runs:
            continue
        past=x.prior.prefixes(c,e)
        for row in runs:
            j=row['start']
            context=past[j].context
            if context>=0:
                if not e.rows[j].active or e.rows[j].action:
                    raise ValueError('短停標籤未對準策略停步')
                samples.append(dict(game=i,step=j,kind=row['kind'],context=context))
    return samples


# 八批資料各自綁定分布和種子，逐幀核對後才記錄來源和正反樣本。
def stop_data(parent):
    batches=[]
    for explore,seeds in ((False,STOP_SEEDS),(True,EXPLORE_SEEDS)):
        for seed in seeds:
            games=collect(parent,seed,explore=explore)
            recheck(parent,games,seed,explore)
            batches.append(dict(source=old.trace(games,parent,seed),labels=labels(games),explore=explore))
    return batches


# 只用已走過的路徑重建事前觀察。取得同一幀父代分數，核對離線比較的共同來源。
@torch.no_grad()
def path(c,episode,parent,cue):
    h=None
    contexts,base,indices=[],[],[]
    for i,(r,ctx) in enumerate(zip(episode.rows,x.contexts(c,episode,cue),strict=True)):
        if not r.active:
            h=None
            continue
        z,_,h=parent(x.features(r.obs),h)
        contexts.append(ctx)
        base.append(z)
        indices.append(i)
    if not base:
        return None
    return dict(z=torch.stack(base),contexts=contexts,indices=indices,
                normal=torch.tensor([episode.rows[i].obs[5]<2 for i in indices]))



# 沿用舊延續的時序與首選條件，額外的弱停步降幅另按同額度對照核實。
def check(data,scores,choices):
    return previous_check(data,scores,[(a,'pace' if kind=='steady' else kind,info,fee)
                                       for a,kind,info,fee in choices])


# 以同幀起始額度的第21期分布作對照，獨立驗算移動分數、支出和降幅。
def check_extra(z,ctx,q,a,fee,old):
    base,action,kind,info,bill=old
    diff=fee.spent-bill.spent
    drop=float(base.double().softmax(0)[0]-q.double().softmax(0)[0])
    if (not ctx.clear or kind!='pace' or info.pulse>=0 or a!=action or ctx.fresh!=1<<a
            or not torch.equal(q[1:],base[1:]) or not 0<drop<=x.LIMITS['drop']
            or not 0<diff<=x.LIMITS['extra'] or fee.spent>x.LIMITS['rate']
            or fee.left<x.LIMITS['reserve'] or abs(fee.left+diff-bill.left)>1e-8
            or abs(x.cost(z,q)-fee.spent)>1e-8):
        raise ValueError('延續分布、差額或保留額不符')


# 依原始觀察逐幀消費帳目。每次先複製餘額和計時，獨立複核有調整的幀。
@torch.no_grad()
def projected(data,net,name,style,alpha=1.):
    cash=x.Meter()
    reference=x.Meter()
    rows,choices=[],[]
    for z,ctx in zip(data['z'],data['contexts'],strict=True):
        reference.credit,reference.ticks=cash.credit,cash.ticks
        q,a,kind,info,fee=x.adjust(name,z,ctx,net,cash,style,alpha)
        if kind=='steady':
            baseline=x.adjust(x.PREVIOUS,z,ctx,net,reference,style,alpha)
            check_extra(z,ctx,q,a,fee,baseline)
            if cash.ticks!=reference.ticks:
                raise ValueError('延續重設了方向時鐘')
        elif kind=='withdraw':
            base,b,_,_,bill=x.adjust(x.BASE,z,ctx,net,reference,style,alpha)
            if (not ctx.risk or not ctx.opening or not torch.equal(base,q) or
                    (b,bill,reference.ticks)!=(a,fee,cash.ticks)):
                raise ValueError('撤回短停沒有還原原提案')
        rows.append(q)
        choices.append((a,kind,info,fee))
    scores=torch.stack(rows)
    return scores,check(data,scores,choices),choices


# 兩個版本皆從第20期終點出發，各自驗完全部相鄰及累計漂移。
def steps(data,net,style):
    start=projected(data,net,x.BASE,style)[0]
    records={}
    for name,n in ((x.PREVIOUS,x.LIMITS['increments']),(x.CHILD,x.LIMITS['candidate_steps'])):
        current=start
        records[name]=[]
        for i in range(1,n+1):
            scores,total,_=projected(data,net,name,style,i/n)
            step=prior.compare(current,scores)
            if step['kl']>prior.RULES['kl']:
                raise old.Drift('情境校正相鄰漂移超限')
            records[name].append(dict(step=step,total=total))
            current=scores
    return records
