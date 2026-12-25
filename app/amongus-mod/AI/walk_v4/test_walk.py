"""FR-32、D-13　第七期只用合成題、無優化器更新的回歸。"""
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
import copy
import json
import os
import tempfile
import time
import unittest
import torch

from . import scenes as s, motion as m

torch.set_num_threads(1)


# 回傳只可左右移動的練習走道，供重演短停與回看。
def hall(**changes):
    c=s.Scene('fixture','hall',0,frozenset((x,0) for x in range(5)),(0,0),(4,0))
    return replace(c,**changes)


class Walking(unittest.TestCase):
    # FR-32 核對公開切分與所有尺寸上限，機會批不在測試中抽出。
    def test_splits(self):
        groups=s.public()
        self.assertEqual({k:len(v) for k,v in groups.items()},dict(demo=12,dev=18,regression=18,smoke=6))
        s.audit(groups)
        self.assertEqual(len(set(s.SIZES)),150)
        for i,(a,b) in enumerate(s.SIZES):
            self.assertTrue(12<=a<=b<=32)
            if i%6==4:
                self.assertLessEqual(a+b,46)
        for scene in (*groups['regression'],*groups['smoke']):
            e=m.play(scene)
            self.assertTrue(e.rows[-1].success)
            self.assertLess(len(e.rows),112)
            self.assertEqual(e,m.play(scene,actions=[r.action for r in e.rows]))
            if scene.family=='door':
                self.assertEqual(e.tags.count('wait'),60)
            if scene.schedule:
                self.assertTrue(e.obstructed)
                self.assertTrue(e.escaped)
        with self.assertRaises(ValueError):
            s.batch('held',[1,1,1,1])
        with self.assertRaises(ValueError):
            s.audit({**groups,'dev':groups['regression']})

    # FR-32 替換提示、來源、舊勝負位與遠端事件時，模型只能得到完全相同的輸出。
    def test_visibility(self):
        net=m.Policy()
        c=next(c for c in s.fixed('smoke') if c.schedule)
        obs=m.World(c).observe_local()
        x=m.features(obs)
        ref=net(x)
        changed=replace(c,seed=c.seed+1,split='another',family='other',schedule=())
        self.assertEqual(m.World(changed).observe_local(),obs)
        for i in range(9):
            if obs[0] & 1<<i:
                y=m.features((obs[0],i,*obs[2:]))
                self.assertTrue(torch.equal(x,y))
                for a,b in zip(ref,net(y),strict=True):
                    self.assertTrue(torch.equal(a,b))
        world=m.World(c)
        world.set_obstacle(c.schedule[0][1])
        self.assertEqual(world.observe_local(),obs)
        with self.assertRaises(ValueError):
            world.set_obstacle(None)
        self.assertNotEqual(m.World(hall()).observe_local(),m.World(hall(manual=0)).observe_local())
        with self.assertRaises(ValueError):
            m.play(hall(),actions=[5])

    # FR-32 連停必須在代步前舉證。單次回看與首次探索不扣分，跨控制段不得合併。
    def test_evidence(self):
        for seq in ([0,1,1,1,1],[1,5,1,1,1,1]):
            e=m.play(hall(),actions=seq)
            self.assertFalse(e.errors)
            self.assertGreaterEqual(min(r.reward for r in e.rows),0)
        e=m.play(hall(),actions=[0,0,0,1,1,1,1])
        self.assertEqual(e.errors,(2,))
        self.assertEqual(e.rows[3].control,'navigation')
        # 往返內部兩格，排除出發處單出口的影響。
        loop=m.play(hall(),actions=[1,1,5,1,5,1,1,1])
        self.assertEqual(loop.tags.count('loop'),1)
        branch=hall(cells=hall().cells|{(1,1)})
        dead=m.play(branch,actions=[1,3,7,3,7,1,1,1])
        self.assertEqual(dead.tags.count('dead_end'),1)
        self.assertEqual(dead.errors,(3,))
        self.assertNotIn('dead_end',m.play(hall(),actions=[1,5,1,1,1,1]).tags)
        with self.assertRaises(ValueError):
            m.play(branch,actions=[1,3])

    # FR-32 端點、退路、資訊更新及合法等待不能成為來回失誤證據。
    def test_event_reset(self):
        branch=hall(cells=hall().cells|{(1,1)},links=(((1,1),(3,0),'ladder'),),supported=False)
        self.assertFalse(m.play(branch).errors)
        cases=m.boundaries()
        self.assertTrue(len(cases)>=14)
        for c in cases:
            self.assertEqual(m.classify(c['frames']),c['want'],c['name'])


class Learning(unittest.TestCase):
    # FR-32 學習只准完整可重演開發局。不得換報酬，亦不得把回歸題改標後送入。
    def test_origins(self):
        from . import learn as l
        demo=tuple(m.play(c) for c in s.fixed('demo'))
        dev=tuple(m.play(c) for c in s.fixed('dev'))
        l.verify(demo,demo=True)
        l.verify(dev)
        for bad in [dev[:-1],tuple(reversed(dev)),tuple(m.play(c) for c in s.fixed('regression')),
                    (replace(dev[0],tags=()),*dev[1:]),
                    (replace(dev[0],rows=(replace(dev[0].rows[0],reward=50.),*dev[0].rows[1:])),*dev[1:])]:
            with self.assertRaises(ValueError):
                l.verify(bad)
        self.assertEqual(l.draw(dev,True),l.draw(dev,False))

    # FR-32 診斷校正只改抽樣，控制步不參加，檢查有效梯度但不做更新。
    def test_paired(self):
        from . import learn as l
        e=m.play(hall(),actions=[0,0,0,1,1,1,1])
        control=l.draw([e],False)
        ix=l.draw([e],True)
        self.assertEqual(len(ix),128)
        self.assertEqual(ix[:64],control[:64])
        self.assertGreater(ix.count((0,2)),control.count((0,2)))
        self.assertNotIn((0,3),ix)
        net=m.Policy()

        # 回傳合併後梯度供精確比對，絕不推進優化器。
        def grad(game):
            return torch.cat([v.flatten() for v in torch.autograd.grad(l.loss(net,[game],ix),net.parameters())])

        g=grad(e)
        self.assertTrue(torch.isfinite(g).all() and g.norm()>0)
        rows=tuple(replace(r,win=not r.win,reward=r.reward if r.active else 300.) for r in e.rows)
        self.assertTrue(torch.equal(g,grad(replace(e,rows=rows))))
        with self.assertRaises(ValueError):
            l.loss(net,[e],[(0,3)]*128)
        self.assertEqual(l.difference(net,copy.deepcopy(net),[e])['kl'],0.)
        calls=[]
        with self.assertRaises(l.Drift):
            l.limited(2,lambda:calls.append(1),lambda:.051)
        self.assertEqual(calls,[1])

    # FR-32 所有合法方向在同一觀察改作提示時，局部張量與網路前向逐位元相同。
    def test_all_directions(self):
        net=m.Policy()
        obs=(511,1,2,3,0,0,73,0,0,0)
        x=m.features(obs)
        for hint in range(9):
            y=m.features((511,hint,*obs[2:]))
            self.assertTrue(torch.equal(x,y))
            self.assertTrue(all(torch.equal(a,b) for a,b in zip(net(x),net(y),strict=True)))


class Audit(unittest.TestCase):
    # FR-32 只以自測題做五版輪替、封存、分支重演及各圖族耗時，不開正式題。
    def test_proof(self):
        from . import evaluate as ev
        cases=s.fixed('smoke')
        models={k:None if k=='fixed' else m.Policy() for k in ev.NAMES}
        before=ev.versions(models)
        saved=ev.predict(cases,models)
        result=ev.replay(cases,models,saved)
        self.assertEqual(result['total']['fixed']['arrived'],6)
        self.assertGreater(result['total']['fixed']['escaped'],0)
        self.assertEqual(result['violations'],0)
        self.assertEqual(ev.versions(models),before)
        for change in ('actions','votes','trajectory','versions','source','order'):
            bad=copy.deepcopy(saved)
            first=bad['games'][0]
            if change=='actions':
                first['actions']['child'].pop()
            elif change=='votes':
                first['votes'][0][0]=9
            elif change=='trajectory':
                first['trajectory']['parent']='changed'
            elif change=='versions':
                bad['versions']['parent']='unverified'
            elif change=='source':
                first['source']='other'
            else:
                bad['games'].reverse()
            with self.assertRaises(ValueError):
                ev.replay(cases,models,bad)
        timed=ev.timing(cases,models)
        self.assertEqual(set(timed['families']),set(result['families']))
        self.assertEqual(timed['total']['parent']['samples'],600)
        for family in timed['families'].values():
            self.assertEqual(len(family['models']),5)
            self.assertEqual(family['models']['control']['samples'],100)

    # FR-32 驗證門檻的嚴格邊界、失誤證據和代步分母。
    def test_gate(self):
        from . import evaluate as ev
        args=dict(lower=.06,worst=-.02,violations=0,p99=15.,fallback=.05,kl=.05,pairs=96,focus=True,vs_parent=.1)
        self.assertTrue(ev.passes(**args))
        for k,bad in dict(lower=.05,worst=-.021,violations=1,p99=15.1,fallback=.06,
                          kl=.051,pairs=95,focus=False,vs_parent=0.).items():
            self.assertFalse(ev.passes(**{**args,k:bad}))
        e=m.play(hall(),actions=[0,0,0,1,1,1,1])
        self.assertEqual(ev.grade(e)['navigation'],1)
        self.assertEqual(ev.grade(e)['eligible'],7)

    # FR-32 檢查新票據、總帳與監督識別，臨時替身不會消耗正式額度。
    @unittest.skipUnless(os.name=='nt','Windows 監督')
    def test_supervisor(self):
        from . import __main__ as guard
        self.assertEqual(guard.trial_root().name,guard.NAME)
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/guard.NAME
            with patch.object(guard,'trial_root',return_value=p),patch.object(guard,'ledger_path',return_value=p.with_suffix('.budget.jsonl')):
                guard.claim()
                with self.assertRaises(FileExistsError):
                    guard.claim()
                record=dict(event='start',label='walk-v4',start=time.monotonic(),cap=285,priority='BelowNormal',
                            gpu=False,cores=4,threads=1,mask=15)
                p.with_suffix('.budget.lock').write_text(str(os.getpid()))
                ledger=p.with_suffix('.budget.jsonl')
                ledger.write_text(json.dumps(record))
                with patch.object(guard,'in_job',return_value=True):
                    guard.authorized(p,os.getpid())
                    with self.assertRaises(RuntimeError):
                        guard.authorized(p,os.getpid()+1)
                    for key,bad in dict(cap=300,cores=5,label='walk-v3',gpu=True,threads=8).items():
                        ledger.write_text(json.dumps({**record,key:bad}))
                        with self.assertRaises(RuntimeError):
                            guard.authorized(p,os.getpid())
        with patch.dict(os.environ,LOCALAPPDATA='redirected'):
            with self.assertRaises(ValueError):
                guard.trial_root()

    # FR-32 完成條件看最大耗時，拒絕來源或優化器進度不符。
    def test_recipe(self):
        from . import experiment as exp
        self.assertEqual(exp.progress('imitation'),(6,6))
        self.assertEqual(exp.progress('parent'),(8,2))
        self.assertEqual(exp.progress('child'),(10,4))
        args=dict(step=torch.tensor(2.),exp_avg=torch.zeros(1),exp_avg_sq=torch.ones(1))
        exp.check_adam({0:args},[torch.ones(1)],2)
        with self.assertRaises(ValueError):
            exp.check_adam({0:args},[torch.ones(1)],4)
        b={k:{'p99_ms':1.} for k in ('control','child')}
        t=dict(total=b,families={'f':dict(models=copy.deepcopy(b))})
        r=copy.deepcopy(t)
        r['families']['f']['models']['child']['p99_ms']=19.
        self.assertEqual(exp.peak_latency(t,t,r),19.)
        self.assertFalse(exp.has_room(18,18,2))
        self.assertFalse(exp.has_room(17,18,0))
        self.assertTrue(exp.has_room(17,18,2))


# 把獨立自測的兩條連續走位和行為邊界傳給離線 JS，回傳可公開的合成事實。
def bridge():
    roads=[]
    cursor=(0,0)
    for i,kind in enumerate(('door','escape')):
        c=next(c for c in s.fixed('smoke') if c.family==kind)
        world=m.World(c)
        steps=[]
        offset=tuple(a-b for a,b in zip(cursor,c.start,strict=True))
        while not world.reason:
            obs=world.observe_local()
            row,_=world.advance(m.choose(None,obs)[0])
            step=dict(control=row.control,mask=obs[0],action=row.action)
            if row.control=='door':
                step['exit']=[x+y for x,y in zip(world.pos,offset,strict=True)]
            steps.append(step)
        if world.reason!='arrived':
            raise ValueError('整合自測路線不通')
        goal=tuple(x+y for x,y in zip(world.pos,offset,strict=True))
        roads.append(dict(start=cursor,goal=goal,destination=i+9,steps=steps))
        cursor=goal
    return dict(roads=roads,cases=[{**c,'actual':m.classify(c['frames'])} for c in m.boundaries()])


class Safety(unittest.TestCase):
    # FR-32 所有公開局即使在阻擋啟用期間仍有到終點的路，門圖不會吃掉全部步數。
    def test_reachability(self):
        for group in s.public().values():
            for c in group:
                self.assertLess(len(m.play(c).rows),112)
                if c.schedule:
                    (on,cell),(off,cleared)=c.schedule
                    self.assertLess(on,max(abs(a-b) for a,b in zip(c.start,cell,strict=True)))
                    self.assertIsNone(cleared)
                    self.assertGreater(off,on)
                    self.assertEqual(set(m._routes(c,cell)),c.cells-{cell,c.goal})
        # 較小的六個人工反例涵蓋保留組合的極端座標，不使用正式切分或驗收種子。
        from random import Random
        for size in [(12,12),(12,32),(21,26)]:
            with patch.object(s,'SIZES',(size,)*150),patch.object(s,'FAMILIES',('transfer',)*6):
                for seed in (1,2):
                    c=s._make('smoke',0,Random(seed))
                    self.assertTrue(m.play(c).rows[-1].success)
                    cell=c.schedule[0][1]
                    self.assertEqual(set(m._routes(c,cell)),c.cells-{cell,c.goal})

    # FR-32 走進帶互動端點的側室再退回，不會把該點列為已知死路。
    def test_operator_endpoint(self):
        c=hall(cells=hall().cells|{(1,1),(1,3)},links=(((1,3),(1,1),'ladder'),))
        e=m.play(c,actions=[1,3,7,3,7,1,1,1])
        self.assertNotIn('dead_end',e.tags)
        self.assertFalse(any(r.obs[7] for r in e.rows))
        world=m.World(hall())
        world.observe_local()
        for _ in range(3):
            world.advance(0)
        self.assertEqual(world.observe_local()[-1],3)
        world.advance(0)
        self.assertEqual(world.observe_local()[6],1)

    # FR-32 代步截斷本段記憶，但重走舊格不得再領整局進展。真正的新格仍有獎勵。
    def test_reward_survives_navigation(self):
        game=m.play(hall(),actions=[1,1,1,5,5,0,0,0,1,1,1])
        self.assertEqual(game.rows[8].control,'navigation')
        self.assertEqual(game.rows[9].obs[6],1)
        self.assertEqual(game.rows[2].reward,m.RULES['progress'])
        self.assertEqual(game.rows[9].reward,0.)
        self.assertEqual(game.rows[10].reward,m.RULES['progress']+m.RULES['arrival'])
        self.assertEqual(sum(r.reward>0 for r in game.rows),4)

    # FR-32 同一條路剛發現阻擋時立即切斷證據，沒有合法替代步就不得標成失誤。
    def test_no_alternative(self):
        cases={c['name']:c['frames'] for c in m.boundaries()}
        for key in ('連停','閉環2','重入'):
            frames=cases[key]
            self.assertNotEqual(m.classify([{**f,'alt':False} for f in frames]),m.ERROR)
            frames[1]['changed']=True
            self.assertNotEqual(m.classify(frames),m.ERROR)
