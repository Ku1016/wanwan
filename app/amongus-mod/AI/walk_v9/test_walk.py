"""FR-32、D-13　第十二期離線合成檢查。不更新權重、不抽封存題。"""
import random
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import torch
from walk_v4 import motion as m
from walk_v5 import escape as old
from walk_v8.test_walk import controlled,exceptions

torch.set_num_threads(1)


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v9')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with patch.object(g,'trial_root',return_value=root),patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl')):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v9',cap=285,start=time.monotonic(),threads=1,cores=4,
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
    # FR-32 長軸全新，開發、評估和回復路徑都支援同一範圍。
    def test_sizes(self):
        from . import scenes as s,escape as x
        from walk_v8 import scenes as last
        self.assertEqual(set(s.SIZES),{(a,b) for a in range(25) for b in range(45,51)})
        self.assertFalse(set(s.SIZES)&set(last.SIZES))
        for kind,(a,b) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            if kind=='door':
                self.assertLess(a+b+60,112)
            if kind=='bend':
                self.assertGreaterEqual(a,12)
        groups=s.public()
        self.assertEqual(sum(map(len,s.audit(groups).values())),54)
        for batch in groups.values():
            for c in batch:
                e=m.play(c)
                self.assertTrue(e.rows[-1].success and len(e.rows)<112 and not e.errors)
                self.assertEqual(x.features(e.rows[0].obs).shape,(9,12))
                if c.split=='smoke' and c.family=='door':
                    self.assertLess(len(e.rows)+3,112)
        with self.assertRaises(ValueError):
            s.audit({**groups,'dev':groups['dev'][::-1]})
        with self.assertRaises(ValueError):
            s.batch('held',[0]*4)
        obs=(35,1,50,2,0,0,0,0,0,0)
        self.assertTrue(torch.equal(x.features(obs),x.features((35,5,*obs[2:]))))
        with self.assertRaises(ValueError):
            x.features((35,1,51,*obs[3:]))

    # FR-32 玩具圖檢查兩個連續瓶頸與必須切換上下兩臂才能完成的路線。
    def test_channels(self):
        from . import scenes as s
        for family in s.NEW:
            for seed in range(6):
                c=s.build('smoke',family,(15,45),random.Random(seed))
                self.assertFalse(s.novel(c))
                new=s.reshape(c)
                p=s.coordinates(c)
                self.assertTrue(s.novel(new))
                self.assertTrue(m.play(new).rows[-1].success)
                self.assertNotIn(p(18,0),new.cells)
                self.assertNotIn(p(26,0),new.cells)
                for node in (p(18,2),p(26,2),p(22,0)):
                    self.assertIn(node,new.cells)
                    self.assertEqual(c.start in m._routes(new,node),family=='transfer')
                    self.assertFalse(s.novel(replace(new,cells=new.cells-{node})))
                if family=='transfer':
                    cross=replace(new,cells=new.cells-{p(18,2),p(26,-2)})
                    self.assertIn(c.start,m._routes(cross,None))
                    self.assertNotIn(c.start,m._routes(cross,p(22,0)))
                with self.assertRaises(ValueError):
                    s.reshape(new)


# 無需模型，用同兩格上的三步往返構造提案前可見的事實。
def path(actions=(1,5,1),*,masks=None,event=-1,dead=0):
    from . import escape as x
    h=x.History()
    dx=12
    for i,a in enumerate((*actions,None)):
        mask=masks[i] if masks else 35
        obs=(mask,5,dx,3,0,0,0,dead,0,0)
        r=h.before(obs,event==i)
        if a is None:
            return r
        h.advance(obs,a)
        dx-=m.DIR[a][0]


class Rescue(unittest.TestCase):
    # FR-32 三步證據須再遇折返首選，有第二出口才可提早介入。
    def test_candidate(self):
        from . import escape as x
        info=path()
        self.assertIsNone(info.raw)
        self.assertEqual(info.early,5)
        for name in ('v9_child','v9_control'):
            r=x.effective(name,info,5)
            self.assertEqual(r.raw[5].tolist(),[1.,1.,1.])
            self.assertEqual(float(r.raw.sum()),3.)
            for other in (1,0):
                self.assertIsNone(x.effective(name,info,other).raw)
        for name in ('v5_child','v7_child','v8_child'):
            self.assertIsNone(x.effective(name,info,5).raw)
        self.assertEqual(path((5,1,5)).early,1)
        for r in (path(()),path((1,)),path((1,5)),path((1,0,1)),path((1,5,5)),path(event=0),
                  path(event=2),path(dead=2),path(masks=[35,33,35,33]),path(masks=[35,35,39,35]),
                  path(masks=[35,35,35,39]),path((1,5,1,5))):
            self.assertEqual(r.early,0)
        self.assertIsNotNone(path((1,5,1,5)).raw)
        self.assertIsNone(x.effective('v9_child',path((1,5)*3),1).raw)
        self.assertIsNotNone(x.effective('v9_child',path((1,5)*5),1).raw)

    # FR-32 提案生效的那幀按真實漂移付費，對照仍為零，假帳會被拒絕。
    def test_early_charge(self):
        from . import escape as x,learn as l
        z=torch.tensor([-.9,0.,-1e9,-1e9,-1e9,.35,-1e9,-1e9,-1e9])
        w=torch.tensor([-.4,-.4,-.4])
        rows=[path((1,5,1)[:n]) for n in range(4)]
        for name in ('v8_child','v9_child','v9_control'):
            cash=x.Meter()
            facts=[x.effective(name,r,5) for r in rows]
            out,pay=zip(*(cash.apply('v7_child',z,r,w) for r in facts))
            self.assertEqual(int(out[-1].argmax()),5 if name=='v8_child' else 1)
            self.assertEqual(pay[-1].spent>0,name!='v8_child')
            check=l.audit(z.repeat(4,1),torch.stack(out),facts,pay)
            self.assertLessEqual(check['prefix_max'],.049001)
            with self.assertRaises(ValueError):
                l.audit(z.repeat(4,1),torch.stack(out),facts,[*pay[:-1],replace(pay[-1],left=.99)])

    # FR-32 開發資料拒收回歸軌跡，首選互動逐步重現且不改模型。
    def test_pool(self):
        from . import scenes as s,learn as l
        from policy_v1.model import signature
        torch.manual_seed(1882)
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


# 只用記憶體中的未訓練模型確認八個執行角色。
def untrained():
    import copy
    a=m.Policy()
    b=old.Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v5_child=b,v7_child=b,
                v8_child=b,v9_control=old.Adapter(a),v9_child=b)


class Evaluation(unittest.TestCase):
    # FR-32 同權重須標記決策身分，重演不得接受竄改或漏算對照。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),8)
        self.assertNotEqual(ids['v9_child'],ids['v8_child'])
        with self.assertRaises(ValueError):
            ev.versions({**models,'v7_child':old.Adapter(m.Policy())})
        cases=s.fixed('smoke')
        locked=ev.predict(cases,models)
        data=ev.replay(cases,models,locked)
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(len(item['refs']),5)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v9_child'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)

    # FR-32 不允許以單一改善、平均值或其他基準的退步掩蓋任一版本。
    def test_strict(self):
        from . import experiment as ex
        a=dict(arrived=88,direct=87,navigation=1,fallback=.003,loop=15,loop_games=4,
               loop_timeout=0,long_frames=2)
        good={**a,'direct':88,'navigation':0,'fallback':0.,'loop':14,'loop_games':3}
        self.assertTrue(ex.progress(a,a,a,good))
        for k,v in dict(arrived=87,direct=86,navigation=2,fallback=.004,loop=15,loop_games=4,
                        loop_timeout=1,long_frames=3).items():
            for i in range(3):
                # 這三個位置各自都要比較，單獨有一個基準比候選更好也不能放行。
                refs=[a,a,a]
                refs[i]={**a,'loop':16,'loop_games':5}
                self.assertFalse(ex.progress(*refs,{**good,k:v}),k)
        for i in range(3):
            refs=[a,a,a]
            refs[i]=good
            self.assertFalse(ex.progress(*refs,good))
        self.assertFalse(ex.progress(a,a,a,{**good,'loop':float('nan')}))

    # FR-32 抽樣不干擾正式首選，亂數一致時兩個零方向層的全局軌跡一致。
    def test_sampled(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        c=s.fixed('smoke')[0]
        state=torch.random.get_rng_state()
        before=ev.versions(models)
        pair=ev.probe(c,models,0)
        self.assertEqual(pair['v8_child'],pair['v9_child'])
        self.assertEqual(sum(pair['v9_child']['kinds'].values()),len(pair['v9_child']['runs']))
        self.assertEqual(ev.versions(models),before)
        self.assertTrue(torch.equal(torch.random.get_rng_state(),state))
        with self.assertRaises(ValueError):
            ev.probe(replace(c,split='held'),models,0)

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
            probes.append(dict(name=name,source=s.source(c),family=c.family,steps=n,kinds=kinds,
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
    # FR-32 須覆蓋本期全部角色及實際提前觸發，不能沿用前期的對照名稱。
    def test_peak(self):
        from . import evaluate as ev,experiment as ex
        table={k:dict(p99_ms=1.) for k in ev.NAMES}
        timing=dict(total=table,families={'escape':dict(models=table)})
        data=dict(timing=timing,recovery={'v9_child':dict(samples=1,p99_ms=8.)})
        self.assertEqual(ex.peak(timing,data,data),8.)
        for k in ev.NAMES[3:]:
            table[k]['p99_ms']=16.
            self.assertEqual(ex.peak(timing,data,data),16.)
            table[k]['p99_ms']=1.

    # FR-32 條件逐項生效，包含配對下界和受控回歸，總抵達不能替代自主證據。
    def test_limits(self):
        from . import experiment as ex
        opts=dict(lower=.06,worst=-.02,violations=0,p99=15.,fallback=.05,kl=.05,pairs=96,
                  focus=True,vs_parent=.1,baselines=True,autonomous=True,drift=True,consecutive=True,early=True)
        self.assertTrue(ex.passes(**opts))
        for k,v in dict(lower=.05,worst=-.03,violations=1,p99=16.,fallback=.06,kl=.051,pairs=95,
                        focus=False,vs_parent=0.,baselines=False,autonomous=False,
                        drift=False,consecutive=False,early=False).items():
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
