"""FR-32、D-13　第六期純合成檢查，不訓練、保存或讀取權重。"""
from dataclasses import replace
from pathlib import Path
import copy
import os
import tempfile
import unittest
from unittest.mock import patch

import torch

from walk_v2 import motion as m
from . import scenes as s, diagnose as d

torch.set_num_threads(1)


# 短直廊有一條旁路，供逐步反例使用，不屬於任何正式切分。
def corridor(**changes):
    cells=frozenset([(x,0) for x in range(5)]+[(1,1),(2,1),(3,1)])
    return replace(m.Scene('fixture','line',1,cells,(0,0),(4,0),()),**changes)


class MotionTests(unittest.TestCase):
    # FR-32 完整地圖與位移分組應獨立，標籤重寫不能讓評估題進入訓練。
    def test_sources(self):
        groups=s.public()
        self.assertEqual({k:len(v) for k,v in groups.items()},
                         dict(demo=12,dev=18,regression=18,smoke=6))
        s.audit(groups)
        for name,scenes in groups.items():
            for item in scenes:
                self.assertTrue(12<=max(s.span(item))<=32)
                self.assertEqual(s.span(item),s.span(item.transform(100,100,-1)))
                if name in ('demo','dev'):
                    self.assertEqual(s.trainable(item,name),item)
                for target in ('demo','dev'):
                    if name!=target:
                        with self.assertRaises(ValueError):
                            s.trainable(replace(item,split=target),target)
        bad=groups['dev'][0]
        for item in (replace(bad,seed=bad.seed+1),replace(bad,manual=3),bad.transform(0,0,-1)):
            with self.assertRaises(ValueError):
                s.trainable(item,'dev')
        with self.assertRaises(ValueError):
            s.audit({**groups,'regression':groups['demo']})
        with self.assertRaises(ValueError):
            s.batch('held')

    # FR-32 每一張開發及回歸題須有完整固定路線，控制不可算作策略輸出。
    def test_routes(self):
        counts=set()
        for cases in s.public().values():
            for item in cases:
                episode=d.play(item)
                self.assertTrue(episode.rows[-1].success)
                self.assertLessEqual(len(episode.rows),112)
                self.assertFalse(episode.errors)
                for row in episode.rows:
                    counts.add(row.control)
                    self.assertTrue(m.features(row.obs).isfinite().all())
                    if not row.active:
                        self.assertEqual(row.action,0)
                if item.family=='door':
                    self.assertEqual(sum(r.control=='wait' for r in episode.rows),60)
        self.assertTrue({'wait','door','ladder','platform'}<=counts)

    # FR-32 短停、一次回看及未知偏離不懲罰，折返重訪不刷進展。
    def test_harmless(self):
        for actions in ([0,1,1,1,1],[0,0,1,1,1,1],[1,5,1,1,1,1],[1,3,7,1,1,1]):
            e=d.play(corridor(),actions=actions)
            self.assertEqual(e.errors,())
            self.assertTrue(all(r.reward>=0 for r in e.rows))
        e=d.play(corridor(),actions=[1,5,1,1,1,1])
        self.assertEqual(e.rows[2].reward,0)
        self.assertEqual(e.rows[1].reward,0)
        self.assertEqual(e.rows[-1].reward,1.15)

    # FR-32 第三次自主停滯可被舉證，下一步的導航不當成策略實採。
    def test_stall(self):
        e=d.play(corridor(),actions=[0,0,0,1,1,1,1])
        self.assertEqual(e.errors,(2,))
        self.assertEqual(e.tags[2],'stall')
        self.assertEqual([r.reward for r in e.rows[:4]],[0.,0.,-.12,0.])
        self.assertEqual(e.rows[3].control,'navigation')
        self.assertFalse(e.rows[3].active)
        for n in [0,1,2]:
            interrupted=d.play(corridor(manual=n),actions=[0]*(n+1))
            self.assertFalse(interrupted.errors)
            self.assertEqual(interrupted.rows[-1].reason,'manual')

    # FR-32 重複閉環只標第二圈可避免的一步，不跨越新資訊、控制或終局。
    def test_loop(self):
        e=d.play(corridor(),actions=[1,5,1,5,1,1,1,1])
        self.assertEqual(e.errors,(3,))
        self.assertEqual(e.tags[3],'loop')
        self.assertEqual(e.rows[3].obs[1],1)
        self.assertEqual(sum(r.reward<0 for r in e.rows),1)
        self.assertFalse(d.play(corridor(manual=3),actions=[1,5,1,0]).errors)
        w=corridor(obstacle=(2,0),manual=4)
        self.assertFalse(d.play(w,actions=[1,5,1,5,0]).errors)
        for a in ([1,5],[1,1,1,1,1],[8],[True]):
            with self.assertRaises(ValueError):
                d.play(corridor(),actions=a)


# 測試用的無參數函式，只由合法觀察產生分數，不建立檢查點。
class Probe(torch.nn.Module):
    # 一個常數只供檢查微分路徑，不交給優化器。
    def __init__(self,scale=.4):
        super().__init__()
        self.scale=torch.tensor(float(scale),requires_grad=True)

    # 只讀當前可走邊，讓測試能驗證跨段記憶和 KL。
    def forward(self,x,h=None):
        state=x[0,5:7] if h is None else h*.5+x[0,5:7]
        logits=self.scale*x[:,2]+state[0]*x[:,0]*.001
        return logits.masked_fill(~x[:,-1].bool(),-1e9),state.sum()*.01,state


class LearningTests(unittest.TestCase):
    # FR-32 零個錯誤時兩者必須相同，有錯才只改等量校正的抽法。
    def test_draw(self):
        from . import learn as l
        good=d.play(corridor())
        bad=d.play(corridor(),actions=[1,5,1,5,1,1,1,1])
        self.assertEqual(l.draw([good],False),l.draw([good],True))
        a,b=l.draw([good,bad],False),l.draw([good,bad],True)
        self.assertEqual(len(a),len(b))
        self.assertGreater(b.count((1,3)),a.count((1,3)))
        self.assertEqual(b,l.draw([good,bad],True))
        self.assertTrue(any(i==0 for i,_ in b))
        self.assertTrue(all(e.rows[j].active for e in (bad,) for i,j in b if i==1))
        with self.assertRaises(ValueError):
            l.draw([d.play(corridor(manual=0))],True)

    # FR-32 兩支損失只差校正抽樣。接管不參與優勢或梯度，勝負不變更梯度。
    def test_gradients(self):
        from . import learn as l
        net=Probe()
        e=d.play(corridor(),actions=[0,0,0,1,1,1,1])
        ix=l.draw([e],True)
        self.assertNotIn((0,3),ix)
        with self.assertRaises(ValueError):
            l.objective(net,[e],[(0,3)])
        def grad(episode):
            value=l.objective(net,[episode],ix)
            return torch.autograd.grad(value,net.scale)[0]
        base=grad(e)
        self.assertTrue(torch.isfinite(base))
        self.assertNotEqual(float(base),0.)
        for ctl in ('manual','wait','operator','navigation'):
            rows=tuple(replace(r,win=not r.win) if r.active else replace(r,reward=100.,control=ctl) for r in e.rows)
            self.assertTrue(torch.equal(base,grad(replace(e,rows=rows))))

    # FR-32 只要超限就不能再進入下一次更新。測試以回呼替身計次，不呼叫優化器。
    def test_limit(self):
        from . import learn as l
        e=d.play(corridor())
        self.assertEqual(l.kl(Probe(),Probe(),[e]),0)
        self.assertGreater(l.kl(Probe(),Probe(-10),[e]),.05)
        calls=[]
        with self.assertRaises(l.Drift):
            l.limited(3,lambda:calls.append(1),lambda:.051)
        self.assertEqual(calls,[1])
        with self.assertRaises(l.Drift):
            l.limited(3,lambda:None,lambda:float('nan'))


# 五版對照只用固定公式的替身。全套檢查不接觸正式 96 局。
def probes():
    return dict(fixed=None,imitation=Probe(),parent=Probe(),control=Probe(),child=Probe())


class ComparisonTests(unittest.TestCase):
    # FR-32 同批結果必須帶入計時，慢圖族不能被第一個示範或整體的低耗時蓋過。
    def test_timing_gate(self):
        from . import experiment as exp, evaluate as ev
        cases=s.fixed('smoke')
        nets=probes()
        with patch.object(exp,'lock',side_effect=lambda store,run,name,value:value):
            reg=exp.compare(None,None,'smoke',cases,nets)
        self.assertEqual(set(reg['timing']['families']),set(reg['families']))
        self.assertEqual(reg['timing']['total']['child']['samples'],600)
        fixed={k:dict(full=dict(p99_ms=.01)) for k in ('child','control')}
        for record in [reg['timing']['total'],*(f['models'] for f in reg['timing']['families'].values())]:
            for entry in record.values():
                entry['p99_ms']=.02
        family=reg['timing']['families'][cases[-1].family]
        family['models']['control']['p99_ms']=16.
        self.assertEqual(exp.peak_latency(fixed,reg,reg),16.)
        family['models']['control']['p99_ms']=float('nan')
        with self.assertRaises(ValueError):
            exp.peak_latency(fixed,reg,reg)

    # FR-32 各圖族都用自己的起點輪流計時，保留首次、預熱與全部原始樣本合併後的 P99。
    def test_family_timing(self):
        from . import evaluate as ev
        from itertools import count
        maps=s.fixed('smoke')
        observations=[m.World(c).observe() for c in maps]
        calls=[]
        ticks=count(0,250000)
        with patch.object(ev,'perf_counter_ns',side_effect=lambda:next(ticks)), \
             patch.object(m,'choose',side_effect=lambda net,obs:calls.append(obs)):
            result=ev.timing(maps,probes())
        self.assertEqual(set(result['families']),{c.family for c in maps})
        self.assertEqual(len(calls),len(maps)*5*111)
        for c,obs in zip(maps,observations,strict=True):
            self.assertEqual(calls.count(obs),5*111)
            family=result['families'][c.family]
            self.assertEqual(family['sources'],[s.source(c)])
            for name in ev.NAMES:
                self.assertEqual(family['models'][name],dict(first_ms=.25,p99_ms=.25,samples=100,warmup=10))
                self.assertEqual(result['total'][name],dict(first_ms=.25,p99_ms=.25,samples=600,warmup=60))
        with self.assertRaises(ValueError):
            ev.timing([replace(maps[0],supported=False)],probes())

    # FR-32 同族起點輪替且跳過不可走的起點。冷呼叫、預熱與長尾不能混算或平均各族 P99。
    def test_timing_samples(self):
        from . import evaluate as ev
        a,b,c=s.fixed('smoke')[:3]
        b=replace(b,family=a.family)
        calls=[]
        clock=[]
        for i in range(2*5):
            samples=[20]+[30]*10+[1]*98+([8,9] if i==0 else [1,1])
            for value in samples:
                clock.extend([0,value*1000000])
        with patch.object(ev,'perf_counter_ns',side_effect=clock), \
             patch.object(m,'choose',side_effect=lambda net,obs:calls.append(obs)):
            result=ev.timing([a,b,c,replace(c,manual=0)],probes())
        self.assertEqual(set(calls),{m.World(it).observe() for it in (a,b,c)})
        self.assertEqual(result['families'][a.family]['sources'],[s.source(a),s.source(b)])
        self.assertEqual(result['families'][c.family]['sources'],[s.source(c)])
        self.assertEqual(max(g['models']['fixed']['p99_ms'] for g in result['families'].values()),8.)
        self.assertEqual(result['total']['fixed'],dict(first_ms=20.,p99_ms=1.,samples=200,warmup=20))

    # FR-32 固定觀察上的五版預測與分支均須逐步匹配，不能換順序、加減局或竄改回放。
    def test_forecasts(self):
        from . import evaluate as ev
        nets=probes()
        smoke=s.fixed('smoke')
        saved=ev.predict(smoke,nets)
        scores=ev.replay(smoke,nets,saved)
        self.assertEqual(scores['n'],6)
        self.assertEqual(scores['primary'],0.)
        self.assertEqual(scores['ci95'],[0.,0.])
        self.assertEqual(scores['gap']['child'],0.)
        self.assertGreater(scores['decisions'],0)
        for case in ('missing','source','branch','shadow','swap','control','version'):
            bad=copy.deepcopy(saved)
            if case=='missing':
                bad['games'].pop()
            elif case=='source':
                bad['games'][0]['source']='forged'
            elif case=='branch':
                bad['games'][0]['actions']['child'].pop()
            elif case=='shadow':
                bad['games'][0]['votes'][0][4]=9
            elif case=='swap':
                bad['games'].reverse()
            elif case=='control':
                bad['games'][0]['trajectory']['control']='rewritten'
            else:
                bad['versions']['parent']='forged'
            with self.assertRaises(ValueError):
                ev.replay(smoke,nets,bad)

    # FR-32 同一批整局配對，成效與天花板分列，門檻等號、退步與備援過量不可宣告改善。
    def test_statistics(self):
        from . import evaluate as ev
        base=ev.grade(d.play(corridor()))
        cases=s.fixed('regression')
        rows=[{k:base.copy() for k in ev.NAMES} for _ in cases]
        for row in rows:
            row['control'].update(arrived=0,reason='timeout')
        result=ev.summarize(cases,rows)
        self.assertEqual(result['gap']['control'],1.)
        self.assertEqual(result['primary'],1.)
        self.assertEqual(result['vs_parent'],0.)
        self.assertEqual(result['ci95'],[1.,1.])
        self.assertFalse(result['closer_than_parent'])
        rows[0]['child'].update(arrived=0,reason='manual')
        self.assertLess(ev.summarize(cases,rows)['worst'],-.02)
        with self.assertRaises(ValueError):
            ev.summarize(cases,rows[:-1])
        for column,x in [('lower',.05),('worst',-.021),('violations',1),('p99',15.1),('fallback',.051),
                         ('kl',.051),('pairs',95),('focus',False),('vs_parent',0),('lower',float('nan'))]:
            good=dict(lower=.06,worst=0,violations=0,p99=15.,fallback=.05,kl=.05,pairs=96,
                      focus=True,vs_parent=.03)
            self.assertTrue(ev.passes(**good))
            self.assertFalse(ev.passes(**{**good,column:x}))


class GuardTests(unittest.TestCase):
    # FR-32 真實暫存根不受變更兩個環境變數影響，測試票據只放臨時子目錄。
    @unittest.skipUnless(os.name=='nt','Windows 限額')
    def test_root(self):
        from . import __main__ as guard
        actual=guard.trial_root()
        self.assertEqual(actual.name,guard.NAME)
        with tempfile.TemporaryDirectory() as tmp:
            local=Path(tmp)
            with patch.dict(os.environ,LOCALAPPDATA=str(local),TEMP=str(local/'Temp'),TMP=str(local/'Temp')):
                with self.assertRaises(ValueError):
                    guard.trial_root()
            root=local/guard.NAME
            with patch.object(guard,'trial_root',return_value=root):
                root.with_suffix('.budget.jsonl').touch()
                with self.assertRaises(ValueError):
                    guard.claim()
                self.assertFalse(root.with_suffix('.once').exists())
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/guard.NAME
            with patch.object(guard,'trial_root',return_value=root):
                guard.claim()
                with self.assertRaises(FileExistsError):
                    guard.claim()

    # FR-32 收據要綁來源、實際進度與優化器狀態，混用其他階段或非有限值均失敗。
    def test_optimizer(self):
        from . import experiment as exp
        state={0:dict(step=torch.tensor(2.),exp_avg=torch.zeros(2),exp_avg_sq=torch.ones(2))}
        params=[torch.ones(2)]
        exp.check_adam(state,params,2)
        for bad in ({}, {0:{**state[0],'step':torch.tensor(4.)}},
                    {0:{**state[0],'exp_avg_sq':-torch.ones(2)}},
                    {0:{**state[0],'exp_avg':torch.full((2,),float('nan'))}}):
            with self.assertRaises(ValueError):
                exp.check_adam(bad,params,2)
        self.assertEqual(exp.progress('parent'),(8,2))
        self.assertEqual(exp.progress('child'),(10,4))
        with self.assertRaises(ValueError):
            exp.progress('legacy')


class BoundaryTests(unittest.TestCase):
    # FR-32 即使繞過組批入口，更新前也必須核對本期完整來源、實採和診斷。
    def test_update_source(self):
        from . import learn as l
        demo=tuple(d.play(c) for c in s.fixed('demo'))
        l.verify_batch(demo,True)
        reg=d.play(s.fixed('regression')[0])
        for first in [reg,replace(reg,origin=demo[0].origin),replace(demo[0],tags=('stall',))]:
            with self.assertRaises(ValueError):
                l.update(None,None,(first,*demo[1:]),demo=True)
        with self.assertRaises(ValueError):
            l.verify_batch(demo,False)

    # FR-32 有連續停滯證據時不能再把同一事件的前兩幀算成合理短停。
    def test_pause_count(self):
        from . import evaluate as ev
        self.assertEqual(ev.grade(d.play(corridor(),actions=[0,0,0,1,1,1,1]))['pause'],0)
        self.assertEqual(ev.grade(d.play(corridor(),actions=[0,1,1,1,1]))['pause'],1)
