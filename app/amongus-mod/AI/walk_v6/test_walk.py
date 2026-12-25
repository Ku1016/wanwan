"""FR-32、D-13　第九期離線合成檢查。不更新權重、不抽封存題。"""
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
        self.assertEqual(set(s.SIZES),{(a,b) for a in range(5,30) for b in range(33,39)})
        self.assertEqual(len(s.SIZES),150)
        for (a,b),family in zip(s.SIZES,s.FAMILIES*25,strict=True):
            if family=='door':
                self.assertLessEqual(a+b+60,104)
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
                self.assertGreater(max(s.span(c)),32)
                if c.family=='door':
                    self.assertEqual(sum(r.control=='wait' for r in e.rows),60)

    # FR-32 最短與最長的複合圖仍可通行，動態阻擋期間能從兩側走旁路。
    def test_transfer(self):
        from . import scenes as s
        for kind in ('transfer','moving','escape','detour'):
            for size in ((12,33),(29,38)):
                c=s.build('smoke',kind,size,random.Random(49))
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
        big=(35,1,-38,19,*obs[4:])
        self.assertTrue(torch.equal(x.features(big),x.features((35,5,*big[2:]))))
        self.assertAlmostEqual(float(x.features(big)[0,4]),.5)
        with self.assertRaises(ValueError):
            x.features((35,1,39,*obs[3:]))

    # FR-32 方向分散造成停留意外變成首選時，分層決策仍遵循父代是否繼續走。
    def test_stop(self):
        from . import escape as x
        base=torch.tensor([[.34,.52,.14],[.4,.31,.29]]).log()
        scores=torch.tensor([[.34,.33,.33],[.4,.55,.05]]).log()
        self.assertEqual(x.pick(base,scores,False).tolist(),[0,1])
        self.assertEqual(x.pick(base,scores,True).tolist(),[1,0])
        self.assertTrue(torch.equal(x.pick(base,base,True),base.argmax(-1)))

    # FR-32 惡劣連續繞圈下逐前綴檢查預算，停留、事件及接管分別處理。
    def test_prefix(self):
        from . import escape as x
        history=x.History()
        used=0.
        for i in range(100):
            obs=(35,1,13-i%2,1,0,0,0,0,0,0)
            info=history.before(obs,False)
            self.assertEqual(info.raw is not None,i>=4)
            if info.phi is not None:
                self.assertLessEqual(float(info.phi.max())**2*1.6**2/8,info.cap+1e-6)
            used+=info.cap
            self.assertLessEqual(used,(i+1)*.049+1e-7)
            history.advance(obs,1 if i%2==0 else 5)
        self.assertAlmostEqual(used,4.9)
        self.assertIsNone(history.before(obs,True).phi)
        history.advance(obs,1)
        self.assertFalse(history.tail)
        self.assertAlmostEqual(history.credit,.049)
        self.assertIsNone(history.before((1,0,*obs[2:-1],3),False).phi)
        self.assertEqual(history.credit,0.)

    # FR-32 完整的實採軌跡、首選與重演必須一致，策略不能偷看導航。
    def test_policy(self):
        from . import escape as x,scenes as s
        torch.manual_seed(279)
        net=m.Policy()
        c=s.fixed('smoke')[0]
        parent=x.rollout(c,net)
        self.assertEqual(parent,x.rollout(c,x.Pilot(net)))
        self.assertEqual(parent,x.rollout(c,old.Adapter(net)))
        self.assertEqual(len(x.prefixes(c,parent)),len(parent.rows))
        with self.assertRaises(ValueError):
            x.prefixes(c,replace(parent,rows=parent.rows[:-1]))
        self.assertTrue(any(abs(r.obs[2])>32 or abs(r.obs[3])>32 for r in parent.rows))


class Learning(unittest.TestCase):
    # FR-32 一段未用完的漂移空間不能補另一段的超額。
    def test_segment(self):
        from . import learn as l,escape as x
        a=torch.zeros(10,9)
        b=a.clone()
        b[-1,2]=1.15
        states=[x.Evidence(None,None,0.,i==0) for i in range(9)]
        last=x.Evidence(torch.ones(9,3),torch.ones(9,3),.32,False)
        self.assertLess(l.certify(a,b,states+[last])['prefix_max'],.049)
        with self.assertRaises(ValueError):
            l.certify(a,b,states+[replace(last,reset=True)])
        with self.assertRaises(ValueError):
            l.certify(a,b,states+[replace(last,cap=.01)])
        with self.assertRaises(ValueError):
            l.certify(a,b,states+[states[-1]])

    # FR-32 重建同一父代與兩份方向證據，不得用未見題、替換分數或更新參數。
    def test_batch(self):
        from . import learn as l,scenes as s,escape as x
        from walk_v5 import learn as prior
        torch.manual_seed(1979)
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
        self.assertTrue(torch.equal(old.correct(b['z'],b['phi'],x.Pilot(net).weight),b['z']))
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
        actor=x.Pilot(net)
        self.assertTrue(torch.equal(torch.get_rng_state(),rng))
        phi=torch.zeros(1,9,3)
        phi[0,1]=.35
        pool=dict(keys=[(0,0)],z=torch.zeros(1,9),phi=phi,errors=[0],positive=torch.tensor([2]),negative=torch.tensor([1]))
        prior.objective(pool,actor.weight,[0]*128).backward()
        self.assertGreater(float(actor.weight.grad.norm()),0.)
        self.assertTrue(all(p.grad is None for p in actor.base.parameters()))
        self.assertEqual(float(actor.weight.detach().norm()),0.)


# 只提供局部證據，不給最終勝負或題目身分。
def path(points):
    return [dict(p=(a,0),q=(b,0),control='policy',alt=b<=a,single=False,mask=35,
                 changed=False,complete=True,progress=b>max(points[:i+1]))
            for i,(a,b) in enumerate(zip(points,points[1:]))]


# FR-32 同樣停一步時，以局部進展、閉環、等待等證據區分。
def pause_cases():
    loop=path([1,0,1,0,1,1,2])
    missing=path([0,0,1])
    missing[1]['complete']=False
    event=path([0,0,1])
    event[1]['changed']=True
    nav=path([0,0,1])
    nav[1]['control']='navigation'
    later=path([0,0,1,2])
    later[2]['control']='navigation'
    door=path([0,0,1])
    door[0]['control']='wait'
    return [('單停前進',path([0,0,1]),['style']),('雙停前進',path([0,0,0,1]),['style']),
            ('閉環後停',loop,['stuck']),('停了又繞',path([1,1,0,1,0,1]),['stuck']),
            ('三步停滯',path([0,0,0,0,1]),['stuck']),('接著代步',nav,['stuck']),
            ('稍後代步',later,['style']),('等待鎖',door,[]),('缺幀',missing,['unknown']),
            ('事件切斷',event,['unknown']),('無下文',path([0,0]),['unknown']),
            ('一次折返',path([1,0,1,1,2]),['style'])]


class Pauses(unittest.TestCase):
    # FR-32 結局不能代替相鄰證據，連續兩幀歸在同一段。
    def test_cases(self):
        from . import pauses as p
        for name,frames,want in pause_cases():
            self.assertEqual([s['kind'] for s in p.detect(frames)],want,name)
        self.assertEqual(p.detect(path([0,0,0,1])),[dict(start=0,frames=2,kind='style')])
        self.assertEqual(p.detect(path([0,0,1,1,2]))[1]['start'],2)

    # FR-32 超出視窗的進展、跨控制及斷軌都不能替停頓提供理由。
    def test_window(self):
        from . import pauses as p
        frames=path([0,0]+list(range(1,15)))
        for f in frames[1:13]:
            f['progress']=False
        self.assertEqual(p.detect(frames)[0]['kind'],'unknown')
        for key,value in [('p',(4,3)),('control','manual'),('age',151)]:
            frames=path([0,0,1])
            frames[1][key]=value
            self.assertEqual(p.detect(frames)[0]['kind'],'unknown')
        nop=path([0,0,0,0,1])
        for f in nop:
            f['alt']=False
        self.assertEqual(p.detect(nop)[0]['kind'],'unknown')


# 產生新的合成片段及連續路線，只依可見資訊與固定自測圖，不讀正式題或權重。
def bridge():
    from . import scenes as s,pauses as p
    cases=[]
    for case in m.boundaries():
        frames=[{**f,'p':(f['p'][1]+21,39-f['p'][0]),'q':(f['q'][1]+21,39-f['q'][0]),
                 'mask':137 if f['mask']==35 else f['mask']} for f in case['frames']]
        cases.append(dict(name=case['name'],frames=frames,want=case['want'],actual=m.classify(frames)))
    for name,path,events,want in [
            ('短停一步',[0,0,1,2],(),m.STYLE),('短停兩步',[0,0,0,1,2],(),m.STYLE),
            ('回看又遇新資訊',[0,1,0,1,0,1,2],(2,),m.STYLE),
            ('確定重複',[0,1,0,1,0,1,0],(),m.ERROR),
            ('視線不足',[0,0,0],(),m.UNKNOWN)]:
        frames=[dict(p=(p,1),q=(q,1),control='policy',complete=True,mask=35,single=False,
                     progress=q>max(path[:i+1]),changed=i in events,alt=q<=p)
                for i,(p,q) in enumerate(zip(path,path[1:]))]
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
        roads.append(dict(start=cursor,goal=goal,destination=i+9,steps=steps))
        cursor=goal
    pauses=[dict(name=n,frames=f,want=w,actual=p.detect(f)) for n,f,w in pause_cases()]
    return dict(roads=roads,cases=cases,pauses=pauses)


# 回傳未訓練六版供自測，不讀存檔。
def untrained():
    from . import escape as x
    parent=m.Policy().eval()
    return dict(fixed=None,imitation=m.Policy(),parent=parent,v5_child=old.Adapter(parent),
                v6_control=x.Pilot(parent),v6_child=x.Pilot(parent))


class Scoring(unittest.TestCase):
    # FR-32 六版先各自決策、再驗證重演，攔截來源、步號、建議、動作及版本的變造。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        import copy
        nets=untrained()
        cases=s.fixed('smoke')
        record=ev.predict(cases,nets)
        result=ev.replay(cases,nets,record)
        self.assertEqual(result['n'],6)
        self.assertEqual(result['total']['fixed']['arrived'],6)
        self.assertEqual(result['total']['v5_child'],result['total']['parent'])
        self.assertEqual(result['drift']['paired']['selected'],0)
        self.assertEqual(result['total']['v6_child'],result['total']['parent'])
        self.assertTrue(all(result['drift'][v]['prefix_max']==0 for v in ev.NAMES[-2:]))
        self.assertEqual(len(result['pauses']),6)
        self.assertEqual(sum(g['games'] for g in result['outcomes']['v6_child'].values()),6)
        self.assertEqual(result['violations'],0)
        for key in ('versions','votes','actions','source','step_ms','trajectory'):
            bad=copy.deepcopy(record)
            if key=='versions':
                bad[key]['v5_child']='other'
            else:
                bad['games'][0][key]=None
            with self.assertRaises(ValueError):
                ev.replay(cases,nets,bad)
        with self.assertRaises(ValueError):
            ev.replay(cases[::-1],nets,record)

    # FR-32 真正無代步且有歷史證據的新增抵達才能算自主，不能把停住後救回列為成功。
    def test_credit(self):
        from . import evaluate as ev,scenes as s
        import copy
        self.assertTrue(ev.autonomous(0,True,True))
        for row in [(1,True,True),(0,False,True),(0,True,False)]:
            self.assertFalse(ev.autonomous(*row))

    # FR-32 逐族計時和整體樣本數不能以單張圖取代。
    def test_timing(self):
        from . import evaluate as ev,scenes as s
        import copy
        profile=ev.timing(s.fixed('smoke'),untrained())
        self.assertEqual(len(profile['families']),6)
        for k in ev.NAMES:
            self.assertEqual(profile['total'][k]['samples'],600)
            for group in profile['families'].values():
                self.assertEqual(group['models'][k]['samples'],100)
                self.assertGreater(group['models'][k]['first_ms'],0)

    # FR-32 漂移門檻要求逐步、累計及非觸發保護，空證據不可當成改善。
    def test_drift(self):
        from . import evaluate as ev,scenes as s
        import copy
        args=dict(kl=.3,mean=.04,quiet=0.,stay_mean=.01)
        self.assertTrue(ev.safe(**args))
        for key,value in [('kl',.351),('mean',.051),('quiet',.01),('stay_mean',.021),('mean',float('nan'))]:
            self.assertFalse(ev.safe(**{**args,key:value}))


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v6')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with patch.object(g,'trial_root',return_value=root),patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl')):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v6',cap=285,start=time.monotonic(),threads=1,cores=4,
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

    # FR-32 儲存入口不產生舊切分，不允許重開或覆寫，測試只寫臨時空白 JSON。
    def test_storage(self):
        from . import experiment as ex
        import tempfile
        from policy_v1 import files
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/'policy-v1-fixture'
            with patch.object(files.dataset,'partitions',side_effect=AssertionError),patch.object(files,'isolated',return_value=root):
                store=ex.Storage(root)
                self.assertEqual(store.runs,root/'models'/'runs')
                with self.assertRaises(FileExistsError):
                    ex.Storage(root)
                run=store.runs/'policy-v1-123'
                run.mkdir()
                store.write(run,'blank.json',{})
                with self.assertRaises(FileExistsError):
                    store.write(run,'blank.json',{})

    # FR-32 只用記憶體內的未訓練物件核對格式與回復，刻意改動動量、版本及亂數應拒絕。
    def test_restore(self):
        from . import experiment as ex
        import copy
        import numpy as np
        net=m.Policy()
        rng=np.random.default_rng(22)
        opt=torch.optim.Adam(net.parameters(),lr=ex.old.SET['lr'])
        for p in net.parameters():
            opt.state[p]=dict(step=torch.tensor(2.),exp_avg=torch.zeros_like(p),exp_avg_sq=torch.zeros_like(p))
        state=dict(model=net.state_dict(),optimizer=opt.state_dict(),python=random.getstate(),
                   torch=torch.get_rng_state(),numpy=rng.bit_generator.state)
        sig=ex.signature(net)
        restored,adam=ex.unpack(state,sig,rng)
        self.assertEqual(sig,ex.signature(restored))
        self.assertEqual(len(adam.state),len(opt.state))
        with self.assertRaises(ValueError):
            ex.unpack(state,'wrong',rng)
        with self.assertRaises(ValueError):
            ex.unpack({**state,'python':None},sig,rng)
        bad=copy.deepcopy(state)
        bad['optimizer']['state'][0]['exp_avg_sq'].fill_(-1.)
        with self.assertRaises(ValueError):
            ex.unpack(bad,sig,rng)

    # FR-32 配對下界須嚴格大於五個百分點，沒有自主證據或有退步不能判改善。
    def test_gate(self):
        from . import experiment as ex
        opts=dict(lower=.06,worst=-.02,violations=0,p99=15.,fallback=.05,kl=.05,pairs=96,focus=True,
                  vs_parent=.1,vs_prior=.1,autonomous=True,loops=True,navigation=True,drift=True)
        self.assertTrue(ex.passes(**opts))
        for key,val in dict(lower=.05,worst=-.021,violations=1,p99=15.1,fallback=.051,kl=.051,pairs=95,
                            focus=False,vs_parent=0.,vs_prior=0.,autonomous=False,loops=False,navigation=False,drift=False).items():
            self.assertFalse(ex.passes(**{**opts,key:val}))



    # FR-32 同時檢查代步幀數及比例，不能靠分母變多過關，基準為零時須維持。
    def test_reduction(self):
        from . import experiment as ex
        self.assertTrue(ex.reduced(0,0))
        self.assertTrue(ex.reduced(5,3))
        self.assertFalse(ex.reduced(5,5))
        self.assertFalse(ex.reduced(0,1))
        self.assertFalse(ex.reduced(1,None))


class Attribution(unittest.TestCase):
    # FR-32 逐個基準比第一個方向分歧，任何代步都不能算全程自主。
    def test_gain(self):
        from . import evaluate as ev,scenes as s,escape as x
        from types import SimpleNamespace
        c=s.fixed('smoke')[0]
        # 回傳只含本測試所用欄位的實採資料。
        def route(actions):
            return SimpleNamespace(rows=[SimpleNamespace(action=a,control='policy',obs=(35,5,4,0)) for a in actions])
        routes=dict(parent=route([5,5]),v5_child=route([1,5]),v6_control=route([5,1]),v6_child=route([1,1]))
        totals={k:dict(navigation=0,arrived=int(k=='v6_child')) for k in routes}
        active=SimpleNamespace(phi=True)
        with patch.object(x,'prefixes',return_value=[active,active]):
            result=ev.gain(c,routes,totals)
            self.assertTrue(result['autonomous'])
            self.assertEqual(result['first']['v5_child']['step'],1)
            self.assertEqual(result['first']['parent']['step'],0)
            totals['v6_child']['navigation']=1
            self.assertFalse(ev.gain(c,routes,totals)['autonomous'])

    # FR-32 相同分數和簽章也不能互換八期及九期的首選方式。
    def test_roles(self):
        from . import evaluate as ev
        nets=untrained()
        nets['v5_child'],nets['v6_control']=nets['v6_control'],nets['v5_child']
        with self.assertRaises(ValueError):
            ev.versions(nets)


class Audit(unittest.TestCase):
    # FR-32 交接摘要只保留損失和統計，舊版及未來外加的欄位不能帶出。
    def test_metrics(self):
        from . import experiment as ex
        item=dict(loss=1.,step={'kl':.001},total={'mean':.005},weight=[1.,2.,3.],extra=[4.])
        self.assertEqual(ex.metrics([item]),[dict(loss=1.,step={'kl':.001},total={'mean':.005})])
        self.assertEqual(len(item['weight']),3)

    # FR-32 三個參照均須記錄，逾時落敗和同結果異路徑也要留首個分歧。
    def test_pairs(self):
        from . import evaluate as ev
        from policy_v1.schema import digest
        actions=dict(parent=[1,5],v5_child=[1,3],v6_control=[1,5,3],v6_child=[1,5])
        counts={k:dict(steps=len(seq),arrived=int(k=='v5_child'),
                       reason='arrived' if k=='v5_child' else 'timeout') for k,seq in actions.items()}
        locked=dict(games=[dict(source='test',actions=actions,step_ms=50)])
        result=dict(n=1,proof=digest(locked),details=[counts])
        row,=ev.comparisons(locked,result)
        self.assertEqual(row['source'],'test')
        self.assertEqual(set(row['refs']),set(ev.REFS))
        self.assertIsNone(row['refs']['parent']['first'])
        self.assertEqual(row['refs']['parent']['delta'],0)
        self.assertEqual(row['refs']['v5_child']['delta'],-1)
        self.assertEqual(row['refs']['v5_child']['first'],dict(step=1,child=5,other=3))
        self.assertEqual(row['refs']['v6_control']['first'],dict(step=2,child=None,other=3))
        with self.assertRaises(ValueError):
            ev.comparisons(locked,{**result,'details':[]})
        with self.assertRaises(ValueError):
            ev.comparisons(locked,{**result,'proof':'tampered'})
        counts['parent']['steps']=1
        with self.assertRaises(ValueError):
            ev.comparisons(locked,result)

    # FR-32 不讀權重，走公開自測路徑驗證輸出已納入每一局的三組比較。
    def test_integrated(self):
        from . import scenes as s,evaluate as ev
        nets=untrained()
        cases=s.fixed('smoke')
        locked=ev.predict(cases,nets)
        report=ev.replay(cases,nets,locked)
        self.assertEqual(report['comparisons'],ev.comparisons(locked,report))
        self.assertEqual(len(report['comparisons']),6)
        self.assertTrue(all(r['first'] is None for row in report['comparisons'] for r in row['refs'].values()))
