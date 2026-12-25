"""FR-32　第24期只從新示範與已核對的開發軌跡校正，沿用原示範及 PPO 損失。"""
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
from walk_v20.learn import explore_episode,interact,loss,distance
from walk_v18.escape import preference
from walk_v18.learn import fit
from walk_v20 import learn as previous
from walk_v19.learn import check_extra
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


STOP_SEEDS=tuple(range(59000,59004))
EXPLORE_SEEDS=tuple(range(69000,69004))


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


# 僅對重演通過的原分布開發批計票。教師只在離線對照事前方向時讀取。
def turn_counts(games):
    counts={k:[0,0] for k in x.BANDS}
    for c,e in zip(s.fixed('dev'),games,strict=True):
        if e.origin!=s.source(c):
            raise ValueError('分布來源不符')
        for r,ctx in zip(e.rows,x.contexts(c,e,'time'),strict=True):
            if r.active and (ctx.hint or ctx.follow):
                teacher=r.obs[1]
                if not teacher or not r.obs[0]&(1<<teacher):
                    raise ValueError('移動教師缺漏')
                if ctx.hint:
                    counts[ctx.band][int(ctx.hint!=teacher)]+=1
                if ctx.follow:
                    counts['follow'][int(ctx.follow!=teacher)]+=1
    return counts


# 核對每批凍結的父代、種子與分布。三種情境各自加一平滑，證據不足保留原分布。
def turn_fit(batches):
    totals={k:[0,0] for k in x.BANDS}
    version=None
    for i,(row,seed) in enumerate(zip(batches,(*STOP_SEEDS,*EXPLORE_SEEDS),strict=True)):
        source=row['source']
        if version is None:
            version=source['model']
        if (not version or source['model']!=version or type(source['seed']) is not int
                or source['seed']!=seed or row['explore'] is not (i>=len(STOP_SEEDS))):
            raise ValueError('開發批次不符')
        counts=row['turns']
        if row['explore']:
            if counts is not None:
                raise ValueError('探索不能提供方向票')
            continue
        if type(counts) is not dict or set(counts)!=set(x.BANDS):
            raise ValueError('方向證據不完整')
        for k,pair in counts.items():
            if type(pair) is not list or len(pair)!=2 or any(type(v) is not int or v<0 for v in pair):
                raise ValueError('方向計數無效')
            totals[k][0]+=pair[0]
            totals[k][1]+=pair[1]
    return {k:preference(*v) for k,v in totals.items()},totals


# 八批資料各自綁定分布和種子，逐幀核對後才記錄來源和正反樣本。
def stop_data(parent):
    batches=[]
    for explore,seeds in ((False,STOP_SEEDS),(True,EXPLORE_SEEDS)):
        for seed in seeds:
            games=collect(parent,seed,explore=explore)
            recheck(parent,games,seed,explore)
            batches.append(dict(source=old.trace(games,parent,seed),labels=labels(games),explore=explore,
                                turns=None if explore else turn_counts(games)))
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



# 新移動計費與原延續同樣保留方向時鐘並核對每幀實扣。
def check(data,scores,choices):
    return previous.check(data,scores,[(a,'pace' if '_' in kind and kind.split('_')[0] in x.BANDS else kind,
                                       info,fee) for a,kind,info,fee in choices])


# 和同幀第22期獨立比較停步、遮罩、次選對數比、實扣與保留額。
def check_follow(z,ctx,q,a,kind,fee,old):
    start,action,mode,info,bill=old
    diff=fee.spent-bill.spent
    legal=start>-1e8
    others=legal.clone()
    others[0]=others[a]=False
    changes=(q-start)[others]
    p=start.double().softmax(0)
    r=q.double().softmax(0)
    if (not x.compatible(mode,info) or not ctx.remaining or not ctx.entry
            or not a or not a==action==ctx.follow==int(z.argmax()) or not x.strict(z,a)
            or kind!='follow_'+mode or not torch.isfinite(q).all() or not changes.numel()
            or not torch.equal(legal,q>-1e8) or not torch.equal(q[~legal],start[~legal])
            or not torch.equal(q[:1],start[:1]) or abs(float(p[0]-r[0]))>2e-7
            or float(start[a])<=float(torch.cat((start[:a],start[a+1:])).max())
            or not 0<float(p[a])<float(r[a]) or float(changes.max()-changes.min())>2e-6
            or not 0<diff<=min(x.LIMITS['follow_cost'],x.LIMITS['follow_share']*(bill.left-x.LIMITS['follow_reserve']))
            or not fee.spent<=x.LIMITS['rate'] or not fee.left>=x.LIMITS['follow_reserve']
            or not abs(fee.left+diff-bill.left)<1e-8 or not abs(x.cost(z,q)-fee.spent)<1e-8):
        raise ValueError('移動方向、機率或額度無法重建')


# 每次從零開始。新增調整先驗證同額度的第22期，如有走廊降幅再獨立還原第21期。
@torch.no_grad()
def projected(data,net,name,style,alpha=1.):
    if name!=x.CHILD:
        return previous.projected(data,net,name,x.validate(style),alpha)
    cash=x.Meter()
    reference=x.Meter()
    rows,choices=[],[]
    for z,ctx in zip(data['z'],data['contexts'],strict=True):
        credit,ticks=cash.credit,cash.ticks
        q,a,kind,info,fee=x.adjust(name,z,ctx,net,cash,style,alpha)
        if cash.credit!=fee.left:
            raise ValueError('未寫回實際餘額')
        rows.append(q)
        choices.append((a,kind,info,fee))
        if kind.startswith('follow_'):
            reference.credit,reference.ticks=credit,ticks
            old=x.adjust(x.P22,z,ctx,net,reference,style)
            check_follow(z,ctx,q,a,kind,fee,old)
            if cash.ticks!=reference.ticks:
                raise ValueError('移動偏好干擾了方向時鐘')
            q,a,kind,_,fee=old
        if kind in ('steady','withdraw'):
            reference.credit,reference.ticks=credit,ticks
            if kind=='steady':
                baseline=x.adjust(x.P21,z,ctx,net,reference,style)
                check_extra(z,ctx,q,a,fee,baseline)
            else:
                base,b,_,_,bill=x.adjust(x.BASE,z,ctx,net,reference,style)
                if not ctx.risk or not ctx.opening or not torch.equal(base,q) or (b,bill)!=(a,fee):
                    raise ValueError('撤回短停沒有還原原提案')
            if cash.ticks!=reference.ticks:
                raise ValueError('延續重設了方向時鐘')
    scores=torch.stack(rows)
    return scores,check(data,scores,choices),choices


# 原三版完整重演。第 23 與 24 期各自由第 22 期終點插值，每一步都從零帳重新走。
@torch.inference_mode()
def steps(data,net,style):
    records=previous.steps(data,net,x.validate(style))
    current=projected(data,net,x.P22,style)[0]
    records[x.CHILD]=[]
    n=x.LIMITS['turn_steps']
    for i in range(1,n+1):
        scores,total,_=projected(data,net,x.CHILD,style,i/n)
        step=prior.compare(current,scores)
        if step['kl']>prior.RULES['kl']:
            raise old.Drift('移動校正相鄰漂移超限')
        records[x.CHILD].append(dict(step=step,total=total))
        current=scores
    return records
