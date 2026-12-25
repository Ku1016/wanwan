"""FR-32、D-13　純功能回歸。只算前後向，不執行優化器更新。"""
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import unittest

import torch
from . import schema, dataset, sim, learn, exam, files
from .model import Policy, masked_kl, unroll, forward_one

torch.set_num_threads(1)


class Contracts(unittest.TestCase):
    # FR-32 核對舊三題的已知事實與缺值，無回傳。
    def test_replay(self):
        old = dataset.legacy()
        self.assertEqual(set(old), {'kill', 'door', 'task'})
        self.assertEqual(old['kill']['branch'], 'depart')
        self.assertEqual(old['door']['wait_ms'], 3000)
        self.assertEqual(old['task']['steps'], 1)
        self.assertTrue(old['task']['locked'])
        for facts in old.values():
            self.assertFalse(facts['trainable'])
            self.assertIsNone(facts['y'])
        rows = dataset.events()['kill']
        self.assertEqual(dataset.adapt(rows), dataset.adapt([rows[0], *rows]))
        for bad in [[rows[0], dict(rows[0], at=1), *rows[1:]], rows[1:],
                    [rows[0], dict(rows[1], round=2), *rows[2:]],
                    [dict(rows[0], private=True), *rows[1:]]]:
            with self.assertRaises(ValueError):
                dataset.adapt(bad)

    # FR-32 驗證正規化、整局及來源隔離和封存拒收，無回傳。
    def test_split(self):
        parts = dataset.partitions()
        dataset.audit(parts)
        demo = parts['demo'][0]
        for dup in [demo, replace(demo, seed=999, origin='new', template='relabel'),
                    replace(parts['select'][0], origin=demo.origin),
                    replace(parts['select'][0], template=demo.template)]:
            with self.assertRaises(ValueError):
                dataset.audit(dict(parts, select=[dup]))
        for bad in [replace(demo, split='sealed'), replace(demo, source=None),
                    replace(demo, intent=None), replace(demo, rival='examiner')]:
            with self.assertRaises(ValueError):
                dataset.require(bad, 'demo')
        held = dataset.fixture(923)
        self.assertEqual(len(held), 24)
        dataset.audit(dict(parts, fixture=held))
        for purpose in ('demo', 'dev', 'select'):
            with self.assertRaises(ValueError):
                dataset.require(replace(held[0], split=purpose), purpose)

    # FR-32 超量、越界與無效數字不得被悄悄改為合法目標，無回傳。
    def test_schema(self):
        obs = sim.World(dataset.case()).observe()
        for key, (limit, width) in {'entity': (16, 12), 'node': (32, 10),
                                   'edge': (64, 10), 'ui': (16, 8)}.items():
            self.assertEqual(schema.pack(obs)[key].shape, (limit, width))
            with self.assertRaisesRegex(ValueError, 'unsupported'):
                schema.pack(dict(obs, **{key: [[0]*width]*(limit+1)}))
        for val in (float('nan'), float('inf'), 999):
            with self.assertRaises(ValueError):
                schema.pack(dict(obs, local=[val, *obs['local'][1:]]))
        with self.assertRaises(ValueError):
            schema.pack(dict(obs, secret=1))
        with self.assertRaises(ValueError):
            schema.pack(dict(obs, legal=[31]))
        with self.assertRaises(ValueError):
            schema.pack(dict(obs, edge=[[0, 31, *obs['edge'][0][2:]]]))

    # FR-32 遮蔽前置、軌跡斷開及相對幾何檢查，無回傳。
    def test_visible_only(self):
        w = sim.World(dataset.case())
        w.actors = [sim.Actor(4, (1, 0), 2), sim.Actor(7, (0, 1), 2),
                    sim.Actor(9, (9, 8), 1), sim.Actor(8, (-1, 0), 3, hidden=True),
                    sim.Actor(6, (0, 2), 1, vent=True)]
        w.door_at = (8, 0)
        w.follow = 9
        net = Policy().eval()
        a = w.observe()
        self.assertEqual(len(a['entity']), 2)
        self.assertNotEqual(a['entity'][0], a['entity'][1])
        self.assertEqual(a['local'][schema.LOCAL.index('target_visible')], 0)
        w.actors[0].identity, w.actors[1].identity = 7, 4
        w.actors[2].pos = (20, -9)
        w.door_until = 8
        b = w.observe()
        self.assertEqual(a, b)
        self.assertTrue(torch.equal(forward_one(net, a)[0], forward_one(net, b)[0]))
        w.actors[0].occluded = True
        self.assertEqual(len(w.observe()['entity']), 1)
        w.actors[0].occluded = False
        self.assertNotEqual(w.observe()['entity'], a['entity'])
        cases = [sim.World(dataset.case(), offset=x).observe() for x in (0, 100)]
        self.assertEqual(*cases)

    # FR-32 真正分支、地圖機制、單目標及停等，無回傳。
    def test_world(self):
        s = dataset.case()
        w = sim.World(s)
        other = copy.deepcopy(w)
        self.assertEqual(w.observe(), other.observe())
        left, right = w.observe()['legal'][:2]
        w.step(left)
        other.step(right)
        self.assertNotEqual(w.pos, other.pos)
        w.reset()
        self.assertEqual(w.observe(), sim.World(s).observe())
        single = sim.World(replace(s, intent='task'))
        self.assertEqual(single.observe()['legal'], [1])
        with self.assertRaises(ValueError):
            single.step(2)
        resumed = sim.World(replace(s, intent='task', meeting=2))
        for a in (1, None, None, 1, None):
            result = resumed.step(a)
        self.assertTrue(result.success)
        lock = sim.World(s)
        lock.door_until = 6
        for _ in range(6):
            self.assertEqual(lock.observe()['legal'], [])
            step = lock.step(None)
            self.assertEqual((step.style, step.reward, lock.pos), ('legal_wait', 0, (0, 0)))
        self.assertTrue(lock.observe()['legal'])
        self.assertEqual(sim.style(False, False, False, False), 'unknown')
        self.assertEqual(sim.style(True, False, False, False), 'harmless_style')
        self.assertEqual(lock.credit(('same',), 1), 1)
        self.assertEqual(lock.credit(('same',), 1), 0)
        lock.edges.append((0, 88, sim.ZIP))
        with self.assertRaisesRegex(ValueError, 'unsupported_edge'):
            lock.observe()
        self.assertFalse(sim.World(replace(s, family='unknown')).observe()['legal'])
        for scene in dataset.fixture(5):
            env = sim.World(scene)
            obs = env.observe()
            schema.pack(obs)
            self.assertNotIn(env.island, obs['legal'])
        graph = sim.World(replace(s, layout='islands')).observe()
        self.assertGreaterEqual(sum(edge[2] == sim.PLATFORM for edge in graph['edge']), 3)
        self.assertTrue(any(edge[2] == sim.ZIP for edge in graph['edge']))

    # FR-32、D-13 確認、同代衝突、有效時間與一次性消費，無回傳。
    def test_confirmation(self):
        for slow in (0, 5000, 15000, None):
            token = sim.Confirmation(press=0, death=500, done_at=510, ready_at=540, then='none', planner_ms=slow)
            self.assertEqual(token.take(2499, 2349), 'depart')
            self.assertIsNone(token.take(2499, 2349))
        for bad in (dict(death=501), dict(death=-1), dict(done=False), dict(protected=True),
                    dict(reserved=True), dict(authorized=False), dict(cancel=True), dict(stopped=True),
                    dict(alive=False), dict(meeting=True), dict(manual=True), dict(same_goal=False),
                    dict(same_target=False), dict(movable=False), dict(pending=True)):
            bad = dict(press=0, death=100, done_at=510, ready_at=510, then='none') | bad
            self.assertIsNone(sim.Confirmation(**bad).take(510, 510))
        token = sim.Confirmation(press=0, death=100, done_at=110, ready_at=140, then='none')
        self.assertIsNone(token.take(2100, 2100))
        self.assertIsNone(token.take(300, 149))
        then = sim.Confirmation(press=0, death=100, done_at=110, ready_at=140, then='go', room=3)
        self.assertIsNone(then.take(140, 140, 'depart'))
        self.assertIsNone(then.take(140, 140, 'go', 4))
        self.assertEqual(then.take(140, 140, 'go', 3), 'go')
        self.assertTrue(sim.departure(100, 4))
        self.assertIsNone(sim.departure(5999, 3))
        self.assertTrue(sim.departure(6000, 3))
        self.assertFalse(sim.departure(6000, 2.99))


class Learning(unittest.TestCase):
    # 每例固定初始網路和合成輸入，無回傳。
    def setUp(self):
        torch.manual_seed(32)
        self.net = Policy()
        self.obs = sim.World(dataset.case()).observe()

    # FR-32 驗證軸序、全空集合、手勢預留和無權限不抽樣，無回傳。
    def test_model(self):
        a, b = self.obs, sim.World(dataset.case(), mirror=True).observe()
        rows = [schema.pack(x) for x in [a, b]]
        batch = {k: torch.stack([r[k] for r in rows]) for k in rows[0]}
        logits, value, state, ui = self.net(batch)
        for i, item in enumerate([a, b]):
            lp, v, h = forward_one(self.net, item)
            torch.testing.assert_close(lp, logits[i], atol=1e-6, rtol=0)
            torch.testing.assert_close(h, state[:, i:i+1], atol=1e-6, rtol=0)
        self.assertEqual(ui.abs().sum().item(), 0)
        a = dict(a, ui=[[0.25, 0.5, 0.2, 0.2, 0, 0, 1, 1]])
        sample = {k: x[None] for k, x in schema.pack(a, gestures=True).items()}
        ui = self.net(sample)[3]
        self.assertTrue(torch.isfinite(ui).all())
        ui.sum().backward()
        self.assertGreater(self.net.gesture.weight.grad.abs().sum().item(), 0)
        self.assertEqual(masked_kl(torch.ones(2), torch.zeros(2), torch.tensor([False, True])).item(), 0)
        self.assertIsNone(learn.choose(self.net, dict(b, legal=[]), None, None)[0])

    # FR-32 驗證純接管及兩側切斷、回傳與前段重建，無回傳。
    def test_boundaries(self):
        x = [self.obs]+[dict(self.obs, reset=None) for _ in range(21)]
        control = [True]+[False]*20+[True]
        seq = unroll(self.net, x, control)
        # 輸入與輸出兩端都須斷開。先以同控制權的正對照排除測量失靈。
        whole = unroll(self.net, x[:2], [True, True])
        grad, = torch.autograd.grad(whole[1][0][1], whole[0][2])
        self.assertGreater(grad.abs().sum().item(), 0)
        for i in (1, 21):
            grad, = torch.autograd.grad(seq[i][0][1], seq[i-1][2], allow_unused=True, retain_graph=True)
            self.assertIsNone(grad)
        seq[0][2].retain_grad()
        seq[-1][0][1].backward()
        self.assertIsNone(seq[0][2].grad)
        self.assertGreater(sum(p.grad.abs().sum().item() for p in self.net.parameters() if p.grad is not None), 0)
        self.assertTrue(torch.equal(seq[-1][0], unroll(self.net, x, control, burn=21)[0][0]))
        for cut in (0, 5, 10):
            before = unroll(self.net, x[:cut+1], control[:cut+1])
            self.assertTrue(torch.equal(before[-1][0], seq[cut][0]))
        for why in sim.RESETS:
            tail = dict(self.obs, reset=why)
            self.assertTrue(torch.equal(unroll(self.net, [self.obs, tail], [True]*2)[1][0],
                                        forward_one(self.net, tail)[0]))
        adv = learn.advantages([1.0]+[3.0]*20+[100.0], [0.0]*22, control, [False]*21+[True], [True]*22)
        self.assertEqual((adv[0], sum(adv[1:-1]), adv[-1]), (1, 0, 100))
        for terminal, reliable, expected in [(True, True, 0), (False, False, 0), (False, True, .99)]:
            self.assertAlmostEqual(learn.advantages([0], [0], [True], [terminal], [reliable], 1)[0], expected)
        for valid in ([False]*20, control):
            self.net.zero_grad()
            entries = [learn.Row(x[i], 1 if c else None, 0., 0., 1., False, True) for i, c in enumerate(valid)]
            learn.loss(self.net, entries).backward()
            n = sum(p.grad.abs().sum().item() for p in self.net.parameters() if p.grad is not None)
            self.assertEqual(n > 0, any(valid))

    # FR-32 驗證翻轉勝負、多人互動與批次拒絕，無回傳。
    def test_ppo(self):
        case = dataset.partitions()['dev'][0]
        batch = learn.collect(self.net, [case], 0, self.net)
        episode = batch.games[0]
        self.assertTrue(any(r.action is not None for r in episode.rows))
        gradients = []
        for flag in (True, False):
            episode.win = flag
            self.net.zero_grad()
            loss = learn.loss(self.net, episode.rows)
            loss.backward()
            gradients.append(torch.cat([loss.detach().view(-1)]+[p.grad.flatten() for p in self.net.parameters() if p.grad is not None]))
        self.assertTrue(torch.equal(*gradients))
        with self.assertRaises(ValueError):
            batch.consume(Policy(), 0)
        with self.assertRaises(ValueError):
            batch.consume(self.net, 1)
        batch.consume(self.net, 0)
        with self.assertRaises(ValueError):
            batch.consume(self.net, 0)
        for cause in sim.NON_POLICY:
            self.assertFalse(learn.eligible(cause))
        self.assertFalse(learn.eligible('unknown'))
        self.assertTrue(learn.eligible('policy_mistake'))
        with self.assertRaisesRegex(ValueError, 'kl'):
            learn.check_kl(.051)

    # FR-32 驗證封存統計、正反例、資料不足與退步，無回傳。
    def test_exam(self):
        self.assertEqual(exam.interval([1]*24), (1., 1.))
        self.assertEqual(exam.p99([1]*98+[None, None]), float('inf'))
        self.assertEqual(exam.interval([-1]*24), (-1., -1.))
        for good, low, worst, p99, violations in [
                (True,.06,-.02,15,0), (False,.05,0,0,0), (False,.06,-.021,1,0),
                (False,.1,0,500,0), (False,.2,0,float('inf'),0), (False,.2,0,1,1)]:
            self.assertEqual(exam.threshold(low, worst, p99, violations), good)
        self.assertIsNone(exam.ratio(0, 0))

    # FR-32 驗證隔離根、不可覆寫、不完整輪次與錯版拒收，無回傳。
    def test_protection(self):
        for root in (Path.cwd(), Path.cwd().parent, Path('relative')):
            with self.assertRaises(ValueError):
                files.Storage(root)
        with TemporaryDirectory(prefix='policy-v1-') as folder:
            store = files.Storage(Path(folder))
            a, b = store.run(), store.run()
            self.assertNotEqual(a, b)
            store.write(a, 'proof.json', {'x': 0})
            with self.assertRaises(FileExistsError):
                store.write(a, 'proof.json', {})
            with self.assertRaises(ValueError):
                store.write(a, '../other', {})
            with self.assertRaises(ValueError):
                store.restore(a, 'parent')
            self.assertFalse((a/'run.json').exists())
            self.assertFalse((b/'run.json').exists())

    # FR-32 模擬器在固定考官、未知圖和接管下仍以實際結果計分，無回傳。
    def test_endpoints(self):
        sealed = dataset.fixture(937)
        for s in sealed:
            with self.assertRaises(ValueError):
                learn.collect(self.net, [s], 0, self.net)
        paired = [exam.grade(s, exam.trace(learn.play(self.net, s, multi=True))) for s in sealed]
        self.assertLess(exam.summarize(paired)['support'], 1)
        good = [dict(g, success=True) for g in paired]
        bad = [dict(g, success=False) for g in paired]
        self.assertTrue(exam.compare(bad, good, 1)['numeric_gate'])
        self.assertFalse(exam.compare(good, bad, 1)['numeric_gate'])
        self.assertFalse(exam.compare(bad, good, 500)['numeric_gate'])
        self.assertFalse(exam.compare(bad, good, 1)['adoption'])
        s = dataset.case(1)
        a = learn.play(self.net, s, multi=True, frozen=self.net)
        self.assertTrue(a.peer_choices)
        self.assertTrue(any(r.actual.source == 'meeting' for r in a.rows))
        self.assertTrue(any(r.obs['reset'] == 'resume' for r in a.rows))
        event = sim.World(replace(s, layout='unmapped'))
        event.manual = True
        self.assertEqual(event.step(None).reason, 'manual')

    # FR-32 用未更新的暫存網路驗證安全載入、鎖定、錯版與受損拒收，無回傳。
    def test_checkpoint(self):
        import numpy as np
        with TemporaryDirectory(prefix='policy-v1-') as folder:
            store = files.Storage(Path(folder))
            a = store.run()
            opt = torch.optim.Adam(self.net.parameters(), lr=learn.SETTINGS['lr'])
            ref = store.save(a, 'anchor', self.net, opt, 0, np.random.default_rng(32), '0'*64)
            restored, _, step, _ = store.restore(a, 'anchor', resume=True)
            self.assertEqual(step, 0)
            self.assertEqual(files.signature(restored), files.signature(self.net))
            with self.assertRaises(ValueError):
                store.restore(a, 'anchor')
            store.finish(a, [ref])
            with self.assertRaises(ValueError):
                store.restore(a, 'anchor', in_round=True)
            self.assertEqual(files.signature(store.restore(a, 'anchor')[0]), files.signature(self.net))
            with self.assertRaises(ValueError):
                store.save(a, 'copy', self.net, opt, 0, np.random.default_rng(), '0'*64)
            with self.assertRaises(ValueError):
                files.tensor(torch.tensor([float('nan')]), torch.ones(1))
            with self.assertRaises(ValueError):
                files.tensor(torch.zeros(3), torch.ones(1))
            b = store.run()
            store.write(b, 'broken.json', dict(ref, meta=dict(ref['meta'], spec={})))
            with self.assertRaisesRegex(ValueError, '不相容'):
                store.restore(b, 'broken', resume=True)
            (a/'anchor.pt').write_bytes(b'broken')
            with self.assertRaisesRegex(ValueError, '損毀'):
                store.restore(a, 'anchor')

class Review(unittest.TestCase):
    # FR-32 從環境入口驗缺證、授權時間、明示房間和接續優先序，無回傳。
    def test_entry(self):
        scene = dataset.case(3)
        self.assertFalse(sim.World(scene).observe()['legal'])
        for slow in (0, 5000, 15000, None):
            receipt = sim.Confirmation(press=0, death=500, done_at=510, ready_at=540, observed=550,
                                       grant_at=560, then='none', branch='depart', planner_ms=slow)
            world = sim.World(scene, confirmation=receipt)
            self.assertEqual(world.observe()['legal'], [1, 2, 3])
            self.assertFalse(sim.World(scene, confirmation=receipt).observe()['legal'])
        branch = sim.Confirmation(press=0, death=100, done_at=110, ready_at=140, observed=150,
                                  grant_at=160, then='go', branch='go', room=3, destination=3)
        world = sim.World(scene, confirmation=branch)
        self.assertEqual(world.observe()['legal'], [3])
        with self.assertRaises(ValueError):
            world.step(1)
        for index in range(4):
            result = world.step(3 if index == 0 else None)
        self.assertTrue(result.success)
        for bad in (dict(death=501), dict(pending=True), dict(then='go', room=4),
                    dict(observed=200, grant_at=351), dict(grant_at=2100), dict(done=False),
                    dict(then='go', room=3, branch='depart'), dict(ready_at=400, grant_at=399),
                    dict(then='vent'), dict(reserved=True), dict(then='go', room=2, destination=3)):
            bad = dict(press=0, death=100, done_at=110, ready_at=140, observed=150, grant_at=160,
                       then='none', branch='depart') | bad
            self.assertFalse(sim.World(scene, confirmation=sim.Confirmation(**bad)).observe()['legal'])
        self.assertFalse(sim.World(replace(scene, layout='unmapped')).observe()['legal'])

    # FR-32 固定導航和操作器的完成回執應改變對應建議的優勢，接管後不可倒灌。
    def test_credit(self):
        scene = dataset.case(3)
        games = [learn.play(None, scene, first=i) for i in (2, 3)]
        fail, ok = games
        self.assertFalse(fail.rows[-1].actual.success)
        self.assertTrue(ok.rows[-1].actual.success)
        adv_bad, adv_ok = [learn.policy_advantages(g.rows) for g in games]
        self.assertGreater(adv_ok[0], adv_bad[0])
        self.assertGreater(adv_ok[0], .5)
        self.assertEqual(sum(adv_ok[1:]), 0)
        task = learn.play(None, dataset.case())
        self.assertTrue(task.rows[-1].actual.success)
        at = max(i for i, r in enumerate(task.rows) if r.action is not None)
        self.assertGreater(learn.policy_advantages(task.rows)[at], .5)
        cut = list(ok.rows)
        cut[1] = replace(cut[1], actual=replace(cut[1].actual, source='manual'))
        self.assertAlmostEqual(learn.policy_advantages(cut)[0], cut[0].reward)

    # FR-32 換來源、偽造實採、故障與可靠性缺口須在進訓和診斷之前排除，無回傳。
    def test_evidence(self):
        sample = learn.play(None, dataset.case(0, 'regression'))
        with self.assertRaises(ValueError):
            learn.validate(replace(sample, scene=dataset.case(0, 'demo')))
        one = sample.rows[0]
        fake = replace(one, reward=999, actual=replace(one.actual, reward=999, movement=(7, 7)))
        with self.assertRaises(ValueError):
            learn.validate(replace(sample, rows=[fake, *sample.rows[1:]]))
        bad, ok = [learn.play(None, dataset.case(3), first=i) for i in (2, 3)]
        self.assertEqual(learn.classify(bad, ok), 'policy_mistake')
        for g in (bad, ok):
            row = g.rows[1]
            for altered in [replace(row, reliable=False),
                            replace(row, actual=replace(row.actual, source='manual'))]:
                damaged = replace(g, rows=[g.rows[0], altered, *g.rows[2:]])
                pair = (damaged, ok) if g is bad else (bad, damaged)
                self.assertFalse(learn.eligible(learn.classify(*pair)))

    # FR-32 預檢與正式模板用不同幾何，驗證不因換號或換種子重疊，無回傳。
    def test_templates(self):
        fixture = dataset.fixture(13)
        self.assertEqual(len(fixture), 24)
        self.assertTrue(all(min(s.distances) >= 2 for s in fixture))
        self.assertGreaterEqual(len(dataset.HELD_SHAPES), 24)
        self.assertTrue(all(min(d) == 1 for d in dataset.HELD_SHAPES))
        self.assertFalse({s.distances for s in fixture}.intersection(dataset.HELD_SHAPES))
        self.assertFalse({s.distances for s in dataset.partitions()['dev']}.intersection(dataset.HELD_SHAPES))

    # FR-32 從已鎖定起點獨立驗整局，截尾、聯合竄改與刪改他人動作一律拒收。
    def test_score(self):
        s = dataset.case()
        record = exam.trace(learn.play(None, s))
        self.assertTrue(exam.grade(s, record)['success'])
        with self.assertRaises(ValueError):
            exam.grade(s, dict(record, frames=record['frames'][-1:]))
        bad = copy.deepcopy(record)
        bad['frames'][0].update(suggestion=4, legal=[4])
        bad['frames'][0]['applied']['actual'] = 4
        with self.assertRaises(ValueError):
            exam.grade(s, bad)
        fixture = dataset.fixture(19)
        waits = [x for x in fixture if x.door]
        self.assertGreaterEqual(len(waits), 4)
        for scene in waits:
            r = exam.trace(learn.play(None, scene, multi=True))
            self.assertTrue(exam.grade(scene, r)['success'])
            self.assertGreaterEqual(exam.grade(scene, r)['waits'], 6)
            with self.assertRaises(ValueError):
                exam.grade(scene, dict(r, peers=[]))
        games = [exam.grade(x, exam.trace(learn.play(None, x, multi=True))) for x in fixture]
        no_wait = [dict(g, labels=dict(g['labels'], wait='unverified')) for g in games]
        self.assertFalse(exam.compare([dict(g, success=False) for g in no_wait],
                                      [dict(g, success=True) for g in no_wait], 1)['numeric_gate'])

    # FR-32 完成清單即使是續練也不可跳過，確認在讀張量前攔下衝突，無回傳。
    def test_completed(self):
        from unittest.mock import patch
        with TemporaryDirectory(prefix='policy-v1-') as folder:
            store = files.Storage(Path(folder))
            run = store.run()
            store.write(run, 'parent.json', {'meta': {}})
            files.safe_write.finish(str(run), kind='policy-v1', saved=True, checkpoints={'parent': 'conflict'})
            for resume in (True, False):
                with patch('torch.load', side_effect=AssertionError('先查清單')):
                    with self.assertRaisesRegex(ValueError, '清單不符'):
                        store.restore(run, 'parent', resume=resume)

    # FR-32 同時比對兩個目標的折扣報酬、分支可靠性與多人整局重演，無回傳。
    def test_replayed_outcomes(self):
        cases = dataset.partitions()['dev']
        net = Policy()
        batch = learn.collect(net, cases, 3, net)
        for episode in batch.games:
            learn.validate(episode)
            rows = [replace(row, value=0.) for row in episode.rows]
            before = learn.policy_advantages(rows)
            no_operator = [replace(r, reward=0.) if r.action is None else r for r in rows]
            if episode.rows[-1].actual.success:
                self.assertNotEqual(before, learn.policy_advantages(no_operator))
        game = batch.games[0]
        game.rows[0] = replace(game.rows[0], old_logp=-17.)
        with self.assertRaises(ValueError):
            batch.consume(net, 3)
        for s in cases:
            if s.intent == 'depart':
                self.assertFalse(learn.start(replace(s, receipt=None)).observe()['legal'])
                with self.assertRaises(ValueError):
                    dataset.require(replace(s, receipt=None), 'dev')
                changed = replace(s.receipt, planner_ms=9999)
                self.assertEqual(learn.start(s).observe(), learn.start(replace(s, receipt=changed)).observe())

    # FR-32 不允許把故障算成策略失誤，回傳無。
    def test_diagnostics(self):
        scene = dataset.case(3)
        fail, better = [learn.play(None, scene, first=i) for i in (2, 3)]
        for reason in ('unsupported', 'no_route', 'late', 'revoked'):
            end = fail.rows[-1]
            broken = replace(end, actual=replace(end.actual, reason=reason))
            self.assertFalse(learn.eligible(learn.classify(replace(fail, rows=fail.rows[:-1]+[broken]), better)))
        solo = learn.play(None, dataset.case(1))
        self.assertEqual(exam.grade(solo.scene, exam.trace(solo))['loops'], 0)

class ReceiptReview(unittest.TestCase):
    # FR-32、D-13 缺少接續事件的任一必要欄位不得補值，無回傳。
    def test_incomplete_receipt(self):
        for i in (3, 7):
            s = dataset.case(i)
            self.assertTrue(learn.start(s).observe()['legal'])
            required = ['press', 'death', 'done_at', 'ready_at', 'observed', 'grant_at', 'branch', 'then']
            if i == 7:
                required += ['room', 'destination']
            for key in required:
                with self.subTest(scene=i, key=key):
                    bad = replace(s, receipt=replace(s.receipt, **{key: None}))
                    self.assertEqual(learn.start(bad).observe()['legal'], [])
                    record = exam.trace(learn.play(None, bad))
                    self.assertFalse(exam.grade(bad, record)['success'])
        s = dataset.case(7)
        stale = replace(s.receipt, grant_at=s.receipt.death+1000)
        for event in (stale, replace(stale, observed=None), replace(s.receipt, observed=True),
                      replace(s.receipt, room=True, destination=True), replace(s.receipt, press=-1),
                      replace(s.receipt, done_at=s.receipt.grant_at+1), replace(s.receipt, ready_at=0)):
            self.assertFalse(learn.start(replace(s, receipt=event)).observe()['legal'])

    # FR-32 會議撤銷已確認的短暫離場及指定房間，不撤銷普通任務的既有恢復邏輯，無回傳。
    def test_meeting_revoke(self):
        for i in (7, 3):
            for tick in (0, 1):
                scene = replace(dataset.case(i), meeting=tick)
                w = learn.start(scene)
                if tick:
                    self.assertFalse(w.step(3).finished)
                self.assertFalse(w.observe()['legal'])
                cut = w.step(None)
                self.assertEqual((cut.source, cut.reason, cut.finished, cut.success),
                                 ('meeting', 'revoked', True, False))
                self.assertFalse(w.observe()['legal'])
                self.assertFalse(w.route)
                with self.assertRaises(ValueError):
                    w.step(3)
                self.assertFalse(exam.grade(scene, exam.trace(learn.play(None, scene)))['success'])
        resume = replace(dataset.case(), meeting=1, intent='task')
        self.assertTrue(learn.play(None, resume).rows[-1].actual.success)

    # FR-32 未支援的地圖和任務共用環境判定，不得提高支援率，無回傳。
    def test_support_counts(self):
        for s in (replace(dataset.case(), layout='unmapped'), replace(dataset.case(), family='other')):
            result = exam.grade(s, exam.trace(learn.play(None, s)))
            self.assertEqual(result['reason'], 'unsupported')
            self.assertFalse(result['supported'])
            self.assertEqual(exam.summarize([result])['support'], 0)
            self.assertIsNone(exam.summarize([result])['supported_tasks'])
