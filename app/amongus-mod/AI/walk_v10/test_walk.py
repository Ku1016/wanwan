"""FR-32、D-13　第十三期離線合成檢查。不更新權重、不抽封存題。"""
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
        self.assertEqual(g.LABEL,'walk-v10')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with patch.object(g,'trial_root',return_value=root),patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl')):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v10',cap=285,start=time.monotonic(),threads=1,cores=4,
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
        from walk_v5 import scenes as a5
        from walk_v6 import scenes as a6
        from walk_v7 import scenes as a7
        from walk_v8 import scenes as a8
        from walk_v9 import scenes as a9
        self.assertEqual(len(set(s.SIZES)),150)
        for last in (a5,a6,a7,a8,a9):
            self.assertFalse(set(s.SIZES)&set(last.SIZES))
        for kind,(a,b) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            if kind=='door':
                self.assertLess(a+b+63,112)
                self.assertTrue(a<=2 and (12<=b<=32 or 39<=b<=44))
            else:
                self.assertTrue(51<=b<=55 and 0<=a<=24)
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
        obs=(35,1,55,2,0,0,0,0,0,0)
        self.assertTrue(torch.equal(x.features(obs),x.features((35,5,*obs[2:]))))
        with self.assertRaises(ValueError):
            x.features((35,1,56,*obs[3:]))

    # FR-32 切斷必經通道或雙臂，逐一檢查死巷末端與新路網的連通性。
    def test_channels(self):
        from . import scenes as s
        for family in s.NEW:
            for seed in range(6):
                c=s.build('smoke',family,(15,54),random.Random(seed))
                self.assertFalse(s.novel(c))
                new=s.reshape(c)
                p=s.coordinates(c)
                self.assertTrue(s.novel(new))
                self.assertTrue(m.play(new).rows[-1].success)
                self.assertNotIn(p(20,0),new.cells)
                self.assertIn(p(20,2),new.cells)
                self.assertEqual(c.start in m._routes(new,p(20,2)),family=='transfer')
                if family=='transfer':
                    self.assertNotIn(p(23,0),new.cells)
                    self.assertIn(c.start,m._routes(new,p(20,-2)))
                    removed=replace(new,cells=new.cells-{p(20,-2)})
                    self.assertNotIn(c.start,m._routes(removed,p(20,2)))
                    leaves=[p(23,4),p(23,-4)]
                else:
                    self.assertNotIn(p(21,0),new.cells)
                    leaves=[p(19,0),p(26,-2)]
                for leaf in leaves:
                    self.assertIn(leaf,new.cells)
                    self.assertEqual(len(list(m.World(new).edges(leaf))),1)
                    self.assertFalse(s.novel(replace(new,cells=new.cells-{leaf})))
                with self.assertRaises(ValueError):
                    s.reshape(new)


# 用位移與合法方向構造合成路徑。東側只有回程，西側另有出口。
def toy(rounds=24,*,known=True,extra=0):
    for i in range(rounds*4):
        a=(1,5,5,1)[i%4]
        dx=(12,11,12,13)[i%4]
        mask={12:35|extra,11:33,13:11}[dx]
        dead=2 if known and i>=2 and dx==12 else 0
        yield (mask,5,dx,3,0,0,0,dead,0,0),a,False


# 只回傳下一步的事前證據，不把用來驗算的分類或分數給策略。
def seen(rows,obs):
    from . import escape as x
    h=x.History()
    for row,a,changed in rows:
        h.before(row,changed)
        h.advance(row,a)
    return h.before(obs,False)


class Loops(unittest.TestCase):
    # FR-32 同時命中兩類仍可分別累積，不把滑動視窗及互逆誤認為多格循環。
    def test_rounds(self):
        from .cycles import counts
        rows=list(toy())
        self.assertEqual(counts(rows),dict(multi=23,reentry=23,multi_games=1,reentry_games=1))
        self.assertEqual(counts(rows[:-1])['multi'],22)
        self.assertEqual(counts(rows[1:])['multi'],22)
        self.assertEqual(counts(rows[:2]*24)['multi'],0)
        self.assertEqual(counts(toy(1))['reentry'],0)
        self.assertEqual(counts(toy(3,known=False))['reentry'],0)
        for mask,dead in [(3,2),(35,34),(1,0)]:
            obs=(mask,1,12,3,0,0,0,dead,0,0)
            self.assertEqual(counts([(obs,1 if mask!=1 else 0,False)])['reentry'],0)

    # FR-32 支援最長可重複週期。單次探路、出口變化、停步與控制邊界都切段。
    def test_boundary(self):
        from .cycles import counts
        rows=list(toy(2))
        obs,a,_=rows[4]
        for changed in [(obs,a,True),(obs,0,False),((1,*obs[1:-1],3),0,False),
                        ((43,*obs[1:]),a,False),((*obs[:2],19,*obs[3:]),a,False)]:
            self.assertEqual(counts(rows[:4]+[changed]+rows[5:])['multi'],0)
        walk=[((35,1,30-i,0,0,0,0,0,0,0),1,False) for i in range(28)]
        walk+=[((35,5,2+i,0,0,0,0,0,0,0),5,False) for i in range(28)]
        self.assertEqual(counts(walk*2)['multi'],1)
        self.assertEqual(counts(walk+walk[:-1])['multi'],0)

    # FR-32 父代若已避開死路就保留首選，否則只校正死路，未看到出口不得介入。
    def test_direction(self):
        from . import escape as x
        rows=list(toy(3))
        information=seen(rows[:8],rows[8][0])
        for k in x.CANDIDATES:
            self.assertEqual(x.mode(k,information,1),'dead')
            self.assertEqual(x.mode(k,information,5),'guard')
            self.assertIsNone(x.effective(k,information,5).raw)
            self.assertIsNone(x.effective(k,information,0).raw)
            phi=x.effective(k,information,1).raw
            self.assertEqual(phi[1].tolist(),[0.,1.,1.])
            self.assertEqual(phi[5].sum(),0)
        self.assertIsNotNone(x.effective('v9_child',information,5).raw)
        for exit in (0,8):
            rows=list(toy(3,known=False,extra=exit))
            info=seen(rows[:8],rows[8][0])
            self.assertEqual(x.mode('v10_child',info,1)=='multi',bool(exit))
            self.assertIsNone(seen(rows[:4],rows[4][0]).cycle_phi)
            if exit:
                self.assertEqual(info.cycle_phi[3].sum(),0)
                self.assertEqual(info.cycle_phi[5].tolist(),[1.,1.,1.])
                self.assertEqual(info.cycle_phi[1].tolist(),[0.,1.,1.])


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
        for name in ('v9_child','v10_child','v10_control'):
            r=x.effective(name,info,5)
            self.assertEqual(r.raw[5].tolist(),[1.,1.,1.])
            self.assertEqual(float(r.raw.sum()),3.)
            for other in (1,0):
                self.assertIsNone(x.effective(name,info,other).raw)
        for name in ('v8_child',):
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
        for name in x.METERED:
            cash=x.Meter()
            facts=[x.effective(name,r,5) for r in rows]
            out,pay=zip(*(cash.apply('v7_child',z,r,w) for r in facts))
            self.assertEqual(int(out[-1].argmax()),5 if name=='v8_child' else 1)
            self.assertEqual(pay[-1].spent>0,name!='v8_child')
            check=l.audit(z.repeat(4,1),torch.stack(out),facts,pay)
            self.assertLessEqual(check['prefix_max'],.049001)
            with self.assertRaises(ValueError):
                l.audit(z.repeat(4,1),torch.stack(out),facts,[*pay[:-1],replace(pay[-1],left=.99)])

    # FR-32 同一長往返機會，十一、十二期暫留，十三期依實際提案或保留分開記帳。
    def test_long(self):
        from . import escape as x, evaluate as ev
        net=old.Adapter(m.Policy())
        info=path((1,5)*3,dead=2)
        for choice in (1,5):
            scores=torch.tensor([-1.,0.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
            scores[choice]=.15
            for name in x.METERED:
                z,cost=x.adjust(name,scores,info,net,x.Meter())
                row=(6,{'parent':choice,name:choice},info,True,{'parent':scores,name:z},{name:cost})
                result=ev.long_moves([row],name,net)
                self.assertEqual(result['opportunity'],1)
                self.assertEqual(result['guard'],int(name in x.CANDIDATES and choice==5))
                self.assertEqual(result['proposed'],int(name in x.CANDIDATES and choice==1))
                self.assertEqual(result['banked'],int(name not in x.CANDIDATES))

    # FR-32 開發資料拒收回歸軌跡，首選互動逐步重現且不改模型。
    def test_pool(self):
        from . import scenes as s,learn as l
        from policy_v1.model import signature
        torch.manual_seed(1883)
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
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v8_child=b,v9_child=b,
                v10_control=old.Adapter(a),v10_child=b)


class Evaluation(unittest.TestCase):
    # FR-32 同權重須標記決策身分，重演不得接受竄改或漏算對照。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),7)
        self.assertNotEqual(ids['v10_child'],ids['v9_child'])
        with self.assertRaises(ValueError):
            ev.versions({**models,'v9_child':old.Adapter(m.Policy())})
        cases=s.fixed('smoke')
        locked=ev.predict(cases,models)
        data=ev.replay(cases,models,locked)
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(len(item['refs']),4)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v10_child'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)

    # FR-32 逐一保住兩基準，僅與十二期比較新指標，兩項打平不得放行。
    def test_strict(self):
        from . import experiment as ex
        a=dict(arrived=88,direct=87,navigation=1,fallback=.003,loop=15,loop_games=4,
               timeout=0,long_frames=2,multi=5,reentry=8)
        good={**a,'multi':4}
        self.assertTrue(ex.progress(a,a,good))
        self.assertTrue(ex.progress({**a,'loop':0,'multi':0},a,{**a,'reentry':7}))
        self.assertFalse(ex.progress(a,a,a))
        zero={**a,'multi':0,'reentry':0}
        self.assertFalse(ex.progress(a,zero,zero))
        for k,v in dict(arrived=87,direct=86,navigation=2,fallback=.004,timeout=1,long_frames=3).items():
            for i in range(2):
                refs=[a,a]
                refs[i]={**a,k:v}
                self.assertFalse(ex.progress(*refs,{**good,k:v}),k)
        for k,v in dict(multi=6,reentry=9,loop=16,loop_games=5,timeout=float('nan')).items():
            self.assertFalse(ex.progress(a,a,{**good,'reentry':7,k:v}),k)

    # FR-32 抽樣不干擾正式首選，亂數一致時兩個零方向層的全局軌跡一致。
    def test_sampled(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        c=s.fixed('smoke')[0]
        state=torch.random.get_rng_state()
        before=ev.versions(models)
        pair=ev.probe(c,models,0)
        self.assertEqual(pair['v9_child'],pair['v10_child'])
        self.assertEqual(sum(pair['v10_child']['kinds'].values()),len(pair['v10_child']['runs']))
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
    from .cycles import counts
    return dict(roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()))


class Boundaries(unittest.TestCase):
    # FR-32 須覆蓋本期全部角色及實際提前觸發，不能沿用前期的對照名稱。
    def test_peak(self):
        from . import evaluate as ev,experiment as ex
        table={k:dict(p99_ms=1.) for k in ev.NAMES}
        timing=dict(total=table,families={'escape':dict(models=table)})
        data=dict(timing=timing,recovery={'v10_child':dict(samples=1,p99_ms=8.)})
        self.assertEqual(ex.peak(timing,data,data),8.)
        for k in ev.NAMES[3:]:
            table[k]['p99_ms']=16.
            self.assertEqual(ex.peak(timing,data,data),16.)
            table[k]['p99_ms']=1.

    # FR-32 條件逐項生效，包含配對下界和受控回歸，總抵達不能替代自主證據。
    def test_limits(self):
        from . import experiment as ex
        opts=dict(lower=.06,worst=-.02,violations=0,p99=15.,fallback=.05,kl=.05,pairs=96,
                  focus=True,vs_parent=.1,baselines=True,autonomous=True,drift=True)
        self.assertTrue(ex.passes(**opts))
        for k,v in dict(lower=.05,worst=-.03,violations=1,p99=16.,fallback=.06,kl=.051,pairs=95,
                        focus=False,vs_parent=0.,baselines=False,autonomous=False,
                        drift=False).items():
            self.assertFalse(ex.passes(**{**opts,k:v}),k)

    # FR-32 同樣抵達而只改善代步，逐局對照須記下不同的自主結果。
    def test_direct(self):
        from . import evaluate as ev
        from policy_v1.schema import digest
        actions={k:[1,2] for k in ev.NAMES}
        actions['v9_child']=[1,3]
        record=dict(games=[dict(source='單局',actions=actions,step_ms=50)])
        rows={k:dict(arrived=1,reason='arrived',direct=int(k!='v9_child'),steps=2) for k in ev.NAMES}
        result=dict(proof=digest(record),n=1,details=[rows])
        refs=ev.comparisons(record,result)[0]['refs']
        self.assertEqual((refs['v9_child']['delta'],refs['v9_child']['direct']),(0,1))
        self.assertEqual(refs['v9_child']['first']['step'],1)
        self.assertIsNone(refs['v8_child']['first'])
        rows['parent']['steps']=1
        with self.assertRaises(ValueError):
            ev.comparisons(record,result)
