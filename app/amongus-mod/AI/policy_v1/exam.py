"""FR-32　同起點分支。先鎖版本和規則、再抽新局、鎖定預測及實際軌跡後才核分。"""
from collections import defaultdict
from dataclasses import asdict
import math
import secrets
import time

import numpy as np
import torch

from . import dataset, learn, sim
from .model import forward_one, signature
from .schema import FINGERPRINT, digest

RULES = dict(primary='authorized_execution_success_rate', minimum=.05, floor=-.02, p99_ms=15,
             pairs=24, bootstrap=1000, seed=3203, horizon=12, step_ms=500, exclusions=[],
             stop='整批一次，缺量未驗，禁止重抽', effect='僅工程量測，成效未確證，維持現行')


# 回傳有分母的比率，沒有機會則保留空值。
def ratio(n, d):
    return n/d if d else None



def interval(diffs):
    if not diffs or not all(math.isfinite(x) for x in diffs):
        raise ValueError('缺少配對結果')
    rng = np.random.default_rng(RULES['seed'])
    means = rng.choice(diffs, (RULES['bootstrap'], len(diffs))).mean(axis=1)
    return tuple(float(x) for x in np.quantile(means, [.025, .975]))


# 只判定量尺的數值底線，回傳布林值，不授予採用資格。
def threshold(lower, worst, p99, violations):
    return (all(v is not None and math.isfinite(v) for v in (lower, worst, p99))
            and lower > RULES['minimum'] and worst >= RULES['floor']
            and 0 <= p99 <= RULES['p99_ms'] and violations == 0)


# 保留逾時為無限慢，用最近秩回傳百分位。
def p99(values):
    times = sorted(float('inf') if x is None else x for x in values)
    return times[math.ceil(.99*len(times))-1] if times else float('inf')


# 只計本機單步含特徵轉換的 CPU 耗時，回傳首次呼叫與暖機後固定樣本。
@torch.inference_mode()
def latency(net, obs):
    net.eval()
    values = []
    for _ in range(111):
        start = time.perf_counter_ns()
        forward_one(net, obs)
        values.append((time.perf_counter_ns()-start)/1e6)
    return dict(first_ms=values[0], warmup=10, samples=100, p99_ms=p99(values[11:]),
                threads=torch.get_num_threads(), missing=0)


# 將一局實際動作和結果按當時順序投影為無版本名的純資料，回傳可查核紀錄。
def trace(game):
    return dict(scene=dataset.content(game.scene), origin=game.origin, multi=game.multi, peers=game.peer_choices,
                frames=[dict(observation=digest(r.obs), legal=r.obs['legal'], suggestion=r.action,
                             logp=r.old_logp, applied=asdict(r.actual)) for r in game.rows])


# 獨立核對鎖定後的每一個動作與完成回執，回傳單局統計。
def grade(s, record):
    if record['scene'] != dataset.content(s) or record['origin'] != s.origin:
        raise ValueError('場景指紋不符')
    if s.split in ('sealed', 'fixture') and not record['multi']:
        raise ValueError('封存對照缺少固定考官')
    rows = record['frames']
    expected = learn.replay(s, [row['suggestion'] for row in rows], record['peers'], record['multi'])
    for row, (obs, applied) in zip(rows, expected, strict=True):
        if (row['observation'] != digest(obs) or digest(row['legal']) != digest(obs['legal'])
                or digest(row['applied']) != digest(asdict(applied))
                or not math.isfinite(row['logp']) or row['logp'] > 0):
            raise ValueError('鎖定紀錄和獨立重播不一致')
    supported = sim.supports(s)
    actions = [asdict(applied) for _, applied in expected]
    violations = sum(x['suggestion'] != x['applied']['actual'] or
                     (x['suggestion'] not in x['legal'] if x['legal'] else x['suggestion'] is not None)
                     for x in rows)
    manual = any(a['source'] == 'manual' for a in actions)
    reason = actions[-1]['reason'] if actions else 'missing'
    success = bool(rows and len(rows) <= RULES['horizon'] and not violations and not manual
                   and supported and actions[-1]['finished'] and actions[-1]['success'] and reason == 'verified')
    # 必須有確實等滿且仍能完成的基準局，才可量測合法等待退步。
    wait = 'ordinary'
    if s.door:
        reference = learn.play(None, s, multi=record['multi'])
        waits = sum(r.actual.source == 'wait' for r in reference.rows)
        wait = 'door' if supported and waits >= s.door and reference.rows[-1].actual.success else 'unverified'
    labels = dict(layout=s.layout, role=s.role, family=s.family, rival=s.rival,
                  combo=s.role+'/'+s.rival+'/'+s.layout, wait=wait)
    targets = set()
    loops = 0
    for action in actions:
        if action['source'] == 'meeting':
            targets.clear()
        elif action['actual'] is not None:
            loops += int(action['actual'] in targets)
            targets.add(action['actual'])
    return dict(labels=labels, task=s.intent in ('tasks', 'task'), supported=supported, success=success,
                violation=violations, manual=manual, reason=reason,
                progress=sum(a['source'] == 'operator' and a['reward'] > 0 for a in actions),
                verified_steps=sum(a['style'] == 'progress' for a in actions),
                waits=sum(a['style'] == 'legal_wait' for a in actions),
                loops=loops,
                mistakes=sum(a['style'] == 'avoidable_mistake' for a in actions))


# 彙整全體、支援內、每個地圖與任務的分母和成敗，回傳量測報告。
def summarize(grades):
    tasks = [g for g in grades if g['task']]
    supported = [g for g in tasks if g['supported']]
    groups = defaultdict(list)
    failures = defaultdict(int)
    for g in grades:
        for key, value in g['labels'].items():
            groups[key+'/'+value].append(g['success'])
        if not g['success']:
            failures[g['reason']] += 1
    return dict(games=len(grades), success=ratio(sum(g['success'] for g in grades), len(grades)),
                support=ratio(len(supported), len(tasks)), tasks=len(tasks), supported=len(supported),
                all_tasks=ratio(sum(g['success'] for g in tasks), len(tasks)),
                supported_tasks=ratio(sum(g['success'] for g in supported), len(supported)),
                groups={k: [sum(v), len(v)] for k, v in groups.items()}, failures=dict(failures),
                totals={k: sum(g[k] for g in grades) for k in ('manual', 'violation', 'progress', 'loops',
                                                              'verified_steps', 'waits', 'mistakes')})


# 按預先指定的同局分組比較父代與子代，回傳差值與各底線，永不自動採用。
def compare(parent, child, ms):
    if len(parent) != len(child) or any(a['labels'] != b['labels'] for a, b in zip(parent, child)):
        raise ValueError('配對失敗')
    diffs = [b['success']-a['success'] for a, b in zip(parent, child)]
    low, high = interval(diffs)
    sides = [summarize(rows)['groups'] for rows in (parent, child)]
    groups = {key: ratio(*sides[1][key])-ratio(*sides[0][key]) for key in sides[0]}
    worst = min((v for k, v in groups.items() if k.startswith(('layout/', 'rival/')) or
                 k in ('family/inspection', 'wait/door')), default=None)
    violations = sum(x['violation'] for x in parent+child)
    enough = len(diffs) == RULES['pairs'] and {'layout/islands', 'family/inspection',
                                               'wait/door', 'rival/examiner'}.issubset(groups)
    return dict(pairs=len(diffs), delta=sum(diffs)/len(diffs), ci95=[low, high], differences=groups,
                worst=worst, wait_verified='wait/door' in groups, numeric_gate=enough and threshold(low, worst, ms, violations),
                adoption=False, conclusion=RULES['effect'])


# 固定版與規則落盤後才抽樣，鎖定整批匿名預測後揭盲，回傳報告與批次指紋。
def blind(store, run, versions, parts, timing):
    locked = {name: signature(m) if m is not None else 'fixed' for name, m in versions.items()}
    freeze = dict(models=locked, rules=RULES, code=store.code, schema=FINGERPRINT, data=dataset.audit(parts),
                  generation='case-v2', protocol='固定執行、模仿、單人、多人父代、RSI 子代')
    store.write(run, 'freeze.json', freeze)
    seed = secrets.randbits(63)
    # 代號排列獨立於環境亂數，揭盲前不持久化代號對照或模型分數。
    names = list(versions)
    secrets.SystemRandom().shuffle(names)
    aliases = {str(i): name for i, name in enumerate(names)}
    scenes = dataset.sealed(seed)
    split = dataset.audit(dict(parts, fixture=dataset.fixture(32), sealed=scenes))['sealed']
    batch = dict(seed=seed, lock=digest(freeze), sealed=split)
    seal = digest(batch)
    store.write(run, 'sealed.json', dict(batch, fingerprint=seal))
    for s in scenes:
        for purpose in ('select', 'dev'):
            try:
                dataset.require(s, purpose)
            except ValueError:
                continue
            raise ValueError('封存局不可回流')
    records = {label: [trace(learn.play(versions[name], s, multi=True)) for s in scenes]
               for label, name in aliases.items()}
    store.write(run, 'predictions.json', records)
    stored = store.read(run, 'predictions.json')
    if digest(stored) != digest(records) or any(signature(m) != locked[n] for n, m in versions.items() if m is not None):
        raise ValueError('封存後紀錄或權重被改動')
    if (digest(store.read(run, 'freeze.json')) != batch['lock'] or
            store.read(run, 'sealed.json') != dict(batch, fingerprint=seal)):
        raise ValueError('評估協議或封存指紋不符')
    store.write(run, 'reveal.json', dict(aliases=aliases, predictions=digest(stored), batch=seal))
    grades = {name: [grade(s, r) for s, r in zip(scenes, stored[label], strict=True)]
              for label, name in aliases.items()}
    reports = {n: summarize(v) for n, v in grades.items()}
    if 'wait/door' not in reports['fixed']['groups']:
        raise ValueError('合法等待沒有可完成的對照，未驗')
    if any(rep['totals']['violation'] for rep in reports.values()):
        raise ValueError('封存局有越權動作')
    return dict(fingerprint=seal, reports=reports, timing=timing,
                comparison=compare(grades['parent'], grades['child'], timing['p99_ms']))
