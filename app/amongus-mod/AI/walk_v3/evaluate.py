"""FR-32　五版同觀察投影、獨立分支重演與固定導航差距。"""
from collections import Counter
from time import perf_counter_ns
import math
import torch

from policy_v1 import exam
from policy_v1.schema import digest
from policy_v1.model import signature
from walk_v2 import motion as m
from . import diagnose as d, scenes as s

NAMES=('fixed','imitation','parent','control','child')
RULES=dict(pairs=96,seeds=4,bootstrap=1000,bootstrap_seed=exam.RULES['seed'],
           primary='child-control',minimum=.05,floor=-.02,p99=15.,kl=.05,fallback=.05,adoption=False)


# 指紋按明示角色綁定，不能靠 JSON 欄位順序辨認版本。
def versions(models):
    if (set(models)!=set(NAMES) or models['fixed'] is not None
            or any(models[k] is None for k in NAMES[1:])):
        raise ValueError('五個對照版本缺漏或混用')
    return {k:'fixed' if k=='fixed' else signature(models[k]) for k in NAMES}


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
    games={k:d.play(scene,models[k]) for k in NAMES}
    votes,peak=shadow(games['fixed'].rows,models)
    prediction=dict(source=s.source(scene),votes=votes,kl=peak,
                    actions={k:[r.action for r in e.rows] for k,e in games.items()},
                    trajectory={k:digest([(r.obs,r.control,r.action) for r in e.rows]) for k,e in games.items()})
    return prediction,games


# 只計固定起點觀察到方向選出的耗時。首次指本組未預熱的第一筆，合計使用全部預熱後樣本。
@torch.no_grad()
def timing(cases,nets):
    versions(nets)
    groups={}
    for scene in cases:
        group=groups.setdefault(scene.family,[])
        obs=m.World(scene).observe()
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


# 由完整實採分開統計越權、短停、等待、閉環和導航接管。
def grade(e):
    rows=e.rows
    if not rows or not rows[-1].reason:
        raise ValueError('未終局')
    return dict(arrived=int(rows[-1].success),reason=rows[-1].reason,steps=len(rows),
                eligible=sum(r.active or r.control=='navigation' for r in rows),
                navigation=sum(r.control=='navigation' for r in rows),
                wait=sum(r.control=='wait' for r in rows),
                pause=e.tags.count('pause'),loop=e.tags.count('loop'),stall=e.tags.count('stall'),
                violations=sum(not (r.obs[0] & (1<<r.action)) for r in rows if r.control!='navigation'))


# 各圖族使用原始整局分母；備援分母僅含可由策略決定的幀及其代步。
def group(rows):
    result={}
    for k in NAMES:
        games=[r[k] for r in rows]
        data={col:sum(x[col] for x in games) for col in games[0] if col!='reason'}
        data['reasons']=dict(Counter(x['reason'] for x in games))
        data['fallback']=data['navigation']/data['eligible'] if data['eligible'] else None
        result[k]=data
    return dict(n=len(rows),models=result)


# 配對差為子代減等量對照，另計子代與父代的差距，不以各自百分比相減取代逐局重抽。
def summarize(cases,rows):
    if (not cases or len(cases)!=len(rows) or len(set(map(s.span,cases)))!=len(cases) or
            any(set(r)!=set(NAMES) for r in rows) or exam.RULES['bootstrap']!=RULES['bootstrap']):
        raise ValueError('配對、幾何或量尺不符')
    n=len(cases)
    total=group(rows)
    families={f:group([r for c,r in zip(cases,rows,strict=True) if c.family==f])
              for f in sorted({c.family for c in cases})}
    buckets=[total,*families.values()]
    diffs=[g['child']['arrived']-g['control']['arrived'] for g in rows]
    counts={k:total['models'][k]['arrived'] for k in NAMES}
    vs_parent=(counts['child']-counts['parent'])/n
    return dict(n=n,supported=sum(x.supported for x in cases),total=total['models'],families=families,
                primary=sum(diffs)/n,ci95=list(exam.interval(diffs)),vs_parent=vs_parent,
                closer_than_parent=vs_parent>0,
                gap={k:(counts['fixed']-counts[k])/n for k in NAMES},
                worst=min((b['models']['child']['arrived']-b['models'][k]['arrived'])/b['n']
                          for b in buckets for k in ('parent','control')),
                fallback=max((b['models'][k]['fallback'] if b['models'][k]['fallback'] is not None else 1.)
                             for b in buckets for k in ('control','child')),
                violations=sum(x['violations'] for x in total['models'].values()))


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
        votes=expected['votes']
        decisions+=len(votes)
        different+=sum(v[3]!=v[4] for v in votes)
        peak=max(peak,expected['kl'])
        rows.append({k:grade(e) for k,e in games.items()})
    if versions(models)!=identity:
        raise ValueError('重演期間版本改變')
    result=summarize(cases,rows)
    result.update(decisions=decisions,different=different,kl=peak,details=rows)
    return result


# 僅判斷預註冊的工程門檻。即使全部達到，也沒有部署或自動採用的權限。
def passes(*,lower,worst,violations,p99,fallback,kl,pairs,focus,vs_parent):
    return (all(type(v) in (float,int) and math.isfinite(v)
                for v in (lower,worst,violations,p99,fallback,kl,pairs,vs_parent))
            and pairs==RULES['pairs'] and focus is True and vs_parent>0
            and lower>RULES['minimum'] and worst>=RULES['floor'] and violations==0
            and 0<=p99<=RULES['p99'] and 0<=kl<=RULES['kl'] and 0<=fallback<=RULES['fallback'])
