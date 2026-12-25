"""FR-32、D-13　第四期唯讀比較。執行本檔僅把未訓練示範的摘要送至標準輸出。"""
from dataclasses import replace
from itertools import product
import json
import math
import sys
import time

if __name__ == '__main__':
    if len(sys.argv) != 1:
        raise SystemExit('只接受內建合成情境，沒有匯入或採用選項。')
    from policy_v1.__main__ import limits
    limits()

import torch
from policy_v1 import dataset, exam, learn, model, schema, sim

SEED = 874
SAMPLES = 100
WARMUP = 10


# 從預檢配方建新局，排除第三期使用的幾何，再以完整模板及內容查重。
def scenes():
    parts = dataset.partitions()
    old = {s.distances for group in parts.values() for s in group}
    old.update(s.distances for s in dataset.fixture(32))
    old.update(dataset.HELD_SHAPES)
    shapes = [d for d in product(range(2, 5), repeat=3) if d not in old]
    batch = []
    for i, s in enumerate(dataset.fixture(SEED)):
        d = shapes[i % len(shapes)]
        key = schema.digest([s.layout, s.family, s.role, s.rival, s.intent, d, s.meeting, s.door])
        batch.append(replace(s, distances=d, template=key))
    dataset.audit(dict(parts, fixture=batch))
    return tuple(batch)


# 初始化兩個獨立的 CPU 示範策略，離開時還原呼叫者的 CPU 亂數狀態。
def probes():
    pair = []
    with torch.random.fork_rng(devices=[]), torch.device('cpu'):
        for seed in (87401, 87402):
            torch.random.default_generator.manual_seed(seed)
            pair.append(model.Policy().eval())
    return tuple(pair)


# 核對兩份策略是否仍是本批起始版本，禁止中途替換或切換訓練模式。
def check_versions(nets, expected):
    if (len(nets) != 2 or any(type(net) is not model.Policy or net.training
                             or any(p.device.type != 'cpu' for p in net.parameters()) for net in nets)
            or tuple(map(model.signature, nets)) != expected):
        raise ValueError('策略版本或執行模式不符')


# 原契約負責逐幀檢查與重設記憶。只回傳合法建議和新記憶，壞分數不改猜別的動作。
@torch.inference_mode()
def suggest(net, obs, hidden):
    scores, value, memory = model.forward_one(net, obs, hidden)
    if not all(torch.isfinite(t).all() for t in (scores, value, memory)):
        raise ValueError('推論出現非有限值')
    if not obs['legal']:
        return None, memory
    action = int(scores.argmax())
    if action not in obs['legal']:
        raise ValueError('建議超出授權遮罩')
    return action, memory


# 只讀固定腳本已走完的可驗整局。兩份記憶共用同一觀察史，回傳逐幀配對，不推進環境。
def predict(game, nets):
    if (game.scene not in scenes() or game.multi is not True
            or any(not row.reliable for row in game.rows)):
        raise ValueError('缺少本批完整觀察或授權')
    learn.validate(game)
    left = right = None
    pairs = []
    for row in game.rows:
        if learn.teacher(row.obs) != row.action:
            raise ValueError('固定基準已改變')
        a, left = suggest(nets[0], row.obs, left)
        b, right = suggest(nets[1], row.obs, right)
        pairs.append((a, b))
    return pairs


# 以最近秩統計百次推論。缺一筆即使分位數有限，也不得標示符合時限。
def metrics(first, samples):
    if len(samples) != SAMPLES or any(v is not None and
            (type(v) not in (int, float) or not math.isfinite(v) or v < 0) for v in [first, *samples]):
        raise ValueError('耗時或樣本數有誤')
    missing = samples.count(None)
    p99 = exam.p99(samples)
    return dict(first=first, warmup=WARMUP, samples=SAMPLES, missing=missing,
                p99=p99 if math.isfinite(p99) else None,
                within=first is not None and missing == 0 and p99 <= exam.RULES['p99_ms'])


# 計算每版首次呼叫及預熱後的單步推論毫秒數。計時不含其他玩家、重播或畫面更新。
@torch.inference_mode()
def latency(net, obs):
    times = []
    for i in range(1 + WARMUP + SAMPLES):
        start = time.perf_counter_ns()
        try:
            model.forward_one(net, obs)
        except TimeoutError as exc:
            if 1 <= i <= WARMUP:
                raise ValueError('預熱未完成') from exc
            times.append(None)
        else:
            times.append((time.perf_counter_ns() - start) / 1e6)
    return metrics(times[0], times[1 + WARMUP:])


# 核實同起點分支的實際動作、外部事件及完成證據，只回傳五個統計欄位。
def outcome(scene, game):
    if game.scene != scene:
        raise ValueError('模擬分支起點不一致')
    learn.validate(game)
    grade = exam.grade(scene, exam.trace(game))
    if grade['violation'] or grade['success'] != (grade['reason'] == 'verified'):
        raise ValueError('實採越權或完成證據不一致')
    return {k: grade[k] for k in ('reason', 'progress', 'waits', 'mistakes', 'violation')}


# 對已備妥的兩份唯讀策略做比較。影子預測和三條可重設的分支只在整局層級合併。
@torch.inference_mode()
def compare(nets, versions, contract):
    if contract != schema.FINGERPRINT or schema.digest(schema.CONTRACT) != contract:
        raise ValueError('觀察契約不符')
    if torch.get_num_threads() != 1:
        raise ValueError('測量限 CPU 單執行緒')
    check_versions(nets, versions)
    cases = scenes()
    games = [learn.play(None, s, multi=True) for s in cases]
    sample = next(row.obs for game in games for row in game.rows if row.obs['legal'])
    timing = {key: latency(net, sample) for key, net in zip(('a', 'b'), nets, strict=True)}
    rows = []
    for scene, fixed in zip(cases, games, strict=True):
        check_versions(nets, versions)
        pairs = predict(fixed, nets)
        check_versions(nets, versions)
        decisions = [(r.action, a, b) for r, (a, b) in zip(fixed.rows, pairs, strict=True) if r.obs['legal']]
        rows.append(dict(role=scene.role, layout=scene.layout, family=scene.family,
                         task=scene.intent in ('task', 'tasks'), supported=sim.supports(scene),
                         frames=len(pairs), decisions=len(decisions),
                         different=sum(a != b for _, a, b in decisions),
                         vsA=sum(a != original for original, a, _ in decisions),
                         vsB=sum(b != original for original, _, b in decisions),
                         fixed=outcome(scene, fixed),
                         a=outcome(scene, learn.play(nets[0], scene, multi=True)),
                         b=outcome(scene, learn.play(nets[1], scene, multi=True))))
    check_versions(nets, versions)
    return dict(schema=contract, batch=schema.digest([dataset.content(s) for s in cases]),
                models=dict(zip(('a', 'b'), versions)), latency=timing, rows=rows)


# 僅此入口可產生未訓練示範快照，回傳不含原始觀察、路徑及權重的純資料。
def demo():
    nets = probes()
    result = compare(nets, tuple(map(model.signature, nets)), schema.FINGERPRINT)
    return dict(format='au-shadow-v1', mode='synthetic_untrained', adopted=False, **result)


if __name__ == '__main__':
    torch.set_num_threads(1)
    print(json.dumps(demo(), allow_nan=False, separators=(',', ':')))
