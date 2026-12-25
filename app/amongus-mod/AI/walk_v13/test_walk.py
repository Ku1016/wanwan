"""FR-32、D-13　第十六期離線合成檢查。不更新權重、不抽封存題。"""
import random
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import torch
from walk_v12.test_walk import branch,scripted,toy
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
        self.assertEqual(g.LABEL,'walk-v13')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with (patch.object(g,'trial_root',return_value=root),patch.object(g,'require_approval'),
                  patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl'))):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v13',cap=250,start=time.monotonic(),threads=1,cores=4,
                         mask=15,gpu=False,priority='BelowNormal')
                ledger.write_text(json.dumps(rec))
                with patch.object(g,'in_job',return_value=True):
                    g.authorized(root,os.getpid())
                    for key,value in [('gpu',True),('mask',31),('cap',285),('cap',300),('label','walk-v5'),('threads',2)]:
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
        from walk_v11 import scenes as a11
        from walk_v12 import scenes as a12
        first={tuple(sorted((w,h))) for w in range(5,11) for h in range(2,12)}
        first.update((3+i//18,12+i%18) for i in range(150))
        self.assertFalse(set(s.SIZES)&first)
        for last in (a4,a5,a6,a7,a8,a9,a10,a11,a12):
            self.assertFalse(set(s.SIZES)&set(last.SIZES))
        for kind,(a,b) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            if kind=='door':
                self.assertIn(b,range(45,48))
                self.assertIn(a,range(25,34))
            else:
                self.assertTrue(66<=b<=70 and 0<=a<=24)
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
        obs=(35,1,70,2,0,0,0,0,0,0)
        self.assertTrue(torch.equal(x.features(obs),x.features((35,5,*obs[2:]))))
        with self.assertRaises(ValueError):
            x.features((35,1,71,*obs[3:]))

    # FR-32 所有門房的兩個方向都不能繞行。未知連接和門不重合。
    def test_doors(self):
        from . import scenes as s
        doors=[size for kind,size in zip(s.FAMILIES*25,s.SIZES,strict=True) if kind=='door']
        self.assertEqual(len(doors),25)
        for size in doors:
            for seed in range(3):
                c=s.build('smoke','door',size,random.Random(seed))
                self.assertEqual(s.span(c),size)
                a,b,k=c.links[0]
                self.assertEqual(k,'door')
                walk=m.play(c).rows
                self.assertTrue(walk[-1].success)
                self.assertEqual(sum(r.control=='wait' for r in walk),60)
                self.assertEqual(sum(r.control=='door' for r in walk),1)
                self.assertLess(len(walk)+3,112)
                world=m.World(c)
                diagonals=0
                for r in walk:
                    dx,dy=m.DIR[r.action]
                    if dx and dy:
                        px,py=world.pos
                        self.assertIn((px+dx,py),c.cells)
                        self.assertIn((px,py+dy),c.cells)
                        self.assertTrue(world.opened)
                        diagonals+=1
                    world.observe_local()
                    world.advance(r.action)
                self.assertEqual(diagonals,size[0])
                reversed_gate=replace(c,links=((b,a,k),))
                self.assertNotIn(c.start,m._routes(reversed_gate,None))
                other=s.build('smoke','door',size,random.Random(seed),unsupported=True)
                self.assertFalse(other.supported)
                self.assertEqual({e[2] for e in other.links},{'door','unknown'})
                self.assertEqual(len({frozenset(t[:2]) for t in other.links}),2)

    # FR-32 切斷必經通道或雙臂，逐一檢查死巷末端與新路網的連通性。
    def test_channels(self):
        from . import scenes as s
        for family in s.NEW:
            for seed in range(6):
                c=s.build('smoke',family,(15,66),random.Random(seed))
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


# 只回傳下一步的事前證據，不把用來驗算的分類或分數給策略。
def seen(rows,obs):
    from . import escape as x
    h=x.History()
    for row,a,changed in rows:
        h.before(row,changed)
        h.advance(row,a)
    return h.before(obs,False)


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
    # FR-32 開發資料拒收回歸軌跡，首選互動逐步重現且不改模型。
    def test_pool(self):
        from . import fresh as s,learn as l
        from policy_v1.model import signature
        torch.manual_seed(1889)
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
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v11_child=b,v12_child=b,
                v13_control=Adapter(a),v13_child=b)


# 進入岔口前已走一步。觀察包含回頭方向已訪問，沒有後續路況。
def fork(mask=43):
    start=(35,1,12,0,0,0,1,0,0,0)
    return seen([(start,1,False)],(mask,3,11,0,1,0,33,0,0,0))


class Retreat(unittest.TestCase):
    # FR-32 確認退回的證據在消費後才生效，支路多一個未探出口時不傳遞。
    def test_retired(self):
        from . import escape as x
        rows=branch()
        info=seen(rows[:-1],rows[-1][0])
        for k in x.CANDIDATES:
            self.assertEqual(x.mode(k,info,1),'retreat')
            self.assertEqual(x.mode(k,info,3),'leave')
            self.assertIsNone(x.effective(k,info,3).raw)
            self.assertEqual(x.effective(k,info,1).raw[1].tolist(),[0.,1.,1.])
            self.assertEqual(x.effective(k,info,1).raw[3].sum(),0.)
        self.assertEqual(x.mode('v11_child',info,1),'regular')
        self.assertEqual(seen(rows[:2],rows[2][0]).retired,0)
        self.assertEqual(seen(rows[:3],rows[3][0]).retired,2)
        for other in [branch(side=True),branch(interrupt=True)]:
            self.assertFalse(seen(other[:-1],other[-1][0]).retired)
        self.assertFalse(path((1,5)).retired)

    # FR-32 事件、停步、同一格出口改變、控制切換、位置跳動均清除記憶。
    def test_expiration(self):
        from . import escape as x
        rows=branch()
        end=rows[-1][0]
        for obs,action,event in [(end,0,False),(end,1,True),((35,*end[1:]),1,False),
                ((1,0,*end[2:-1],3),0,False),((*end[:2],45,*end[3:]),5,False)]:
            h=x.History()
            for r,a,c in rows[:-1]:
                h.before(r,c)
                h.advance(r,a)
            h.before(obs,event)
            h.advance(obs,action)
            self.assertFalse(h.before(end,False).retired)

    # FR-32 三格一輪僅能提案，兩輪才計分。四格方環不屬於三格。
    def test_period(self):
        from . import escape as x,measures as ms
        rows=list(toy(3,known=False,extra=8))
        info=seen(rows[:4],rows[4][0])
        self.assertEqual(x.mode('v13_child',info,1),'trio')
        self.assertEqual(x.mode('v13_child',info,3),'leave')
        self.assertNotEqual(x.mode('v11_child',info,1),'trio')
        self.assertEqual([ms.cycles(rows[:n])['trio'] for n in (4,7,8,11,12)],[0,0,1,1,2])
        self.assertEqual(ms.cycles(rows)['other_multi'],0)
        square=[]
        for _ in range(2):
            for u,v,a in [(0,0,1),(1,0,3),(1,1,5),(0,1,7)]:
                square.append(((171,1,10-u,4-v,0,0,0,0,0,0),a,False))
        self.assertEqual((ms.cycles(square)['trio'],ms.cycles(square)['other_multi']),(0,1))
        off=list(rows)
        off[3]=(*rows[3][:2],True)
        self.assertEqual(ms.cycles(off[:8])['trio'],0)
        obs=rows[4][0]
        self.assertNotEqual(x.mode('v13_child',seen(rows[:4],(*obs[:6],43,*obs[7:])),1),'trio')

    # FR-32 在開發局增加停步機會時保留合法移動相對機率，不動父代原始分數。
    def test_explore(self):
        from . import learn as l
        z=torch.tensor([-1.,.2,-1e9,.5,-1e9,.3,-1e9,-1e9,-1e9])
        keep=z.clone()
        dist=l.explore_logits(z,True).softmax(-1)
        self.assertAlmostEqual(float(dist[0]),.5,places=6)
        self.assertEqual(float(dist[2]),0.)
        self.assertTrue(torch.allclose(dist[1:]*2,z[1:].softmax(-1)))
        self.assertTrue(torch.equal(z,keep))
        self.assertTrue(torch.equal(z,l.explore_logits(z,False)))
        parent=m.Policy()
        games=l.collect(parent,l.EXPLORE_SEEDS[0],explore=True)
        l.recheck(parent,games,l.EXPLORE_SEEDS[0],True)
        e=games[0]
        j=next(i for i,r in enumerate(e.rows) if r.active)
        edited=list(e.rows)
        edited[j]=replace(edited[j],logp=edited[j].logp-.1)
        with self.assertRaises(ValueError):
            l.recheck(parent,(replace(e,rows=tuple(edited)),*games[1:]),l.EXPLORE_SEEDS[0],True)
        with self.assertRaises(ValueError):
            l.collect(parent,l.STOP_SEEDS[0],explore=True)

    # FR-32 同一位置的兩組偏好相反，十四期不能被十五期帶著停。
    def test_separate(self):
        from . import escape as x,learn as l
        z=torch.tensor([-.15,.0,-1e9,-.3,-1e9,-.5,-1e9,-1e9,-1e9])
        net=x.Adapter(m.Policy())
        natural=[dict(context=1,kind='stuck')]
        extra=[dict(context=1,kind='style')]*4
        v=l.preferences(natural,extra)
        self.assertEqual(v.shape,(4,))
        self.assertTrue(v[1]<0 and v[3]>0)
        net.offset.copy_(v)
        for k in x.METERED:
            scores,c=x.adjust(k,z,fork(),net,x.Meter())
            self.assertEqual(int(x.pick(z,scores,True)),0 if k!='v11_child' else 1)
            self.assertLessEqual(c.spent,.049)
            if k=='v11_child':
                self.assertLess(scores[0],z[0])
        net.offset.copy_(v.roll(2))
        for k in x.METERED:
            scores,_=x.adjust(k,z,fork(),net,x.Meter())
            self.assertEqual(int(x.pick(z,scores,True)),0 if k=='v11_child' else 1)


# 構造同一筆往返提案。第一幀額度不足，後續只靠每幀增加的原額度。
def reserve():
    from . import escape as x
    cash=x.Meter()
    base=torch.tensor([-1.5,1.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
    weight=torch.tensor([-.55,-.55,-.3])
    evidence=x.effective('v13_child',path((1,5)*3),1)
    trials=[]
    for _ in range(3):
        scores,charge=x.payment('v13_child',cash,base,evidence,weight,torch.zeros(4))
        trials.append(dict(action=int(x.pick(base,scores,True)),original=torch.equal(base,scores),
                           cap=charge.cap,spent=charge.spent,left=charge.left))
    return trials


class Reserve(unittest.TestCase):
    # FR-32 前兩次完全保留，第三次改選才扣真實費用，舊版照原規則扣款。
    def test_credit(self):
        from . import escape as x
        rows=reserve()
        self.assertEqual([r['action'] for r in rows],[1,1,5])
        for i,r in enumerate(rows):
            self.assertEqual(r['original'],i<2)
            self.assertAlmostEqual(r['cap'],.049*(i+1))
            self.assertAlmostEqual(r['left'],r['cap']-r['spent'])
            self.assertEqual(r['spent']==0,i<2)
        self.assertGreater(rows[-1]['spent'],.098)

    # FR-32 已試完的支路旁必須還有新出口。其他情況沿用十四期的原分支。
    def test_fresh(self):
        from . import escape as x
        rows=branch()
        last=rows[-1][0]
        for visited,want in [(2,'retreat'),(43,'regular'),(33,'retreat')]:
            data=seen(rows[:-1],(*last[:6],visited,*last[7:]))
            self.assertEqual(x.mode('v12_child',data,1),'retreat')
            self.assertEqual(x.mode('v11_child',data,1),'regular')
            for k in x.CANDIDATES:
                self.assertEqual(x.mode(k,data,1),want)
                self.assertEqual(x.mode(k,data,1),x.mode(k,seen(rows[:-1],(43,5,*last[2:6],visited,*last[7:])),1))

    # FR-32 舊角色扣款與前期逐幀一致。當次方向分布若回復，錯扣或改分都須被抓到。
    def test_prices(self):
        from . import escape as x,learn as l
        from walk_v12 import escape as past
        z=torch.tensor([-1.5,1.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        net=x.Adapter(m.Policy())
        with torch.no_grad():
            net.weight.copy_(torch.tensor([-.55,-.55,-.3]))
        data=path((1,5)*3)
        for k in ('v11_child','v12_child'):
            a,b=x.Meter(),x.Meter()
            for _ in range(4):
                got,c=x.adjust(k,z,data,net,a)
                wanted,d=past.adjust(k,z,data,net,b)
                self.assertTrue(torch.equal(got,wanted))
                self.assertEqual(c,d)
                self.assertGreater(c.spent,0.)
        for k in x.CANDIDATES:
            cash=x.Meter()
            info=x.effective(k,data,1)
            seq=[x.adjust(k,z,data,net,cash) for _ in range(4)]
            values=torch.stack([a for a,_ in seq])
            fees=[c for _,c in seq]
            base=z.repeat(4,1)
            l.audit(base,values,[info]*4,fees)
            self.assertTrue(torch.equal(base[:2],values[:2]))
            self.assertTrue(torch.equal(values[:,0],base[:,0]))
            self.assertTrue(torch.equal(values[:,2:5],base[:,2:5]))
            with self.assertRaises(ValueError):
                l.audit(base,values,[info]*4,[*fees[:2],replace(fees[2],spent=0),fees[3]])
            cash.credit=2.
            neutral,c=x.payment(k,cash,z,info,torch.tensor([-.02,-.02,-.02]),net.offset)
            self.assertEqual((c.spent,c.cap),(0.,.32))
            self.assertTrue(torch.equal(z,neutral))
            self.assertAlmostEqual(c.left,2.049)
            neutral,c=x.payment(k,cash,z,replace(info,reset=True),net.weight,net.offset)
            self.assertEqual((c.spent,c.left),(0.,.049))
            self.assertTrue(torch.equal(z,neutral))

    # FR-32 停步偏移沒有改選時仍保留分布校正，不能當成方向省額度。
    def test_pause_fee(self):
        from . import escape as x
        z=torch.tensor([-1.5,1.,-1e9,0.,-1e9,0.,-1e9,-1e9,-1e9])
        net=x.Adapter(m.Policy())
        net.offset.fill_(.12)
        for k in x.CANDIDATES:
            adjusted,c=x.adjust(k,z,fork(),net,x.Meter())
            self.assertEqual(int(x.pick(z,adjusted,True)),1)
            self.assertGreater(c.spent,0)
            self.assertGreater(adjusted[0],z[0])
            self.assertTrue(torch.equal(adjusted[1:],z[1:]))

class Evaluation(unittest.TestCase):
    # FR-32 同權重須標記決策身分，重演不得接受竄改或漏算對照。
    def test_replay(self):
        from . import evaluate as ev,fresh as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),7)
        self.assertNotEqual(ids['v13_child'],ids['v11_child'])
        with self.assertRaises(ValueError):
            ev.versions({**models,'v11_child':old.Adapter(m.Policy())})
        cases=s.fixed('smoke')
        locked=ev.predict(cases,models)
        data=ev.replay(cases,models,locked)
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(len(item['refs']),4)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v13_child'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)


    # FR-32 若唯一優勢來自拒絕再次走回舊支路，必須拿出當時的出口紀錄和對手實採證明。
    def test_branch_witness(self):
        from types import SimpleNamespace as Record
        from . import evaluate as ev,fresh as s
        r=branch()
        obs=(*r[-1][0][:6],43,*r[-1][0][7:])
        no_exit=seen(r[:-1],obs)
        wins={k:dict(direct=1,arrived=1,navigation=0) for k in ev.NAMES}
        wins['v12_child']=dict(direct=0,arrived=0,navigation=0)
        actions={k:Record(rows=[Record(action=a,control='policy',obs=obs)])
                 for k,a in [('v12_child',5),('v13_child',1)]}
        votes={'parent':1,'v12_child':5,'v13_child':1}

        # 只換事前紀錄或舊版建議，檢查是否還能證明首個實採差異。
        def proof(info,record):
            return ev.gain(s.fixed('smoke')[0],actions,wins,[(0,record,info,True,{}, {})])['autonomous']

        self.assertTrue(proof(no_exit,votes))
        self.assertFalse(proof(path(()),votes))
        self.assertFalse(proof(no_exit,{**votes,'v12_child':1}))
        wins['v13_child']['navigation']=1
        self.assertFalse(proof(no_exit,votes))

    # FR-32 兩項嚴格比較各自用十五期。多格及額外移動只和十四期比較，允許打平。
    def test_strict(self):
        from . import experiment as ex
        a=dict(arrived=86,direct=85,navigation=1,fallback=.01,loop=15,loop_games=4,timeout=2,
               long_frames=3,multi=3,reentry=4,multi_games=2,reentry_games=1)
        b={**a,'multi':0,'multi_games':0}
        good={**a,'timeout':1,'long_frames':2}
        joint=dict(common=84,child_extra=14,prior_extra=14)
        self.assertTrue(ex.progress(a,b,good,joint))
        self.assertTrue(ex.progress(good,b,good,joint))
        self.assertTrue(ex.progress(a,b,good,dict(common=1,child_extra=0,prior_extra=0)))
        for key,val in [('common',0),('common',87),('child_extra',15),('prior_extra',13),('child_extra',float('nan'))]:
            self.assertFalse(ex.progress(a,b,good,{**joint,key:val}))
        for k in ('long_frames','timeout'):
            self.assertFalse(ex.progress(a,b,{**good,k:b[k]},joint))
            self.assertFalse(ex.progress(a,{**b,k:0},{**good,k:0},joint))
            self.assertFalse(ex.progress({**a,k:0},b,good,joint))
        for k in ('multi','multi_games'):
            self.assertFalse(ex.progress({**a,k:0},b,good,joint))
            self.assertFalse(ex.progress(a,b,{**good,k:a[k]+1},joint))
        for k in ('loop','loop_games','reentry','reentry_games','navigation','fallback','arrived','direct'):
            for idx in (0,1):
                refs=[a,b]
                refs[idx]={**refs[idx],k:a[k]+1 if k in ('arrived','direct') else 0}
                self.assertFalse(ex.progress(*refs,good,joint),k)
        self.assertFalse(ex.progress(a,b,{**good,'multi':float('nan')},joint))

    # FR-32 交集只算兩版都自主抵達，等待、短停和額外完成局不能抵銷繞路。
    def test_distance(self):
        from . import measures as ms
        rows=[dict(fixed=dict(moves=5),v11_child=dict(moves=x,direct=ok),
                   v12_child=dict(moves=300,direct=1),v13_child=dict(moves=y,direct=new)) for x,y,ok,new in
              ((7,6,1,1),(4,4,1,1),(5,6,1,1),(55,1,0,1),(1,55,1,0))]
        v=ms.efficiency(rows)
        self.assertEqual([v[k] for k in ('common','prior_only','child_only','prior_extra','child_extra',
                         'prior_moves','child_moves','better','equal','worse')],[3,1,1,2,2,16,16,1,1,1])
        self.assertEqual(ms.efficiency(rows[3:])['common'],0)

    # FR-32 抽樣不干擾正式首選，亂數一致時兩個零方向層的全局軌跡一致。
    def test_sampled(self):
        from . import evaluate as ev,fresh as s
        models=untrained()
        c=s.fixed('smoke')[0]
        state=torch.random.get_rng_state()
        before=ev.versions(models)
        pair=ev.probe(c,models,0)
        self.assertEqual(pair['v12_child'],pair['v13_child'])
        self.assertEqual(sum(pair['v13_child']['kinds'].values()),len(pair['v13_child']['runs']))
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
    from . import fresh as s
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
    from .measures import account,cycles
    check=account(scripted(),[dict(start=3,frames=1,kind='unknown')])
    return dict(reserve=reserve(),roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()),movement=check,
                periods=[cycles(toy(n)) for n in (1,2,24)])


class Boundaries(unittest.TestCase):
    # FR-32 須覆蓋本期全部角色及實際提前觸發，不能沿用前期的對照名稱。
    def test_peak(self):
        from . import evaluate as ev,experiment as ex
        table={k:dict(p99_ms=1.) for k in ev.NAMES}
        timing=dict(total=table,families={'escape':dict(models=table)})
        data=dict(timing=timing,recovery={'v13_child':dict(samples=1,p99_ms=8.)})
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
        actions['v12_child']=[1,3]
        record=dict(games=[dict(source='單局',actions=actions,step_ms=50)])
        rows={k:dict(arrived=1,reason='arrived',direct=int(k!='v12_child'),steps=2) for k in ev.NAMES}
        result=dict(proof=digest(record),n=1,details=[rows])
        refs=ev.comparisons(record,result)[0]['refs']
        self.assertEqual((refs['v12_child']['delta'],refs['v12_child']['direct']),(0,1))
        self.assertEqual(refs['v12_child']['first']['step'],1)
        self.assertIsNone(refs['v11_child']['first'])
        rows['parent']['steps']=1
        with self.assertRaises(ValueError):
            ev.comparisons(record,result)


class Smooth(unittest.TestCase):
    # FR-32 用同一幀已看到的兩個分數和四組常數，重現首次改選的相鄰漂移跳變。
    def test_transition(self):
        from . import escape as x
        from walk_v7.escape import cost
        z=torch.tensor([-1.5,1.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        for k in x.CANDIDATES:
            info=x.effective(k,path((1,5)*3),1)
            quiet=x.effective(k,path(()),1)
            last=z
            moves=[]
            for level in (.4,.8,1.2,1.6):
                weight=torch.tensor([-.4,-.4,-.2])*level
                cash=x.Meter()
                for _ in range(3):
                    x.payment(k,cash,z,quiet,weight,torch.zeros(4))
                q,fee=x.payment(k,cash,z,info,weight,torch.zeros(4))
                self.assertLessEqual(cost(last,q),.05)
                self.assertAlmostEqual(cost(z,q),fee.spent,places=8)
                last=q
                moves.append(int(x.pick(z,q,True)))
            self.assertEqual(moves,[1,1,5,5])

    # FR-32 兩個合法方向的平手機率給出下界。不能將下界當作實扣。
    def test_floor(self):
        from . import escape as x
        from walk_v7.escape import cost
        z=torch.tensor([-1.5,1.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9],dtype=torch.float64)
        p=z.softmax(-1)
        q=p.clone()
        q[1]=q[5]=(p[1]+p[5])/2
        self.assertAlmostEqual(x.switch_floor(z),cost(z,torch.where(q>0,q.log(),z)),places=9)
        self.assertTrue(.098<x.switch_floor(z)<.147)
        z[1]=0.
        self.assertEqual(x.switch_floor(z),0.)
        z[5]=-1e9
        self.assertIsNone(x.switch_floor(z))
        z[0]=2.
        z[5]=1.
        self.assertIsNone(x.switch_floor(z))

    # FR-32 餘額相同也可能尚未累積足夠幀數。先驗證分歧證據再驗證重設與錯扣。
    def test_window(self):
        from types import SimpleNamespace as Record
        from . import escape as x,evaluate as ev
        z=torch.tensor([-1.5,1.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        info=path((1,5)*3)
        votes={'parent':1}
        charges={}
        scores={'parent':z}
        games={}
        for k in ('v11_child','v12_child','v13_child'):
            cash=x.Meter()
            cash.credit=.4
            q,fee=x.payment(k,cash,z,x.effective(k,info,1),torch.tensor([-.55,-.55,-.3]),torch.zeros(4))
            votes[k]=int(x.pick(z,q,True))
            scores[k],charges[k]=q,fee
            games[k]=Record(rows=[Record(action=votes[k])])
        self.assertEqual(votes,{'parent':1,'v11_child':5,'v12_child':5,'v13_child':1})
        fee=charges['v13_child']
        self.assertTrue(fee.deferred)
        self.assertEqual((fee.cap,fee.window,fee.spent),(.32,.049,0.))
        row=(0,votes,info,True,scores,charges)
        record=ev.interventions([row],games)
        self.assertEqual([r['kind'] for r in record['first'].values()],['window','window'])
        self.assertEqual(record['reserved'],1)
        with self.assertRaises(ValueError):
            x.check_payment(z,z,replace(fee,spent=.001))
        with self.assertRaises(ValueError):
            x.check_payment(z,scores['v12_child'],fee)
        cash.reset()
        self.assertEqual((cash.ticks,cash.credit),(0,0.))

    # FR-32 兩批隔離，正式角色只可用修正批。門只能單向通過且不可穿角。
    def test_new_batch(self):
        from . import fresh as s,scenes as first,experiment as ex
        import importlib
        self.assertEqual(len(set(s.SIZES)),150)
        used={tuple(sorted((w,h))) for w in range(5,11) for h in range(2,12)}
        used.update((3+i//18,12+i%18) for i in range(150))
        for n in range(4,14):
            used.update(importlib.import_module(f'walk_v{n}.scenes').SIZES)
        self.assertFalse(used.intersection(s.SIZES))
        self.assertIs(ex.s,s)
        self.assertEqual(sum(map(len,s.audit(s.public()).values())),54)
        with self.assertRaises(ValueError):
            s.audit(first.public())
        for kind,size in zip(s.FAMILIES*25,s.SIZES,strict=True):
            a,b=size
            if kind!='door':
                self.assertTrue(48<=b<=62 and 25<=a<=33)
                continue
            self.assertTrue(45<=b<=47 and 32<=a<=b-5)
            c=s.build('smoke',kind,size,random.Random(22))
            u,v,k=c.links[0]
            self.assertNotIn(c.start,m._routes(replace(c,links=((v,u,k),)),None))
            e=m.play(c)
            self.assertTrue(e.rows[-1].success)
            self.assertEqual(sum(r.control=='wait' for r in e.rows),60)
            self.assertEqual(sum(r.control=='door' for r in e.rows),1)
            self.assertLessEqual(len(e.rows)+3,110)
            world=m.World(c)
            for r in e.rows:
                dx,dy=m.DIR[r.action]
                if dx and dy:
                    px,py=world.pos
                    self.assertTrue(world.opened)
                    self.assertTrue({(px+dx,py),(px,py+dy)}<=c.cells)
                world.observe_local()
                world.advance(r.action)

    # FR-32 沒有第二次授權就不讀取正式模型，也不得建立排他票據。
    def test_approval(self):
        from . import __main__ as g
        import os,sys
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'argv',['walk_v13','verify-once']),patch.object(g,'claim') as claim:
            with self.assertRaises(PermissionError):
                g.main()
            claim.assert_not_called()
