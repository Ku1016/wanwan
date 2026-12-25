"""FR-32、D-13　第十期離線合成檢查。不更新權重、不抽封存題。"""
import math
import random
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import torch
from walk_v4 import motion as m
from walk_v5 import escape as old

torch.set_num_threads(1)


class Maps(unittest.TestCase):
    # FR-32 核對完整尺寸池與固定圖的真實連通性，不生成未見批。
    def test_geometry(self):
        from . import scenes as s
        self.assertEqual(set(s.SIZES),{(a,b) for a in range(3,28) for b in range(39,45)})
        self.assertEqual(len(s.SIZES),150)
        for (a,b),family in zip(s.SIZES,s.FAMILIES*25,strict=True):
            if family=='door':
                self.assertLessEqual(a+b+60,108)
            if family=='bend':
                self.assertGreaterEqual(a,12)
        groups=s.public()
        self.assertEqual([len(g) for g in groups.values()],[12,18,18,6])
        self.assertEqual(len(s.audit(groups)['dev']),18)
        with self.assertRaises(ValueError):
            s.audit({**groups,'dev':groups['dev'][::-1]})
        with self.assertRaises(ValueError):
            s.batch('held',[1,2,3,3])
        for group in groups.values():
            for c in group:
                e=m.play(c)
                self.assertTrue(e.rows[-1].success)
                self.assertLess(len(e.rows),112)
                self.assertFalse(e.errors)
                self.assertGreater(max(s.span(c)),38)
                if c.family=='door':
                    self.assertEqual(sum(r.control=='wait' for r in e.rows),60)

    # FR-32 最短與最長的複合圖仍可通行，動態阻擋期間能從兩側走旁路。
    def test_transfer(self):
        from . import scenes as s
        for kind in ('transfer','moving','escape','detour'):
            for size in ((12,39),(27,44)):
                c=s.build('smoke',kind,size,random.Random(51))
                self.assertTrue(m.play(c).rows[-1].success)
                if c.schedule:
                    for _,block in c.schedule:
                        reachable=set(m._routes(c,block))|{c.goal}
                        self.assertEqual(reachable,c.cells-{block})


class Steering(unittest.TestCase):
    # FR-32 座標擴展不能讓舊輸入改值、暴露教師或截斷方向。
    def test_range(self):
        from . import escape as x
        obs=(35,1,-32,19,5,2,2,32,0,0)
        self.assertTrue(torch.equal(x.features(obs),m.features(obs)))
        big=(35,1,-44,22,*obs[4:])
        self.assertTrue(torch.equal(x.features(big),x.features((35,5,*big[2:]))))
        self.assertAlmostEqual(float(x.features(big)[0,4]),.5)
        with self.assertRaises(ValueError):
            x.features((35,1,45,*obs[3:]))

    # FR-32 重建同一父代與兩份方向證據，不得用未見題、替換分數或更新參數。
    def test_batch(self):
        from . import learn as l,scenes as s,escape as x
        from walk_v5 import learn as prior
        torch.manual_seed(1980)
        net=m.Policy()
        games=l.collect(net)
        a,b=l.samples(games,net)
        self.assertEqual(a['keys'],b['keys'])
        self.assertEqual(a['errors'],b['errors'])
        self.assertTrue((a['phi']>=b['phi']).all())
        self.assertTrue(torch.equal(a['z'],b['z']))
        self.assertTrue(math.isfinite(float(l.loss(net,games).detach())))
        self.assertEqual(l.distance(net,net,games),0.)
        self.assertEqual(prior.draw(b,True)[:64],prior.draw(b,False)[:64])
        self.assertTrue(all(b['evidence'][i].phi is not None and b['negative'][i]>0 for i in b['errors']))
        self.assertTrue(torch.equal(old.correct(b['z'],b['phi'],old.Adapter(net).weight),b['z']))
        with self.assertRaises(ValueError):
            l.verify(games[::-1])
        with self.assertRaises(ValueError):
            l.verify((replace(games[0],rows=(replace(games[0].rows[0],reward=99.),*games[0].rows[1:])),*games[1:]))
        with self.assertRaises(ValueError):
            l.verify(tuple(m.play(c) for c in s.fixed('regression')))

    # FR-32 殘差為零時可學，反向傳播不更新骨幹或改變權重。
    def test_gradient(self):
        from . import escape as x
        from walk_v5 import learn as prior
        net=m.Policy()
        rng=torch.get_rng_state()
        actor=old.Adapter(net)
        self.assertTrue(torch.equal(torch.get_rng_state(),rng))
        phi=torch.zeros(1,9,3)
        phi[0,1]=.35
        pool=dict(keys=[(0,0)],z=torch.zeros(1,9),phi=phi,errors=[0],positive=torch.tensor([2]),negative=torch.tensor([1]))
        prior.objective(pool,actor.weight,[0]*128).backward()
        self.assertGreater(float(actor.weight.grad.norm()),0.)
        self.assertTrue(all(p.grad is None for p in actor.base.parameters()))
        self.assertEqual(float(actor.weight.detach().norm()),0.)


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v7')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with patch.object(g,'trial_root',return_value=root),patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl')):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v7',cap=285,start=time.monotonic(),threads=1,cores=4,
                         mask=15,gpu=False,priority='BelowNormal')
                ledger.write_text(json.dumps(rec))
                with patch.object(g,'in_job',return_value=True):
                    g.authorized(root,os.getpid())
                    for key,value in [('gpu',True),('mask',31),('cap',300),('label','walk-v5'),('threads',2)]:
                        ledger.write_text(json.dumps({**rec,key:value}))
                        with self.assertRaises(RuntimeError):
                            g.authorized(root,os.getpid())
        with patch.dict(os.environ,LOCALAPPDATA='redirected'):
            with self.assertRaises(ValueError):
                g.trial_root()



class Budget(unittest.TestCase):
    # FR-32 兩個合法移動方向，已重複往返，只有第一個方向會再走回頭路。
    def example(self,gap=.7):
        from . import escape as x
        base=torch.tensor([-.9,gap,0.]+[-1e9]*6)
        phi=torch.zeros(9,3)
        phi[1,:]=1.
        return base,x.Evidence(phi,phi*.4,.049,False),torch.tensor([-.6,-.4,-.2])

    # FR-32 只換實扣的九期沿用相同公式，首次完全一致，差異必須來自保留的餘額。
    def test_credit(self):
        from . import escape as x
        z,info,w=self.example()
        cash=x.Meter()
        first,payment=cash.apply('refund',z,info,w)
        original=old.correct(z,info.raw*(math.sqrt(8*.049)/1.6),w)
        self.assertTrue(torch.equal(first,original))
        self.assertEqual(int(first.argmax()),1)
        self.assertGreater(payment.spent,0.)
        self.assertLess(payment.spent,.049)
        self.assertAlmostEqual(payment.left,.049-payment.spent,places=10)
        _,second=cash.apply('refund',z,info,w)
        self.assertAlmostEqual(second.cap,.049+payment.left,places=10)
        untouched=replace(info,raw=None,phi=None,cap=0.)
        scores,event=cash.apply('refund',z,replace(untouched,reset=True),w)
        self.assertTrue(torch.equal(scores,z))
        self.assertEqual((event.cap,event.spent,event.left),(0.,0.,.049))
        self.assertEqual(x.Meter().credit,0.)

    # FR-32 同一連續脫困可保留首三步的改選，不能刪除停步或變動遮罩。
    def test_sequence(self):
        from . import escape as x
        z,info,w=self.example()
        idle=replace(info,raw=None,phi=None,cap=0.)
        cash=x.Meter()
        for _ in range(4):
            cash.apply('v7_child',z,idle,w)
        for _ in range(3):
            scores,payment=cash.apply('v7_child',z,info,w)
            self.assertEqual(int(x.pick(z,scores,True)),2)
            self.assertAlmostEqual(float(scores[2]-scores[1]),.02,places=5)
            self.assertLess(payment.spent,payment.cap)
            self.assertTrue(torch.equal(scores[3:],z[3:]))
            self.assertAlmostEqual(float(z.softmax(-1)[0]),float(scores.softmax(-1)[0]),places=6)
        z[0]=1.1
        scores,_=cash.apply('v7_child',z,info,w)
        self.assertEqual(int(x.pick(z,scores,True)),0)

    # FR-32 未充足時縮到可負擔，逐幀驗證且能抓到偽造餘額與錯扣。
    def test_check(self):
        from . import escape as x,learn as l
        z,info,w=self.example(1.1)
        cash=x.Meter()
        seq=[replace(info,reset=i%13==0) for i in range(80)]
        result,charges=zip(*(cash.apply('v7_control',z,r,w) for r in seq))
        a=z.repeat(len(seq),1)
        b=torch.stack(result)
        self.assertGreater(charges[0].spent,.046)
        stats=l.audit(a,b,seq,charges)
        self.assertLessEqual(stats['prefix_max'],.049001)
        self.assertEqual(stats['segments'],7)
        for k in ('spent','left','cap'):
            forged=replace(charges[0],**{k:getattr(charges[0],k)+.001})
            with self.assertRaises(ValueError):
                l.audit(a,b,seq,[forged,*charges[1:]])
        with self.assertRaises(ValueError):
            l.audit(a,b,seq,charges[1:])
        with self.assertRaises(ValueError):
            cash.apply('v7_child',z,info,w*float('nan'))

    # FR-32 未觸發不變，非政策控制中斷後不能攜帶餘額。
    def test_reset(self):
        from . import escape as x
        z,info,w=self.example()
        cash=x.Meter()
        for _ in range(12):
            cash.apply('v7_child',z,replace(info,raw=None,phi=None,cap=0.),w)
        self.assertGreater(cash.credit,.32)
        cash.reset()
        self.assertEqual(cash.credit,0.)
        _,first=cash.apply('v7_child',z,info,w)
        self.assertEqual(first.cap,.049)
        with self.assertRaises(ValueError):
            cash.apply('v6_child',z,info,w)


class Evaluation(unittest.TestCase):
    # FR-32 連續第二、三步以實際連續觸發計，停用、換目標和控制邊界都要分段。
    def test_streak(self):
        from . import escape as x,evaluate as ev
        phi=torch.ones(9,3)
        rows=[]
        for i,change in enumerate([1,1,0,1,1,0,0,1,1,1]):
            raw=None if i==5 else phi
            info=x.Evidence(raw,raw,0.,i in (0,4,9))
            rows.append((i,dict(parent=1,v7_child=1+change),info))
        self.assertEqual(ev.streak(rows,'v7_child'),
                         dict(seen=[4,2,2,1],changed=[3,2,1,1],longest=2))

    # FR-32 一段觸發有三個合法方向，要同時保住勝過另外兩個方向的分差。
    def test_three_choices(self):
        from . import escape as x
        z=torch.tensor([-.5,.8,.78,0.]+[-1e9]*5)
        delta=torch.tensor([-1.4,-.9,0.]+[0.]*5)
        scale=x.trim(z,delta)
        self.assertAlmostEqual(scale,.8/.9,places=6)
        self.assertEqual(int((z[1:]+delta*scale).argmax()),2)
        self.assertAlmostEqual(float((z[1:]+delta*scale).max()-(z[2]+delta[1]*scale)),.02,places=6)

    # FR-32 自測限定同一權重與正確決策身分，預測受改動時必須拒絕重演。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),8)
        self.assertNotEqual(ids['refund'],ids['v6_child'])
        with self.assertRaises(ValueError):
            ev.versions({**models,'refund':old.Adapter(m.Policy())})
        cases=s.fixed('smoke')
        locked=ev.predict(cases,models)
        data=ev.replay(cases,models,locked)
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(set(item['refs']),set(ev.REFS))
            self.assertTrue(all(r['first'] is None for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        self.assertEqual(data['violations'],0)
        locked['games'][0]['actions']['refund'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)

    # FR-32 不讓五個參照少一個、兩個版本同路和勝負同分混在一起。
    def test_pairs(self):
        from . import evaluate as ev
        from policy_v1.schema import digest
        self.assertEqual(len(ev.REFS),5)
        actions={k:[1,2] for k in ev.NAMES}
        actions['parent']=[1]
        actions['v6_child']=[2,1]
        locked=dict(games=[dict(source='a',step_ms=50,actions=actions)])
        rows={k:dict(steps=len(a),arrived=int(k!='parent'),reason='timeout' if k=='parent' else 'arrived')
              for k,a in actions.items()}
        data=dict(n=1,proof=digest(locked),details=[rows])
        r=ev.comparisons(locked,data)[0]['refs']
        self.assertEqual(r['parent']['delta'],1)
        self.assertEqual(r['parent']['first'],dict(step=1,child=2,other=None))
        self.assertEqual(r['v6_child']['delta'],0)
        self.assertEqual(r['v6_child']['first']['step'],0)
        self.assertIsNone(r['refund']['first'])
        rows['refund']['steps']=1
        with self.assertRaises(ValueError):
            ev.comparisons(locked,data)

    # FR-32 每項門檻獨立生效，增加抵達仍不可掩蓋連續脫困失敗。
    def test_gate(self):
        from . import experiment as ex
        opts=dict(lower=.06,worst=-.02,violations=0,p99=15.,fallback=.05,kl=.05,pairs=96,focus=True,
                  vs_parent=.1,vs_prior=.1,vs_ninth=.1,autonomous=True,loops=True,navigation=True,drift=True,
                  consecutive=True)
        self.assertTrue(ex.passes(**opts))
        for key,val in dict(lower=.05,worst=-.021,violations=1,p99=15.1,fallback=.051,kl=.051,pairs=95,
                            focus=False,vs_parent=0.,vs_prior=0.,vs_ninth=0.,autonomous=False,loops=False,
                            navigation=False,drift=False,consecutive=False).items():
            self.assertFalse(ex.passes(**{**opts,key:val}),key)

    # FR-32 逐步參數與任何未核准欄位不得帶入摘要。
    def test_fields(self):
        from . import experiment as ex
        item=dict(loss=2.,step={'kl':.01},total={'mean':.01},weight=[1.,2.,3.],state={'x':0})
        self.assertEqual(ex.metrics([item]),[dict(loss=2.,step=item['step'],total=item['total'])])


# 只建立記憶體內的未訓練物件，兩個診斷角色共用相同物件。
def untrained():
    import copy
    a=m.Policy()
    b=old.Adapter(a)
    c=old.Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v5_child=b,v6_child=c,
                refund=c,v7_control=old.Adapter(a),v7_child=b)


# 產生新的合成片段及連續路線，只依可見資訊與固定自測圖，不讀正式題或權重。
def bridge():
    from . import scenes as s
    from walk_v6 import pauses as p
    from walk_v6.test_walk import path,pause_cases
    cases=[]
    for case in m.boundaries():
        frames=[{**f,'p':(f['p'][1]+61,57-f['p'][0]),'q':(f['q'][1]+61,57-f['q'][0]),
                 'mask':137 if f['mask']==35 else f['mask']} for f in case['frames']]
        cases.append(dict(name=case['name'],frames=frames,want=case['want'],actual=m.classify(frames)))
    for name,points,events,want in [
            ('短停一步',[0,0,1,2],(),m.STYLE),('短停兩步',[0,0,0,1,2],(),m.STYLE),
            ('回看又遇新資訊',[0,1,0,1,0,1,2],(2,),m.STYLE),
            ('確定重複',[0,1,0,1,0,1,0],(),m.ERROR),
            ('視線不足',[0,0,0],(),m.UNKNOWN)]:
        frames=[dict(p=(p,-8),q=(q,-8),control='policy',complete=True,mask=35,single=False,
                     progress=q>max(points[:i+1]),changed=i in events,alt=q<=p)
                for i,(p,q) in enumerate(zip(points,points[1:]))]
        cases.append(dict(name=name,frames=frames,want=want,actual=m.classify(frames)))
    cursor=(0,0)
    roads=[]
    for i,family in enumerate(('door','escape')):
        c=next(c for c in s.fixed('smoke') if c.family==family)
        w=m.World(c)
        steps=[]
        dx,dy=cursor[0]-c.start[0],cursor[1]-c.start[1]
        while not w.reason:
            obs=w.observe_local()
            r,_=w.advance(m.choose(None,obs)[0])
            step=dict(action=r.action,mask=obs[0],control=r.control)
            if r.control=='door':
                step['exit']=(w.pos[0]+dx,w.pos[1]+dy)
            steps.append(step)
        if w.reason!='arrived':
            raise ValueError('自測路線未到目的地')
        goal=(w.pos[0]+dx,w.pos[1]+dy)
        roads.append(dict(start=cursor,goal=goal,destination=i+10,steps=steps))
        cursor=goal
    stale=path([3,3,4])
    stale[1]['age']=151
    manual=path([3,3,4])
    manual[1]['control']='manual'
    pairs=pause_cases()+[('雙停再觀察',path([0,0,0,1,1,2]),['style','style']),
                         ('閉環後雙停',path([2,1,2,1,2,2,2,3]),['stuck']),
                         ('過期後移動',stale,['unknown']),('接管後移動',manual,['unknown'])]
    pauses=[]
    for name,rows,want in pairs:
        frames=[{**r,'p':(53,-r['p'][0]+12),'q':(53,-r['q'][0]+12),'mask':137} for r in rows]
        pauses.append(dict(name=name,frames=frames,want=want,actual=p.detect(frames)))
    return dict(roads=roads,cases=cases,pauses=pauses)
