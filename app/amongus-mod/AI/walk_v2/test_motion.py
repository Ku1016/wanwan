"""FR-32、D-13　純合成走位回歸，絕不呼叫優化器更新。"""
from dataclasses import replace
import io
import struct
import unittest
from unittest.mock import patch

import torch

from . import motion as m, training as t
from .__main__ import claim, serve

torch.set_num_threads(1)


class Tests(unittest.TestCase):
    # FR-32 所有新題與開發地圖按實際形狀隔離，不用編號充當地圖差異。
    def test_split(self):
        batches = [m.batch(tag, 99) for tag in ('demo','dev','regression','held')]
        shapes = [s.geometry for group in batches for s in group]
        self.assertEqual(len(shapes), len(set(shapes)))
        self.assertEqual(len(batches[-1]), 24)
        self.assertNotEqual(batches[-1], m.batch('held', 100))
        self.assertTrue(any(not s.supported for s in batches[-1]))
        self.assertTrue(any(s.manual >= 0 for s in batches[-1]))

    # FR-32 平移、隱藏動態阻擋與鏡像，只有可見相對位置改變決策。
    def test_inputs(self):
        s = m.batch('demo', 1)[0]
        base = m.World(s).observe()
        self.assertEqual(base, m.World(s.transform(100, 100)).observe())
        self.assertEqual(base, m.World(replace(s, obstacle=s.goal)).observe())
        flipped = m.World(s.transform(0, 0, -1)).observe()
        self.assertEqual(flipped[2], -base[2])
        self.assertEqual(flipped[3], base[3])
        for bad in [(0, *base[1:]), (*base, 2), (1,1,*base[2:]), (*base[:-1],True)]:
            with self.assertRaises(ValueError):
                m.features(bad)
        with self.assertRaises(ValueError):
            m.World(s).step(10)

    # FR-32 門前等待六十個時步、梯子與單向跨區必須由指定端點控制。
    def test_world(self):
        games = [m.rollout(s, None) for s in m.batch('regression', 32)]
        self.assertTrue(any(sum(r.control=='wait' for r in g) >= 60 for g in games))
        self.assertTrue(any(any(r.control=='ladder' for r in g) for g in games))
        self.assertTrue(any(any(r.control=='platform' for r in g) for g in games))
        for rows in games:
            for r in rows:
                if r.control in ('wait','manual','ladder','platform','door'):
                    self.assertEqual(r.action, 0)
                    self.assertFalse(r.active)
                    self.assertEqual(r.obs[5], 0)
            self.assertTrue(rows[-1].success)
        s = m.batch('dev',1)[0]
        self.assertEqual(m.rollout(replace(s, cells=frozenset([s.start,s.goal]), links=()),None)[-1].reason,'no_route')
        self.assertEqual(m.rollout(replace(s, supported=False),None)[-1].reason,'unsupported')
        self.assertEqual(m.rollout(replace(s, manual=0),None)[-1].reason,'manual')

    # FR-32、D-13 勝負不進策略，非策略步驟截斷記憶與優勢。只做反向檢查，不更新參數。
    def test_boundaries(self):
        net = m.Policy()
        scene = m.batch('dev', 81)[0]
        game = m.rollout(scene, net, torch.Generator().manual_seed(11))
        row = next(r for r in game if r.active)
        for control in ('manual','operator','navigation','wait'):
            skipped = replace(row, control=control, reward=1000.)
            mixed = [row, skipped, replace(row, reward=55.)]
            self.assertEqual(t.advantages(mixed)[0], t.advantages([row])[0])
            self.assertEqual(t.advantages(mixed)[1], 0)
            changed = [row, replace(skipped, reward=-1.), mixed[2]]
            self.assertEqual(float(t.loss(net,[mixed]).detach()), float(t.loss(net,[changed]).detach()))
        grads=[]
        for win in (False,True):
            net.zero_grad()
            t.loss(net, [[replace(r, win=win) for r in game]]).backward()
            grads.append(torch.cat([p.grad.flatten() for p in net.parameters() if p.grad is not None]))
        self.assertTrue(torch.equal(*grads))
        self.assertGreater(float(grads[0].abs().sum()),0)
        self.assertTrue(torch.isfinite(t.loss(net,[game], imitation=True)))

    # FR-32 同觀察共用合法遮罩，分支須重播，不能接受截尾、換起點或偽造動作。
    def test_branches(self):
        torch.manual_seed(22)
        net = m.Policy().eval()
        sample = m.batch('regression', 227)[0]
        game = m.rollout(sample, net)
        self.assertEqual(t.replay(sample,[r.action for r in game]), t.score(game))
        with self.assertRaises(ValueError):
            t.replay(sample, [r.action for r in game[:-1]])
        with self.assertRaises(ValueError):
            t.replay(sample,[99])
        result = t.shadow(m.rollout(sample,None), net, net)
        self.assertEqual(result['different'],0)
        self.assertGreater(result['decisions'],0)
        with self.assertRaises(ValueError):
            t.training_cases(m.batch('held',11))
        with self.assertRaises(ValueError):
            t.training_cases(m.batch('regression',11))
        self.assertFalse(t.gate(0.,0.,0.,0,1.))
        self.assertFalse(t.gate(.06,0.,0.,1,1.))
        self.assertFalse(t.gate(.06,0.,0.,0,16.))
        self.assertTrue(t.gate(.06,0.,0.,0,1.))

    # FR-32 四版在固定觀察流都要有合法建議，篡改影子或某一步的合法實採也不能通過重播。
    def test_shadow_proof(self):
        import copy
        net=m.Policy().eval()
        cases=m.batch('regression',31)[:1]
        models=dict(fixed=None,imitation=net,parent=net,child=net)
        pairs=t.predict(cases,models)
        votes=pairs[0]['shadow']['votes']
        self.assertTrue(votes)
        self.assertEqual(len(votes[0]),4)
        self.assertEqual(t.evaluate(cases,pairs,models)['different'],0)
        for key in ('shadow','actions'):
            bad=copy.deepcopy(pairs)
            if key=='shadow':
                bad[0]['shadow']['votes'][0][1]=9
            else:
                bad[0]['actions']['parent']=bad[0]['actions']['fixed']
                bad[0]['actions']['parent']=[0]+bad[0]['actions']['parent']
            with self.assertRaises(ValueError):
                t.evaluate(cases,bad,models)

    # FR-32 已知牆角旁不應斜穿未觀察的動態障礙，重複端點或未知轉移一律拒絕。
    def test_visible_edges(self):
        s=m.batch('demo',1)[0]
        dx=1 if s.start[0]<s.goal[0] else -1
        ob=(s.start[0]+dx,s.start[1]+1)
        world=m.World(replace(s,obstacle=ob))
        self.assertFalse(world.observe()[0] & (1 << (2 if dx==1 else 4)))
        duplicate=(s.start,ob,'platform')
        self.assertEqual(m.rollout(replace(s,links=(duplicate,duplicate)),None)[-1].reason,'unsupported')

    # FR-32 動態阻擋移走後，相鄰格要能恢復通行，遠方改動不可提早洩漏。
    def test_moving_obstacle(self):
        s=m.batch('dev',81)[4]
        w=m.World(s)
        forward=1 if s.goal[0]>s.start[0] else 5
        self.assertTrue(w.observe()[0] & (1<<forward))
        w.step(forward)
        self.assertFalse(w.observe()[0] & (1<<forward))
        self.assertEqual(w.known,s.obstacle)
        with self.assertRaises(ValueError):
            w.set_obstacle(None)
        w.step(0)
        w.set_obstacle(s.goal)
        self.assertTrue(w.observe()[0] & (1<<forward))
        self.assertIsNone(w.known)
        w.step(0)
        w.set_obstacle(s.obstacle)
        self.assertFalse(w.observe()[0] & (1<<forward))
        w.step(0)
        w.set_obstacle(None)
        self.assertTrue(w.observe()[0] & (1<<forward))

    # FR-32 遠端梯子或平台出口不可透視。實際轉移遭擋時原地停留，清空後才可通過。
    def test_blocked_exit(self):
        for s in m.batch('dev',2875)[2:4]:
            entry,exit_cell,kind=s.links[0]
            w=m.World(s)
            free=m.World(s)
            for _ in range(2):
                for world in (w,free):
                    world.step(world.observe()[1])
            self.assertEqual(w.pos,entry)
            w.set_obstacle(exit_cell)
            self.assertEqual(w.observe(),free.observe())
            self.assertIsNone(w.known)
            self.assertEqual(free.step(0).control,kind)
            self.assertEqual(free.pos,exit_cell)
            for _ in range(3):
                row=w.step(0)
                self.assertEqual(w.pos,entry)
                self.assertEqual((row.control,row.reward,row.active),('blocked_exit',0.,False))
                self.assertNotIn(exit_cell,w.seen)
                self.assertNotIn((entry,exit_cell),w.opened)
            w.set_obstacle(None)
            self.assertEqual(w.step(0).control,kind)
            self.assertEqual(w.pos,exit_cell)

    # FR-32 固定長度串流、重送與錯代，無檔案推論。
    def test_stream(self):
        obs = m.World(m.batch('demo',1)[0]).observe()
        data = struct.pack('>15i',56,2,3,1,2,3,5,1,*obs)
        out=io.BytesIO()
        serve(io.BytesIO(data),out)
        self.assertEqual(struct.unpack('>8i', out.getvalue()[1:33]),(32,2,4,1,2,3,5,1))
        action=struct.unpack('>i',out.getvalue()[-4:])[0]
        self.assertTrue(obs[0] & 1<<action)
        for bad in (data[:-1],data+data,bytes(4),data+struct.pack('>15i',56,2,3,1,3,3,6,2,*obs)):
            with self.assertRaises(ValueError):
                serve(io.BytesIO(bad), io.BytesIO())

    # FR-32 相鄰合法提示轉彎要延續記憶，跳號、操作器及換目標則清空。
    def test_stream_boundaries(self):
        sequence=[(5,1,1),(5,2,7),(5,4,1),(5,5,0),(5,6,7),(6,7,1)]
        packets=[struct.pack('>15i',56,2,3,1,2,3,goal,seq,131 if hint else 1,hint,4,2,0,0,
                             0 if hint else 2) for goal,seq,hint in sequence]
        with patch('walk_v2.motion.choose',wraps=m.choose) as choose:
            serve(io.BytesIO(b''.join(packets)),io.BytesIO())
        self.assertEqual([call.args[2] is None for call in choose.call_args_list],
                         [True,False,True,False,True,True])

    # FR-32 以暫存空檔確認同一張入場券不可用第二次，絕不開訓練。
    def test_ticket(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)/'policy-v1-walk-875-a97524c85e36'
            claim(root)
            with self.assertRaises(Exception):
                claim(root)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)/'policy-v1-walk-875-a97524c85e36'
            root.with_suffix('.budget.jsonl').touch()
            with self.assertRaises(Exception):
                claim(root)
