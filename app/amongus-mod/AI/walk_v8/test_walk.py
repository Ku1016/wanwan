"""FR-32、D-13　第十一期離線合成檢查。不更新權重、不抽封存題。"""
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


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v8')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with patch.object(g,'trial_root',return_value=root),patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl')):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v8',cap=285,start=time.monotonic(),threads=1,cores=4,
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



class Maps(unittest.TestCase):
    # FR-32 舊版位移不重用。公開路線的終點可達，不能以超時替代完成。
    def test_fresh(self):
        from . import scenes as s
        from walk_v6 import scenes as six
        from walk_v7 import scenes as seven
        self.assertEqual(len(set(s.SIZES)),150)
        self.assertFalse(set(s.SIZES)&(set(six.SIZES)|set(seven.SIZES)))
        for family,(a,b) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            self.assertTrue(33<=b<=44 and a<=b)
            if family=='door':
                self.assertLess(a+b+60,112)
            if family in ('detour','bend'):
                self.assertLessEqual(a+b,72)
        groups=s.public()
        self.assertEqual(sum(map(len,s.audit(groups).values())),54)
        for batch in groups.values():
            for c in batch:
                e=m.play(c)
                self.assertTrue(e.rows[-1].success and len(e.rows)<112 and not e.errors)
        with self.assertRaises(ValueError):
            s.audit({**groups,'dev':groups['dev'][::-1]})
        with self.assertRaises(ValueError):
            s.batch('held',[0,0,0,0])

    # FR-32 新通道只查隔離玩具結構。兩條旁路各自能走，交錯折彎不可走直線。
    def test_topology(self):
        from . import scenes as s
        for family in ('detour','transfer'):
            for seed in range(8):
                c=s.build('smoke',family,(25,34),random.Random(seed))
                self.assertFalse(s.novel(c))
                new=s.reshape(c)
                self.assertTrue(s.novel(new))
                self.assertNotEqual(new.geometry,c.geometry)
                self.assertTrue(m.play(new).rows[-1].success)
                point=s.coordinates(c)
                self.assertNotIn(point(18,0),new.cells)
                for y in ((2,-3) if family=='transfer' else (2,)):
                    blocked=point(18,y)
                    self.assertIn(blocked,new.cells)
                    self.assertEqual(new.start in m._routes(new,blocked),family=='transfer')
                    self.assertFalse(s.novel(replace(new,cells=new.cells-{blocked})))
                with self.assertRaises(ValueError):
                    s.reshape(new)


# 只用兩個相鄰格及直線出口，第三個方向代表曾經走過的其他路徑。
def oscillate(n,mask_change=-1):
    from . import escape as x
    history=x.History()
    rows=[]
    for i in range(n+1):
        obs=(35 if i!=mask_change else 39,1,12-i%2,3,0,0,0,0,0,0)
        rows.append(history.before(obs,False))
        history.advance(obs,1 if i%2==0 else 5)
    return rows,history


class Rescue(unittest.TestCase):
    # FR-32 只有走完三圈後才改長期證據，五步週期能輪流觸及兩端。
    def test_evidence(self):
        from . import escape as x
        rows,_=oscillate(21)
        self.assertEqual([r.span for r in rows],list(range(22)))
        self.assertTrue(all(x.local(r) is r for r in rows[:6]))
        self.assertIsNotNone(rows[4].raw)
        self.assertTrue(all(r.raw is not None for r in rows[6:]))
        self.assertEqual([i for i in range(6,22) if x.local(rows[i]).raw is not None],[10,15,20])
        self.assertEqual(x.local(rows[10]).raw[1].tolist(),[1.,1.,1.])
        self.assertEqual(x.local(rows[15]).raw[5].tolist(),[1.,1.,1.])
        self.assertEqual(float(x.local(rows[10]).raw.sum()),3.)
        changed,_=oscillate(12,7)
        self.assertLess(changed[10].span,6)

    # FR-32 一步短停、換邊、控制鎖或事前可見事件即清掉累計往返。
    def test_breaks(self):
        from . import escape as x
        obs=(35,5,11,3,1,0,0,0,0,0)
        for action in (0,1):
            _,h=oscillate(8)
            h.before(obs,False)
            h.advance(obs,action)
            self.assertLessEqual(h.span,1)
        for reason in (0,3):
            _,h=oscillate(8)
            r=h.before(obs if not reason else (1,0,*obs[2:-1],reason),not reason)
            self.assertTrue(r.reset)
            self.assertEqual(r.span,0)
            self.assertIsNone(x.local(r).raw)

    # FR-32 暫留幀照常採父代，餘額與逐幀 KL 要能獨立核算，不容串帳。
    def test_meter(self):
        from . import escape as x,learn as l
        rows,_=oscillate(22)
        cash=x.Meter()
        z=torch.tensor([-.9,1.1,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        w=torch.tensor([-.4,-.4,-.4])
        local=[x.local(r) for r in rows]
        out,pay=zip(*(cash.apply('v7_child',z,r,w) for r in local))
        self.assertTrue(all(torch.equal(z,out[i]) and pay[i].spent==0 for i in range(6,10)))
        self.assertGreaterEqual(pay[10].cap,.245-1e-8)
        self.assertEqual(int(out[10].argmax()),5)
        a=z.repeat(len(rows),1)
        check=l.audit(a,torch.stack(out),local,pay)
        self.assertLessEqual(check['prefix_max'],.049001)
        with self.assertRaises(ValueError):
            l.audit(a,torch.stack(out),local,[replace(pay[0],left=.9),*pay[1:]])

    # FR-32 開發資料拒收回歸軌跡，首選互動逐步重現且不改模型。
    def test_pool(self):
        from . import scenes as s,learn as l
        from policy_v1.model import signature
        torch.manual_seed(1881)
        parent=m.Policy()
        version=signature(parent)
        games=l.collect(parent)
        pool=l.samples(games,parent)
        self.assertEqual(len(pool['keys']),len(pool['evidence']))
        self.assertTrue(all(r.span>=0 for r in pool['evidence']))
        self.assertEqual(version,signature(parent))
        with self.assertRaises(ValueError):
            l.verify(tuple(m.play(c) for c in s.fixed('regression')))
        with self.assertRaises(ValueError):
            l.verify(games[::-1])


# 只用記憶體中的未訓練模型確認七個執行角色。
def untrained():
    import copy
    a=m.Policy()
    b=old.Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v5_child=b,v7_child=b,
                v8_control=old.Adapter(a),v8_child=b)


class Evaluation(unittest.TestCase):
    # FR-32 同權重須標記決策身分，重演不得接受竄改或漏算對照。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),7)
        self.assertNotEqual(ids['v8_child'],ids['v7_child'])
        with self.assertRaises(ValueError):
            ev.versions({**models,'v7_child':old.Adapter(m.Policy())})
        cases=s.fixed('smoke')
        locked=ev.predict(cases,models)
        data=ev.replay(cases,models,locked)
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(len(item['refs']),4)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v8_child'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)

    # FR-32 抵達和無代步抵達分開，任何一方較好都不可被另一方的差距抵消。
    def test_gate(self):
        from . import experiment as ex
        a=dict(arrived=88,direct=86,navigation=2,fallback=.003,loop=15,loop_games=4,
               loop_timeout=0,long_frames=2)
        b={**a,'direct':87,'navigation':1,'fallback':.002}
        perfect={**b,'direct':88,'navigation':0,'fallback':0.}
        self.assertTrue(ex.progress(a,b,perfect))
        self.assertTrue(ex.progress(a,b,b))
        self.assertFalse(ex.progress(b,b,b))
        for k,v in dict(arrived=87,direct=86,navigation=2,fallback=.004,loop=16,loop_games=5,
                        loop_timeout=1,long_frames=3).items():
            self.assertFalse(ex.progress(a,b,{**perfect,k:v}),k)
        self.assertFalse(ex.progress(b,a,{**perfect,'navigation':2}))
        self.assertFalse(ex.progress(a,b,{**perfect,'fallback':float('nan')}))

    # FR-32 人工插停只能報成受控案例，三步遇導航、雙步後有進展的結局須區分。
    def test_pauses(self):
        data=bridge()
        self.assertEqual(len(data['probes']),24)
        self.assertEqual({r['steps'] for r in data['probes']},{0,1,2,3})
        for row in data['probes']:
            self.assertEqual(row['kinds'],[[],['style'],['style'],['stuck']][row['steps']])
            self.assertEqual(row['navigation'],int(row['steps']==3))
        for row in data['pauses']:
            self.assertEqual([r['kind'] for r in row['actual']],row['want'],row['name'])


# 在同一合成起點走一步後插停，之後恢復固定參照路線，不進正式成績。
def controlled(c,n):
    world=m.World(c)
    frames=[]
    while not world.reason:
        obs=world.observe_local()
        action=0 if 1<=len(frames)<=n else obs[1]
        _,f=world.advance(action)
        frames.append(f)
    if world.reason!='arrived':
        raise ValueError('短停受控路線未完成')
    return frames


# 新的方形閉環、視線中斷、刻意等待和單步後重取資訊。
def exceptions():
    pts=[(2,3),(2,4),(3,4),(3,3)]*2+[(2,3),(2,3),(1,3)]
    loop=[dict(p=a,q=b,control='policy',single=False,mask=171,alt=True,complete=True,
               progress=i==9,changed=False) for i,(a,b) in enumerate(zip(pts,pts[1:]))]
    yield '方形兩圈後停',loop,['stuck'],m.ERROR
    pause,move=loop[-2:]
    for title,patch,category in [('進展前改道',dict(changed=True),m.STYLE),
                                 ('觀察太舊',dict(age=175),m.SYSTEM),
                                 ('缺少脈絡',dict(complete=False),m.UNKNOWN),
                                 ('他人接管',dict(control='manual'),m.UNKNOWN)]:
        yield title,[pause,{**move,**patch}],['unknown'],category
    yield '操作器鎖住',[{**pause,'control':'wait'},{**pause,'control':'door'}],[],m.WAIT
    yield '先回看再前進',[pause,{**move,'progress':False},
                        {**move,'p':(1,3),'q':(1,2)}],['style'],m.STYLE


# 新圖的受控案例留在自測，兩端交叉查實際停步段、五類行為與連續操作。
def bridge():
    from . import scenes as s
    from walk_v6 import pauses as p
    cases=[]
    probes=[]
    pauses=[]

    # 從世界事件重新分類，預期值獨立提供。
    def add(name,frames,want,kind):
        actual=p.detect(frames)
        pauses.append(dict(name=name,frames=frames,want=want,actual=actual))
        cases.append(dict(name=name,frames=frames,want=kind,actual=m.classify(frames)))
        return [r['kind'] for r in actual]

    for c in s.fixed('smoke'):
        for n,want in enumerate([[],['style'],['style'],['stuck']]):
            frames=controlled(c,n)
            name=f'{c.family} 插停 {n} 步'
            # 固定第一步、插停段及緊接的一步，避免把更遠處的門鎖混進行為片段。
            kinds=add(name,frames[:n+2],want,m.ERROR if n==3 else m.STYLE)
            probes.append(dict(name=name,family=c.family,steps=n,kinds=kinds,
                               navigation=sum(r['control']=='navigation' for r in frames)))
    for args in exceptions():
        add(*args)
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
        roads.append(dict(start=cursor,goal=goal,destination=i+11,steps=steps))
        cursor=goal
    return dict(roads=roads,cases=cases,pauses=pauses,probes=probes)


class Boundaries(unittest.TestCase):
    # FR-32 條件逐項生效，包含配對下界和受控回歸，總抵達不能替代自主證據。
    def test_limits(self):
        from . import experiment as ex
        opts=dict(lower=.06,worst=-.02,violations=0,p99=15.,fallback=.05,kl=.05,pairs=96,
                  focus=True,vs_parent=.1,baselines=True,autonomous=True,drift=True,consecutive=True)
        self.assertTrue(ex.passes(**opts))
        for k,v in dict(lower=.05,worst=-.03,violations=1,p99=16.,fallback=.06,kl=.051,pairs=95,
                        focus=False,vs_parent=0.,baselines=False,autonomous=False,
                        drift=False,consecutive=False).items():
            self.assertFalse(ex.passes(**{**opts,k:v}),k)

    # FR-32 同樣抵達而只改善代步，逐局對照須記下不同的自主結果。
    def test_direct(self):
        from . import evaluate as ev
        from policy_v1.schema import digest
        actions={k:[1,2] for k in ev.NAMES}
        actions['v5_child']=[1,3]
        record=dict(games=[dict(source='單局',actions=actions,step_ms=50)])
        rows={k:dict(arrived=1,reason='arrived',direct=int(k!='v5_child'),steps=2) for k in ev.NAMES}
        result=dict(proof=digest(record),n=1,details=[rows])
        refs=ev.comparisons(record,result)[0]['refs']
        self.assertEqual((refs['v5_child']['delta'],refs['v5_child']['direct']),(0,1))
        self.assertEqual(refs['v5_child']['first']['step'],1)
        self.assertIsNone(refs['v7_child']['first'])
        rows['parent']['steps']=1
        with self.assertRaises(ValueError):
            ev.comparisons(record,result)

    # FR-32 即使其他出口早已多次走過，三圈之後只用這兩格近期的事實。
    def test_saturated(self):
        from . import escape as x
        rows,_=oscillate(10)
        phi=rows[-1].raw.clone()
        phi[5,1:]=1
        stale=replace(rows[-1],raw=phi)
        local=x.local(stale)
        self.assertEqual(local.raw[5].tolist(),[0.,0.,0.])
        self.assertEqual(stale.raw[5].tolist(),[0.,1.,1.])
        self.assertTrue(torch.equal(local.raw[1],stale.raw[1]))

    # FR-32 歷程只輸出核准的統計欄位，不能包含逐步權重。
    def test_metrics(self):
        from . import experiment as ex
        safe=dict(loss=.2,step=dict(kl=.01),total=dict(mean=.02),ten_step=dict(kl=.01))
        result=ex.metrics([{**safe,'weight':[1.,2.,3.],'optimizer':{'x':1}}])
        self.assertEqual(result,[safe])
