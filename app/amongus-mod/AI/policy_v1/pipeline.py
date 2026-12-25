"""FR-32　一次純合成實驗。每階段留下可獨立核對的輸出。"""
import copy
import random

import numpy as np
import torch

from . import dataset, exam, learn
from .files import Storage
from .model import Policy, forward_one, signature


# 出現任一工程違例立即停止，無回傳，不靠可被最佳化關閉的斷言。
def check(condition, reason):
    if not condition:
        raise ValueError(reason)


# 比對張量和同形容器，回傳位元內容是否完全一致。
def same(a, b):
    if type(a) is not type(b):
        return False
    if isinstance(a, torch.Tensor):
        return torch.equal(a, b)
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, (list, tuple)):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


# 從合成資料建立固定回歸與選模對照，回傳開發成績，不讀封存局。
def fixed_checks(net, parts):
    result = {}
    for split in ('select', 'regression'):
        games = []
        for s in parts[split]:
            dataset.require(s, split)
            g = learn.play(net, s)
            learn.validate(g)
            games.append(exam.grade(s, exam.trace(g)))
        result[split] = exam.summarize(games)
        check(result[split]['totals']['violation'] == 0, '固定對照越權')
    return result


# 用完整亂數狀態決定本批次順序，回傳新採樣的單人 PPO 更新證據。
def next_single(net, opt, step, rng, cases, demos):
    order = list(rng.permutation(len(cases)).tolist())
    random.shuffle(order)
    order = [order[i] for i in torch.randperm(len(order)).tolist()]
    batch = learn.collect(net, [cases[i] for i in order], step, multi=False)
    report = learn.ppo(net, opt, batch, step, demos)
    check(report['start'] != report['end'] and report['actions'], '單人未更新')
    return dict(report, order=order)


# 在另一個輪次續練並核對下一步、優化器和原檔，回傳續練狀態。
def interrupt(store, run, net, opt, step, rng, cases, demos, source):
    record = store.save(run, 'imitation', net, opt, step, rng, source)
    expected = next_single(net, opt, step, rng, cases, demos)
    recovered = Storage(store.root, reopen=True)
    fresh = recovered.run()
    bc, resumed_opt, loaded_step, saved_rng = recovered.restore(run, 'imitation', resume=True)
    frozen = copy.deepcopy(bc).eval()
    replay = next_single(bc, resumed_opt, loaded_step, saved_rng, cases, demos)
    check(step == loaded_step and expected == replay and same(net.state_dict(), bc.state_dict())
          and same(opt.state_dict(), resumed_opt.state_dict()), '中斷續練不等價')
    check(not (run/'run.json').exists() and record == store.read(run, 'imitation.json'),
          '未完輪次被覆寫')
    recovered.write(fresh, 'resume.json', dict(previous=run.name, checkpoint=record, equivalent=True,
                                                original=expected, resumed=replay))
    return fresh, frozen, bc, resumed_opt, loaded_step+learn.SETTINGS['epochs'], saved_rng



@torch.inference_mode()
def rollback(store, previous, parent, scene):
    original = signature(parent)
    try:
        store.restore(previous, 'parent', in_round=True)
    except ValueError as e:
        check('局中' in str(e), '沒有驗到局中拒換')
    else:
        raise ValueError('局中不應換版')
    restored = store.restore(previous, 'parent')[0].eval()
    check(signature(restored) == original, '退版張量不一致')
    left, right = learn.play(parent, scene), learn.play(restored, scene)
    check(left.rows == right.rows, '退版軌跡不同')
    h = h2 = None
    for a, b in zip(left.rows, right.rows, strict=True):
        p, _, h = forward_one(parent, a.obs, h)
        q, _, h2 = forward_one(restored, b.obs, h2)
        check(a.obs['legal'] == b.obs['legal'] and torch.equal(p.softmax(-1), q.softmax(-1)), '權限或分布不同')
    return dict(previous=previous.name, tensor=original, frames=len(left.rows), masks_equal=True,
                probabilities_equal=True, mid_round_rejected=True)


# 執行已另獲授權的限時合成驗證，回傳報告位置與量測，絕不切換正式模型。
def verify(root, budget):
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    cfg = learn.SETTINGS
    random.seed(cfg['seed'])
    torch.manual_seed(cfg['seed'])
    rng = np.random.default_rng(cfg['seed'])
    store = Storage(root)
    interrupted = store.run()
    parts = dataset.partitions()
    dev = parts['dev']
    demos = learn.demonstrations(parts['demo'])
    legacy = {k: {key: val for key, val in d.items() if key != 'observations'}
              for k, d in dataset.legacy().items()}
    store.write(interrupted, 'data.json', dict(compatibility=legacy, split=store.data,
                                             episodes=len(demos), frames=sum(len(g.rows) for g in demos)))
    # 第一次建立網路前契約已落盤。開發段先量一次尚未預熱的推論。
    net = Policy()
    seed_model = signature(net)
    first = exam.latency(net, demos[0].rows[0].obs)
    opt = torch.optim.Adam(net.parameters(), lr=cfg['lr'])
    losses = [learn.optimize(net, opt, learn.imitation(net, demos)) for _ in range(cfg['bc_steps'])]
    with torch.no_grad():
        losses.append(learn.imitation(net, demos).item())
    check(losses[-1] < losses[0] and signature(net) != seed_model, '模仿學習沒有降低受控損失')
    store.write(interrupted, 'bc.json', dict(losses=losses, start=seed_model, end=signature(net)))
    base, bc, net, opt, step, rng = interrupt(store, interrupted, net, opt, cfg['bc_steps'],
                                              rng, dev, demos, seed_model)
    single = copy.deepcopy(net).eval()
    solo = store.save(base, 'single', net, opt, step, rng, signature(bc))
    multi = learn.ppo(net, opt, learn.collect(net, dev, step, bc), step, demos)
    check(multi['start'] != multi['end'] and multi['roles'] == ['crew', 'impostor']
          and multi['pool'] == ['frozen', 'script', 'shared'], '多人覆蓋不足')
    step += cfg['epochs']
    parent = copy.deepcopy(net).eval()
    prior = store.save(base, 'parent', parent, opt, step, rng, signature(single))
    controls = fixed_checks(parent, parts)
    store.write(base, 'multi.json', dict(update=multi, controls=controls))
    store.finish(base, [solo, prior], budget=budget, resumed_from=interrupted.name)
    final = store.run()
    net, opt, step, rng = store.restore(base, 'parent', resume=True)
    target, diagnosis = learn.diagnose(parent, dev, bc)
    check(learn.eligible(diagnosis['cause']), '診斷不允許策略更新')
    # 只增加失誤類的抽樣頻率，固定批量、初態、優化器、超參數及示範約束。
    extra = [s for s in dev if s.intent == target.intent and s.family == target.family]
    focus = [target] + [s for s in extra if s != target]
    mix = list(dev)
    swap = [i for i, s in enumerate(dev) if s not in focus]
    for j, index in enumerate(swap[::3]):
        mix[index] = focus[j % len(focus)]
    check(mix.count(target) > dev.count(target), '抽樣比例未改變')
    store.write(final, 'diagnosis.json', dict(diagnosis=diagnosis, changed='sampling_only',
                                            original=[dataset.content(s) for s in dev],
                                            resampled=[dataset.content(s) for s in mix]))
    update = learn.ppo(net, opt, learn.collect(net, mix, step, bc), step, demos)
    step += cfg['epochs']
    proof = learn.change(parent, net, target, dev, bc)
    check(signature(parent) == prior['meta']['model'], '父代有變動')
    record = store.save(final, 'child', net, opt, step, rng, signature(parent))
    store.write(final, 'rsi.json', dict(update=update, evidence=proof, controls=fixed_checks(net, parts)))
    timing = exam.latency(net, demos[0].rows[0].obs)
    timing['first_process_inference_ms'] = first['first_ms']
    versions = dict(fixed=None, imitation=bc, single=single, parent=parent, child=net)
    blind = exam.blind(store, final, versions, parts, timing)
    store.write(final, 'report.json', blind)
    back = rollback(store, base, parent, target)
    store.write(final, 'rollback.json', back)
    check(store.code == Storage(root, reopen=True).code, '實驗中程式有變動')
    output = store.finish(final, [record], budget=budget, parent=base.name, adopted=False,
                          batch=blind['fingerprint'], rollback=back, evidence=proof)
    return dict(output=output, losses=losses, single_resumed=True, roles=multi['roles'], pool=multi['pool'],
                diagnostic=diagnosis['cause'], controlled=diagnosis['controlled'], evidence=proof,
                comparison=blind['comparison'], timing=timing, rollback=back, adopted=False)
