"""FR-32、D-13　第十四期離線合成檢查。不更新權重、不抽封存題。"""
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
        self.assertEqual(g.LABEL,'walk-v11')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with patch.object(g,'trial_root',return_value=root),patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl')):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v11',cap=285,start=time.monotonic(),threads=1,cores=4,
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
        from walk_v4 import scenes as a4
        from walk_v10 import scenes as a10
        first={tuple(sorted((w,h))) for w in range(5,11) for h in range(2,12)}
        first.update((3+i//18,12+i%18) for i in range(150))
        self.assertFalse(set(s.SIZES)&first)
        for last in (a4,a5,a6,a7,a8,a9,a10):
            self.assertFalse(set(s.SIZES)&set(last.SIZES))
        for kind,(a,b) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            if kind=='door':
                self.assertLess(a+b+63,112)
                self.assertTrue(a<=3 and (5<=b<=11 or 30<=b<=32 or 39<=b<=44))
            else:
                self.assertTrue(56<=b<=60 and 0<=a<=24)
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
        obs=(35,1,60,2,0,0,0,0,0,0)
        self.assertTrue(torch.equal(x.features(obs),x.features((35,5,*obs[2:]))))
        with self.assertRaises(ValueError):
            x.features((35,1,61,*obs[3:]))

    # FR-32 切斷必經通道或雙臂，逐一檢查死巷末端與新路網的連通性。
    def test_channels(self):
        from . import scenes as s
        for family in s.NEW:
            for seed in range(6):
                c=s.build('smoke',family,(15,59),random.Random(seed))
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
        from walk_v10.cycles import counts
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
        from walk_v10.cycles import counts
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
        self.assertIsNotNone(x.effective('v8_child',information,5).raw)
        for exit in (0,8):
            rows=list(toy(3,known=False,extra=exit))
            info=seen(rows[:8],rows[8][0])
            self.assertEqual(x.mode('v11_child',info,1)=='multi',bool(exit))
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
    # FR-32 新版在已走完往返且還要回頭才提案，父代能自行離開就保留。
    def test_turn(self):
        from . import escape as x
        info=path((1,5))
        for k in x.CANDIDATES:
            self.assertEqual(x.mode(k,info,1),'bounce')
            self.assertEqual(x.mode(k,info,5),'keep')
            self.assertEqual(x.effective(k,info,1).raw[1].tolist(),[1.,1.,0.])
            self.assertIsNone(x.effective(k,info,5).raw)
            self.assertEqual(x.effective(k,path((1,5)*3),1).raw[1].tolist(),[1.,1.,1.])
        for k in ('v8_child','v10_child'):
            self.assertIsNone(x.effective(k,info,1).raw)
        for r in (path(()),path((1,)),path((1,0,5)),path((1,5),event=1),
                  path((1,5),masks=[35,35,43]),path((1,5),masks=[3,35,3]),path((1,5),dead=2)):
            self.assertEqual(r.turn,0)
        h=x.History()
        row=(35,5,12,0,1,0,0,0,0,0)
        for p,a in [(row,1),((35,5,11,*row[3:]),5)]:
            h.before(p,False)
            h.advance(p,a)
        self.assertEqual(h.before((35,5,22,*row[3:]),False).turn,0)
        self.assertEqual(h.before((1,0,12,0,0,0,0,0,0,3),False).turn,0)

    # FR-32 已知死巷一律先處理。首選折返與保留要按每個版本實際行為計帳。
    def test_long(self):
        from . import escape as x,evaluate as ev
        net=x.Adapter(m.Policy())
        for dead in (0,2):
            info=path((1,5)*3,dead=dead)
            for choice in (1,5):
                scores=torch.tensor([-1.,0.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
                scores[choice]=.15
                for name in x.METERED:
                    z,cost=x.adjust(name,scores,info,net,x.Meter())
                    row=(6,{'parent':choice,name:choice},info,True,{'parent':scores,name:z},{name:cost})
                    result=ev.long_moves([row],name,net)
                    active=name in x.CANDIDATES or name=='v10_child' and dead!=0
                    self.assertEqual(result['opportunity'],1)
                    self.assertEqual(result['guard'],int(active and choice==5))
                    self.assertEqual(result['proposed'],int(active and choice==1))
                    self.assertEqual(result['banked'],int(not active))

    # FR-32 開發資料拒收回歸軌跡，首選互動逐步重現且不改模型。
    def test_pool(self):
        from . import scenes as s,learn as l
        from policy_v1.model import signature
        torch.manual_seed(1884)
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
    from .escape import Adapter
    b=Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v8_child=b,v10_child=b,
                v11_control=Adapter(a),v11_child=b)


# 依序消費三次往返，中段有普通短停，末尾另有一個事件停步和一幀強制等待。
def scripted():
    dx=14
    for i,a in enumerate((1,5,1,0,5,1,5,0,0)):
        obs=(1 if i==8 else 35,0,dx,0,0,0,0,0,0,int(i==8))
        yield obs,a,i==7
        dx-=m.DIR[a][0]


# 進入岔口前已走一步。觀察包含回頭方向已訪問，沒有後續路況。
def fork(mask=43):
    start=(35,1,12,0,0,0,1,0,0,0)
    return seen([(start,1,False)],(mask,3,11,0,1,0,33,0,0,0))


class Stops(unittest.TestCase):
    # FR-32 情境只取已消費資訊，不可因教師建議、事件或停住再給新的機會。
    def test_context(self):
        from . import escape as x
        self.assertEqual(fork(41).context,0)
        self.assertEqual(fork().context,1)
        for mask in (35,33):
            self.assertEqual(fork(mask).context,-1)
        h=x.History()
        first=(35,1,12,0,0,0,1,0,0,0)
        nxt=(43,1,11,0,1,0,33,0,0,0)
        h.before(first,False)
        h.advance(first,1)
        self.assertEqual(h.before(nxt,False).context,1)
        h.advance(nxt,0)
        self.assertEqual(h.before((43,1,11,0,0,1,33,0,0,0),False).context,-1)
        self.assertEqual(h.before(nxt,True).context,-1)
        self.assertEqual(path((1,5)).context,-1)

    # FR-32 正反事實互換應反轉偏好。沒有證據時不改分，未知樣本不得改變估計。
    def test_offsets(self):
        from . import learn as l,scenes as s
        rows=[dict(context=0,kind='style'),dict(context=1,kind='stuck')]
        v=l.offsets(rows)
        self.assertTrue(0<float(v[0])<=1.6)
        self.assertEqual(float(v[0]),-float(v[1]))
        self.assertLessEqual(float(l.offsets(rows*500)[0]),1.600001)
        self.assertTrue(torch.equal(v,l.offsets(rows+[dict(context=0,kind='unknown')])))
        self.assertTrue(torch.equal(l.offsets([]),torch.zeros(2)))
        with self.assertRaises(ValueError):
            l.labels(tuple(m.play(c) for c in s.fixed('regression')))
        with self.assertRaises(ValueError):
            l.labels(tuple(m.play(c) for c in s.fixed('dev'))[::-1])

    # FR-32 正式首選真的可以停，也能繼續。只改零號，用完整分布付費並拒絕假帳。
    def test_probabilities(self):
        from . import escape as x,learn as l
        z=torch.tensor([-.1,0.,-1e9,-.2,-1e9,-.4,-1e9,-1e9,-1e9])
        r=fork()
        for name in x.METERED:
            facts=x.effective(name,r,1)
            for sign in (1,0,-1):
                cash=x.Meter()
                scores,cost=x.payment(cash,z,facts,torch.zeros(3),torch.tensor([0.,sign*1.6]))
                self.assertTrue(torch.equal(scores[1:],z[1:]))
                self.assertEqual(int(x.pick(z,scores,True)),0 if sign>0 and name in x.CANDIDATES else 1)
                self.assertEqual(cost.spent>0,name in x.CANDIDATES and bool(sign))
                self.assertLessEqual(cost.spent,.049)
                l.audit(z[None],scores[None],[facts],[cost])
                with self.assertRaises(ValueError):
                    l.audit(z[None],scores[None],[facts],[replace(cost,left=.99)])
        self.assertEqual(int(x.pick(z+torch.tensor([2.]+[0.]*8),z,True)),0)

    # FR-32 停步、事件與門鎖分帳，忽略短停仍辨識六步來回，漏計重疊一律拒絕。
    def test_conservation(self):
        from . import measures as ms
        runs=[dict(start=3,frames=1,kind='unknown')]
        data=ms.account(scripted(),runs)
        self.assertEqual([data[k] for k in ('policy_stops','event_stops','moves','through_long','revisits')],
                         [2,1,6,1,5])
        for bad in ([],runs*2,[dict(start=7,frames=1,kind='unknown')]):
            with self.assertRaises(ValueError):
                ms.account(scripted(),bad)
        for kind in ('style','stuck','unknown'):
            case=ms.account(scripted(),[dict(start=3,frames=1,kind=kind)])
            self.assertEqual(case['moves'],6)
        broken=list(scripted())
        obs,a,_=broken[3]
        broken[3]=(obs,a,True)
        self.assertEqual(ms.account(broken,[])['through_long'],0)

class Evaluation(unittest.TestCase):
    # FR-32 同權重須標記決策身分，重演不得接受竄改或漏算對照。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),7)
        self.assertNotEqual(ids['v11_child'],ids['v10_child'])
        with self.assertRaises(ValueError):
            ev.versions({**models,'v10_child':old.Adapter(m.Policy())})
        cases=s.fixed('smoke')
        locked=ev.predict(cases,models)
        data=ev.replay(cases,models,locked)
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(len(item['refs']),4)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v11_child'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)

    # FR-32 長往返須逐一嚴降，額外移動也須下降。無共同抵達、零平手和非有限都不過。
    def test_strict(self):
        from . import experiment as ex
        a=dict(arrived=86,direct=85,navigation=1,fallback=.01,loop=15,loop_games=4,timeout=2,
               long_frames=3,multi=3,reentry=4,multi_games=2,reentry_games=1)
        good={**a,'long_frames':2}
        joint=dict(common=84,child_extra=13,prior_extra=14)
        self.assertTrue(ex.progress(a,a,good,joint))
        for key,val in dict(common=0,child_extra=14,prior_extra=0,child_extra_nan=float('nan')).items():
            self.assertFalse(ex.progress(a,a,good,{**joint,key.removesuffix('_nan'):val}))
        self.assertFalse(ex.progress(a,a,good,{**joint,'prior_extra':0,'child_extra':0}))
        for k,v in dict(arrived=85,direct=84,navigation=2,fallback=.02,timeout=3,long_frames=3).items():
            self.assertFalse(ex.progress(a,a,{**good,k:v},joint),k)
        for i in range(2):
            refs=[a,a]
            refs[i]=good
            self.assertFalse(ex.progress(*refs,good,joint))
            refs[i]={**a,'long_frames':0}
            self.assertFalse(ex.progress(*refs,{**good,'long_frames':0},joint))
        for k in ('loop','loop_games','multi','reentry','multi_games','reentry_games'):
            self.assertFalse(ex.progress(a,a,{**good,k:a[k]+1},joint),k)
            self.assertTrue(ex.progress({**a,k:0},a,good,joint))

    # FR-32 交集只算兩版都自主抵達，等待、短停和額外完成局不能抵銷繞路。
    def test_distance(self):
        from . import measures as ms
        rows=[dict(fixed=dict(moves=5),v10_child=dict(moves=x,direct=ok),
                   v11_child=dict(moves=y,direct=new)) for x,y,ok,new in
              ((7,6,1,1),(4,4,1,1),(5,6,1,1),(55,1,0,1),(1,55,1,0))]
        v=ms.efficiency(rows)
        self.assertEqual([v[k] for k in ('common','prior_only','child_only','prior_extra','child_extra',
                         'prior_moves','child_moves','better','equal','worse')],[3,1,1,2,2,16,16,1,1,1])
        self.assertEqual(ms.efficiency(rows[3:])['common'],0)

    # FR-32 抽樣不干擾正式首選，亂數一致時兩個零方向層的全局軌跡一致。
    def test_sampled(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        c=s.fixed('smoke')[0]
        state=torch.random.get_rng_state()
        before=ev.versions(models)
        pair=ev.probe(c,models,0)
        self.assertEqual(pair['v10_child'],pair['v11_child'])
        self.assertEqual(sum(pair['v11_child']['kinds'].values()),len(pair['v11_child']['runs']))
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
    from walk_v10.cycles import counts
    from .measures import account
    check=account(scripted(),[dict(start=3,frames=1,kind='unknown')])
    return dict(roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()),movement=check)


class Boundaries(unittest.TestCase):
    # FR-32 須覆蓋本期全部角色及實際提前觸發，不能沿用前期的對照名稱。
    def test_peak(self):
        from . import evaluate as ev,experiment as ex
        table={k:dict(p99_ms=1.) for k in ev.NAMES}
        timing=dict(total=table,families={'escape':dict(models=table)})
        data=dict(timing=timing,recovery={'v11_child':dict(samples=1,p99_ms=8.)})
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
        actions['v10_child']=[1,3]
        record=dict(games=[dict(source='單局',actions=actions,step_ms=50)])
        rows={k:dict(arrived=1,reason='arrived',direct=int(k!='v10_child'),steps=2) for k in ev.NAMES}
        result=dict(proof=digest(record),n=1,details=[rows])
        refs=ev.comparisons(record,result)[0]['refs']
        self.assertEqual((refs['v10_child']['delta'],refs['v10_child']['direct']),(0,1))
        self.assertEqual(refs['v10_child']['first']['step'],1)
        self.assertIsNone(refs['v8_child']['first'])
        rows['parent']['steps']=1
        with self.assertRaises(ValueError):
            ev.comparisons(record,result)
