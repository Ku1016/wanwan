"""FR-32　固定導航為拓撲參考，學習版只收局部觀察。"""
from time import perf_counter_ns
import torch

from policy_v1 import exam
from policy_v1.schema import digest
from walk_v3.evaluate import NAMES,RULES,versions,summarize,passes,grade as movement_counts
from . import motion as m,scenes as s


# 所有策略只讀固定路由的當下觀察，分開保存記憶；等待、接管與操作時一併清空。
@torch.no_grad()
def shadow(rows,models):
    votes=[]
    states={}
    peak=0.
    for r in rows:
        if not r.active:
            states.clear()
            continue
        x=m.features(r.obs)
        logits={}
        actions=[r.obs[1]]
        for k in NAMES[1:]:
            z,v,h=models[k](x,states.get(k))
            if not all(t.isfinite().all() for t in (z,v,h)):
                raise ValueError('非有限影子輸出')
            states[k]=h
            logits[k]=z.log_softmax(-1)
            a=int(z.argmax())
            if not r.obs[0] & (1<<a):
                raise ValueError('影子建議越權')
            actions.append(a)
        votes.append(actions)
        p=logits['parent']
        for k in ('control','child'):
            peak=max(peak,float((p.exp()*(p-logits[k])).sum()))
    return votes,peak


# 逐步保存實採及可驗證的觀察、控制與記憶邊界摘要，計分在封存之後進行。
def forecast(scene,models):
    games={k:m.play(scene,models[k]) for k in NAMES}
    votes,peak=shadow(games['fixed'].rows,models)
    prediction=dict(source=s.source(scene),step_ms=m.CONTRACT['ms'],votes=votes,kl=peak,
                    actions={k:[r.action for r in e.rows] for k,e in games.items()},
                    trajectory={k:digest([(r.obs,r.control,r.action,r.reason) for r in e.rows]) for k,e in games.items()})
    return prediction,games


# 只計固定起點觀察到方向選出的耗時。首次指本組未預熱的第一筆，合計使用全部預熱後樣本。
@torch.no_grad()
def timing(cases,nets):
    versions(nets)
    groups={}
    for scene in cases:
        group=groups.setdefault(scene.family,[])
        obs=m.World(scene).observe_local()
        if obs[-1]==0:
            group.append((s.source(scene),obs))
    if not groups or not all(groups.values()):
        raise ValueError('圖族沒有可計時的策略起點')
    overall={name:[] for name in NAMES}
    families={}
    for family,group in groups.items():
        models={}
        for name in NAMES:
            times=[]
            for i in range(111):
                obs=group[i%len(group)][1]
                start=perf_counter_ns()
                m.choose(nets[name],obs)
                times.append((perf_counter_ns()-start)/1e6)
            warm=times[11:]
            overall[name].extend(warm)
            models[name]=dict(first_ms=times[0],p99_ms=exam.p99(warm),samples=len(warm),warmup=10)
        families[family]=dict(sources=[src for src,_ in group],models=models)
    first=next(iter(families.values()))['models']
    total={k:dict(first_ms=first[k]['first_ms'],p99_ms=exam.p99(v),samples=len(v),warmup=10*len(groups))
           for k,v in overall.items()}
    return dict(total=total,families=families)


# 同一批起點各自產生五條分支，不用未採用建議干預別人的觀察。
def predict(cases,models):
    return dict(versions=versions(models),games=[forecast(scene,models)[0] for scene in cases])


# 加計實際遇阻、抵達脫困、單出口撤回及等待誤動，回傳單一版本的完整終局。
def grade(e):
    result=movement_counts(e)
    wrong=sum(r.control=='wait' and r.action!=0 for r in e.rows)
    result.update(obstructed=int(e.obstructed),escaped=int(e.escaped),retreats=e.retreats,
                  dead_end=e.tags.count('dead_end'),wait_moved=wrong)
    result['violations']+=wrong
    return result


# 從原始場景逐步重跑凍結的策略，核對所有建議、控制邊界及實採，再允許計分。
def replay(cases,models,locked,*,seeds=None):
    if not cases or cases[0].split not in ('smoke','regression','held') or cases!=s.batch(cases[0].split,seeds):
        raise ValueError('驗收來源或順序不符')
    identity=versions(models)
    if (set(locked)!={'versions','games'} or identity!=locked['versions'] or len(cases)!=len(locked['games'])):
        raise ValueError('凍結版本或分母被更換')
    rows=[]
    decisions=different=0
    peak=0.
    for scene,record in zip(cases,locked['games'],strict=True):
        expected,games=forecast(scene,models)
        if digest(expected)!=digest(record):
            raise ValueError('分支或影子證據被更動')
        fixed=games['fixed'].rows
        if scene.supported and scene.manual<0 and (not fixed[-1].success or len(fixed)>=m.CONTRACT['steps']):
            raise ValueError('固定基準未在時限內提早抵達')
        votes=expected['votes']
        decisions+=len(votes)
        different+=sum(v[3]!=v[4] for v in votes)
        peak=max(peak,expected['kl'])
        rows.append({k:grade(e) for k,e in games.items()})
    if versions(models)!=identity:
        raise ValueError('重演期間版本改變')
    result=summarize(cases,rows)
    buckets=[result['total'],*(family['models'] for family in result['families'].values())]
    result['fallback']=max(b[k]['fallback'] if b[k]['fallback'] is not None else 1.
                           for b in buckets for k in NAMES)
    result.update(decisions=decisions,different=different,kl=peak,details=rows)
    return result
