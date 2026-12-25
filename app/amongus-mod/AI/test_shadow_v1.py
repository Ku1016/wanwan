"""FR-32、D-13　影子、分支與摘要的離線反例。"""
import json
from dataclasses import replace
from pathlib import Path
import unittest
from unittest.mock import patch

import torch
from policy_v1 import dataset, exam, learn, model, schema
import shadow_v1 as shadow

torch.set_num_threads(1)


class ShadowTests(unittest.TestCase):
    # FR-32 每題都從同樣的兩個初始策略出發，不持有跨測試記憶。
    def setUp(self):
        self.nets = shadow.probes()
        self.versions = tuple(map(model.signature, self.nets))
        self.scenes = shadow.scenes()

    # FR-32 新題整局與模板獨立，未知任務與未知離場有不同分母。
    def test_coverage(self):
        parts = dataset.partitions()
        previous = [s for cases in parts.values() for s in cases] + dataset.fixture(32)
        old = {s.distances for s in previous} | set(dataset.HELD_SHAPES)
        self.assertEqual(len(self.scenes), 24)
        self.assertTrue(old.isdisjoint(s.distances for s in self.scenes))
        self.assertEqual(len({s.template for s in self.scenes}), 24)
        self.assertEqual(len(dataset.audit(dict(parts, fixture=self.scenes))['fixture']), 24)
        self.assertEqual({s.layout for s in self.scenes}, {'islands', 'fork', 'loop'})
        self.assertEqual({s.role for s in self.scenes}, {'crew', 'impostor'})
        self.assertEqual({s.family for s in self.scenes}, {'service', 'relay', 'inspection', 'unknown'})
        self.assertTrue(all(any(getattr(s, key) == val for s in self.scenes)
                            for key, val in [('meeting', 3), ('door', 6), ('intent', 'depart')]))

    # FR-32 兩份記憶逐幀重算，與各自單獨推論一致，固定軌跡不被建議改動。
    def test_shared_history(self):
        for scene in self.scenes:
            game = learn.play(None, scene, multi=True)
            before = exam.trace(game)
            paired = shadow.predict(game, self.nets)
            self.assertEqual(len(paired), len(game.rows))
            for col, net in enumerate(self.nets):
                hidden = None
                for row, pair in zip(game.rows, paired, strict=True):
                    a, _, _, hidden = learn.choose(net, row.obs, hidden, None)
                    self.assertEqual(pair[col], a)
                    if row.obs['legal']:
                        self.assertIn(a, row.obs['legal'])
                    else:
                        self.assertIsNone(a)
            self.assertEqual(exam.trace(game), before)
            self.assertEqual(exam.trace(learn.play(None, scene, multi=True)), before)
        self.assertEqual(tuple(map(model.signature, self.nets)), self.versions)

    # FR-32、D-13 缺失、換來源、非固定基準或遮罩被動過時，不能產出影子數字。
    def test_reject_bad_history(self):
        scene = self.scenes[2]
        game = learn.play(None, scene, multi=True)
        first, *rest = game.rows
        self.assertGreater(len(rest), 1)
        for bad in [replace(game, rows=rest), replace(game, rows=game.rows[::-1]),
                    replace(game, rows=[replace(first, reliable=False), *rest]),
                    replace(game, rows=[replace(first, obs=dict(first.obs, legal=[])), *rest]),
                    replace(game, scene=replace(scene, intent=None)),
                    replace(game, scene=replace(scene, source=dataset.Source.SEALED)),
                    learn.play(None, scene, multi=False),
                    learn.play(None, dataset.fixture(32)[2], multi=True)]:
            with self.assertRaises(ValueError):
                shadow.predict(bad, self.nets)
        alternative = next(i for i in first.obs['legal'] if i != first.action)
        changed = learn.play(None, scene, multi=True, first=alternative)
        learn.validate(changed)
        with self.assertRaisesRegex(ValueError, '固定基準'):
            shadow.predict(changed, self.nets)
        with self.assertRaisesRegex(ValueError, '起點'):
            shadow.outcome(self.scenes[3], game)

    # D-13 人工接管、過期或不明授權均不給合法建議，不計入二十四局。
    def test_no_authority(self):
        scene = next(s for s in self.scenes if s.intent == 'depart' and not s.door)
        receipt = replace(scene.receipt, grant_at=scene.receipt.observed + 151)
        manual = learn.start(scene)
        manual.manual = True
        for world in (manual, learn.start(replace(scene, receipt=None)),
                      learn.start(replace(scene, receipt=receipt)), learn.start(replace(scene, intent=None))):
            obs = world.observe()
            self.assertEqual(obs['legal'], [])
            for net in self.nets:
                self.assertIsNone(shadow.suggest(net, obs, None)[0])

    # FR-32 故障輸出、版本替換與錯誤契約都必須拒絕，不能自行改選。
    def test_faults(self):
        obs = learn.start(self.scenes[2]).observe()
        for value in (float('nan'), float('inf'), 9.0):
            scores = torch.zeros(32)
            scores[31] = value
            with patch.object(model, 'forward_one', return_value=(scores, torch.tensor(0.), torch.zeros(1))):
                with self.assertRaises(ValueError):
                    shadow.suggest(self.nets[0], obs, None)
        with self.assertRaisesRegex(ValueError, '版本'):
            shadow.compare(self.nets, self.versions[::-1], schema.FINGERPRINT)
        with self.assertRaisesRegex(ValueError, '契約'):
            shadow.compare(self.nets, self.versions, '0'*64)
        original = shadow.predict
        # 在局中把同型模型掉包，下一次核對就要失敗。
        def swapped(game, nets):
            result = original(game, nets)
            nets[0], nets[1] = nets[1], nets[0]
            return result
        with patch.object(shadow, 'predict', swapped), self.assertRaisesRegex(ValueError, '版本'):
            shadow.compare(list(self.nets), self.versions, schema.FINGERPRINT)

    # FR-32 首次與暖機分列。即使最近秩仍有限，漏一筆也不能通過。
    def test_latency(self):
        for n, expected in [(0, 1.), (1, 1.), (2, None)]:
            sample = shadow.metrics(3., [None]*n + [1.]*(100-n))
            self.assertEqual(sample['p99'], expected)
            self.assertEqual(sample['missing'], n)
            self.assertEqual(sample['within'], n == 0)
        self.assertTrue(shadow.metrics(3., [15.]*100)['within'])
        self.assertFalse(shadow.metrics(3., [15.1]*100)['within'])
        self.assertFalse(shadow.metrics(None, [1.]*100)['within'])
        for bad in [[], [1.]*99, [-1.]*100, [float('nan')]*100]:
            with self.assertRaises(ValueError):
                shadow.metrics(1., bad)
        obs = learn.start(self.scenes[2]).observe()
        ticks = iter(v for ms in [3]+[40]*10+[1]*100 for v in (0, ms*1_000_000))
        with patch.object(shadow.time, 'perf_counter_ns', side_effect=ticks):
            self.assertEqual(shadow.latency(self.nets[0], obs), shadow.metrics(3., [1.]*100))
        with patch.object(model, 'forward_one', side_effect=[None, TimeoutError()]):
            with self.assertRaisesRegex(ValueError, '預熱'):
                shadow.latency(self.nets[0], obs)

    # FR-32 全流程禁止訓練、載入、匯出和封存。獨立重播三條分支，核對納入面板的每一局。
    def test_snapshot(self):
        with patch('torch.load', side_effect=AssertionError), patch('torch.save', side_effect=AssertionError), \
                patch.object(dataset, 'sealed', side_effect=AssertionError), \
                patch.object(torch.Tensor, 'backward', side_effect=AssertionError):
            report = shadow.demo()
        self.assertFalse(report['adopted'])
        self.assertEqual(report['mode'], 'synthetic_untrained')
        self.assertEqual(report['models'], dict(zip(('a','b'), self.versions)))
        self.assertNotEqual(self.versions[0], self.versions[1])
        rows = report['rows']
        self.assertEqual(sum(r['supported'] for r in rows), 22)
        self.assertEqual(sum(r['task'] for r in rows), 16)
        self.assertEqual(sum(r['task'] and r['supported'] for r in rows), 15)
        self.assertGreater(sum(r['different'] for r in rows), 0)
        for scene, row in zip(self.scenes, rows, strict=True):
            fixed = learn.play(None, scene, multi=True)
            choices = shadow.predict(fixed, self.nets)
            self.assertEqual(row['decisions'], sum(bool(r.obs['legal']) for r in fixed.rows))
            self.assertEqual(row['different'], sum(a != b for a, b in choices))
            self.assertEqual(row['frames'], len(fixed.rows))
            for i, column in enumerate(('vsA', 'vsB')):
                self.assertEqual(row[column], sum(r.action != pair[i] for r, pair in zip(fixed.rows, choices)))
            for key, net in zip(('fixed', 'a', 'b'), (None, *self.nets)):
                game = learn.play(net, scene, multi=True)
                grade = exam.grade(scene, exam.trace(game))
                self.assertEqual(row[key], {k: grade[k] for k in ('reason','progress','waits','mistakes','violation')})
        path = Path(__file__).resolve().parents[2] / 'src/au/shadow-v1-summary.json'
        pinned = json.loads(path.read_bytes())
        self.assertEqual(set(pinned.pop('latency')), {'a','b'})
        self.assertEqual(set(report.pop('latency')), {'a','b'})
        self.assertEqual(report, pinned)
