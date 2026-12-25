"""FR-32、D-13　第二十期離線合成檢查。不更新權重、不抽封存題。"""
import random
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import torch
from walk_v15.test_walk import Far,corridor,reserve
from walk_v12.test_walk import branch,scripted,toy
from walk_v4 import motion as m
from walk_v5 import escape as old
from walk_v8.test_walk import controlled,exceptions

from walk_v16.test_walk import bypass,paired_fork,twin

torch.set_num_threads(1)


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v17')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with (patch.object(g,'trial_root',return_value=root),patch.object(g,'require_approval'),
                  patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl'))):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v17',cap=285,start=time.monotonic(),threads=1,cores=4,
                         mask=15,gpu=False,priority='BelowNormal')
                ledger.write_text(json.dumps(rec))
                with patch.object(g,'in_job',return_value=True):
                    g.authorized(root,os.getpid())
                    for key,value in [('gpu',True),('mask',31),('cap',250),('cap',300),('label','walk-v5'),('threads',2)]:
                        ledger.write_text(json.dumps({**rec,key:value}))
                        with self.assertRaises(RuntimeError):
                            g.authorized(root,os.getpid())
        with patch.dict(os.environ,LOCALAPPDATA='redirected'):
            with self.assertRaises(ValueError):
                g.trial_root()


    # FR-32 沒有本次授權就不讀取正式模型，也不得建立排他票據。
    def test_approval(self):
        from . import __main__ as g
        import os,sys
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'argv',['walk_v17','verify-once']),patch.object(g,'claim') as claim:
            with self.assertRaises(PermissionError):
                g.main()
            claim.assert_not_called()


class Maps(unittest.TestCase):
    # FR-32 長軸全新，開發、評估和回復路徑都支援同一範圍。
    def test_sizes(self):
        from . import scenes as s,escape as x
        from importlib import import_module
        from walk_v13.fresh import SIZES
        used={tuple(sorted((w,h))) for w in range(5,11) for h in range(2,12)}
        used.update((3+i//18,12+i%18) for i in range(150))
        for n in range(4,17):
            used.update(import_module(f'walk_v{n}.scenes').SIZES)
        used.update(SIZES)
        self.assertEqual(len(used),2295)
        self.assertFalse(used.intersection(s.SIZES))
        self.assertEqual(len(set(s.SIZES)),150)
        a,b=s.SIZES[52]
        self.assertGreaterEqual(b-a,4)
        available=[(h,w) for w in range(57,71) for h in range(25,w+1) if (h,w) not in used]
        doors=sorted((p for p in available if p[0]<=43 or p[0]<=47 and p[1]<=68),key=lambda p:p[0])[:25]
        pool=sorted((p for p in available if p not in doors),key=sum)[:125]
        bends=[p for p in pool if p[0]<=52][:25]
        rest=[p for p in pool if p not in bends]
        rng=random.Random(895)
        for part in (doors,bends,rest):
            rng.shuffle(part)
        self.assertEqual(s.SIZES,tuple({'door':doors,'bend':bends}.get(f,rest).pop() for f in s.FAMILIES*25))
        self.assertEqual((a,b),(32,62))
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
                self.assertGreater(max(abs(u-v) for u,v in zip(a,b)),1)
                walk=m.play(c).rows
                self.assertEqual(len(walk),108)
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
                self.assertEqual(diagonals,size[0]-(4 if size[0]>43 else 0))
                reversed_gate=replace(c,links=((b,a,k),))
                self.assertNotIn(c.start,m._routes(reversed_gate,None))
                other=s.build('smoke','door',size,random.Random(seed),unsupported=True)
                self.assertFalse(other.supported)
                self.assertTrue(all(p in other.cells for q,r,_ in other.links for p in (q,r)))
                self.assertEqual({e[2] for e in other.links},{'door','unknown'})
                self.assertEqual(len({frozenset(t[:2]) for t in other.links}),2)

class Worst(unittest.TestCase):
    # FR-32 以自測重塑中段，所有非門尺寸都須能在期限內抵達。
    def test_all(self):
        from . import scenes as s
        for kind,size in zip(s.FAMILIES*25,s.SIZES,strict=True):
            if kind=='door':
                continue
            f='transfer' if kind=='bend' else kind
            c=s.build('smoke',f,size,Far(20))
            if f in s.NEW:
                c=s.reshape(c)
            self.assertLessEqual(max(abs(x-y) for p in c.cells for x,y in zip(p,c.goal)),70)
            e=m.play(c)
            self.assertTrue(e.rows[-1].success)
            self.assertLess(len(e.rows)+3,112)
            self.assertEqual(s.span(c),size)
            w=m.World(c)
            for row in e.rows:
                dx,dy=m.DIR[row.action]
                if dx and dy:
                    px,py=w.pos
                    self.assertIn((px+dx,py),c.cells)
                    self.assertIn((px,py+dy),c.cells)
                w.observe_local()
                w.advance(row.action)


# FR-32 新合成雙生路口。舊十欄除教師外完全相同，前方和側路的盡頭可以互換。
def cross(depth=4,*,reverse=False):
    from walk_v4.scenes import Scene
    cells={(i,0) for i in range(3+depth)}|{(2,1),(2,2)}|{(10,i) for i in range(2,7)}
    if reverse:
        cells.update((i,0) for i in range(11))
        cells.add((10,1))
    else:
        cells.update((i,2) for i in range(2,11))
    return Scene('smoke','detour',20,frozenset(cells),(0,0),(10,6))


# 把一段已實際消費的合法路線走到岔口，再回傳那一幀的事前事實。
def at(c,steps=(1,1),teacher=None,event=None):
    from . import escape as x
    w,h=m.World(c),x.History()
    for a in steps:
        obs=w.observe_local()
        x.observe(h,w,obs)
        row,_=w.advance(a)
        h.advance(obs,row.action)
    obs=w.observe_local()
    if teacher is not None:
        obs=(obs[0],teacher,*obs[2:])
    if event is not None:
        w.event=event
    return w,obs,x.observe(h,w,obs)


# 只用固定分數驗算一次提案。回傳本幀扣款、原決策及實際消費後的位置供跨語言覆驗。
def trial(c,front=.8,side=.3,stop=-1.5,steps=(1,1)):
    from . import escape as x
    w,obs,info=at(c,steps)
    z=torch.tensor([stop,front,-1e9,side,-1e9,0.,-1e9,-1e9,-1e9])
    assert obs[0]==43
    info=x.bind(info,z)
    name='v17_child'
    parent=int(z.argmax())
    mode=x.mode(name,info,parent)
    cash=x.Meter()
    cash.ticks=len(steps)
    cash.credit=len(steps)*.049
    facts=x.effective(name,info,parent)
    q,fee=x.payment(name,cash,z,facts,torch.tensor([-.2,-.2,-.12]),torch.zeros(4))
    a=x.selected(z,q,parent)
    pos=w.pos
    obstruction=w.obstacle
    row,_=w.advance(a)
    assert row.action==a and row.control=='policy'
    return dict(cells=sorted(c.cells),goal=c.goal,ports=sorted(w.endpoints),block=obstruction,
                start=c.start,path=steps,pos=pos,mask=obs[0],view=getattr(info,'view',None),
                previous=x.mode('v16_child',info,parent),rule=mode,front=front,side=side,stop=stop,
                parent=parent,action=a,end=w.pos,actual=x.cost(z,q),**vars(fee))


# 僅輸出無更新合成題。末例走完舊前例後才遇到相反路口。
def examples():
    c=cross(reverse=True)
    free=replace(c,cells=c.cells|{(i,2) for i in range(2,11)})
    return [trial(cross()),trial(c),trial(c,front=.3,side=.8),trial(cross(5)),trial(cross(6)),
            trial(cross(),front=4.),trial(cross(),stop=-.8),trial(free),
            trial(replace(free,schedule=((2,(6,0)),))),trial(replace(free,schedule=((3,(6,0)),))),
            trial(replace(free,schedule=((2,(4,1)),),cells=free.cells|{(4,1)})),
            trial(replace(cross(),goal=(6,0))),
            trial(replace(cross(),links=(((5,0),(10,0),'ladder'),),cells=cross().cells|{(10,0)})),
            trial(twin(False),steps=(1,)*5+(5,)*3+(3,3)+(1,)*8)]


class Local(unittest.TestCase):
    # FR-32 反例、超視距、未來、動態遮擋、端點與取消類比。不得迫使動作或蓋過停步。
    def test_forks(self):
        from . import escape as x
        left,right=at(cross()),at(cross(reverse=True))
        self.assertTrue(torch.equal(x.features(left[1]),x.features(right[1])))
        self.assertIsNone(left[2].example)
        rows=examples()
        self.assertEqual([r['action'] for r in rows],[3,1,1,1,1,1,1,1,3,1,1,1,1,1])
        self.assertEqual([i for i,r in enumerate(rows) if r['rule']=='sight'],[0,2,5,8])
        self.assertEqual(rows[0]['view'],((1,5,'wall'),(3,2,'turn')))
        self.assertEqual(rows[8]['view'][0],(1,4,'block'))
        self.assertEqual(rows[9]['view'],rows[7]['view'])
        self.assertEqual(rows[3]['view'],rows[4]['view'])
        self.assertTrue(rows[5]['deferred'])
        self.assertEqual(rows[5]['spent'],0.)
        self.assertEqual(rows[6]['rule'],'pause')
        for i in (10,11,12):
            self.assertIsNone(rows[i]['view'])
        self.assertEqual((rows[-1]['previous'],rows[-1]['rule']),('fork','pause'))
        self.assertEqual(rows[-1]['spent'],0.)
        c=cross()
        self.assertEqual(at(c,teacher=5)[2].view,left[2].view)
        self.assertIsNone(getattr(at(c,event=True)[2],'view',None))
        self.assertIsNone(getattr(at(c,(1,1,0))[2],'view',None))
        live=replace(c,cells=c.cells|{(7,0),(8,0)},schedule=((1,(6,0)),(2,None)))
        w,_,info=at(live)
        self.assertIsNone(w.known)
        self.assertEqual(info.view[0],(1,5,'range'))
        self.assertEqual(trial(c,front=1.1)['action'],1)
        self.assertGreater(trial(c,front=1.1)['spent'],0.)

    # FR-32 任意旋轉鏡像都只查兩條射線，改變遮擋後的地圖不改變觀察。
    def test_visibility(self):
        from . import sight,escape as x
        for f in (1,3,5,7):
            for d in (2,6):
                side=(f+d-1)%8+1
                a,b=m.DIR[f]
                u,v=m.DIR[side]

                # 以正交基底轉換合成格點，回傳旋轉或鏡像的位置。
                def rotate(p):
                    i,j=p
                    return i*a+j*u,i*b+j*v

                for depth in (1,2,3,4):
                    c=cross(depth)
                    c=replace(c,cells=frozenset(map(rotate,c.cells)),goal=rotate(c.goal))
                    w,obs,info=at(c,(f,f))
                    self.assertEqual(set(info.view),{(f,depth+1,'wall'),(side,2,'turn')})
                    self.assertEqual(sight.closed(info.view),f)
                    for j,t in ((5,1),(6,obs[6]|1<<side),(7,1<<side),(8,1<<f),(9,1)):
                        bad=(*obs[:j],t,*obs[j+1:])
                        self.assertIsNone(sight.scan(w,bad))
        self.assertEqual(sight.closed(((1,2,'wall'),(3,3,'block'))),0)
        self.assertEqual(sight.closed(None),0)
        w,obs,info=at(cross())
        self.assertEqual(sight.scan(w,obs),info.view)
        for cell in ((3,0),(4,0),(6,0),(2,1),(2,2)):
            w.endpoints={cell}
            self.assertIsNone(sight.scan(w,obs))
        self.assertEqual(x.LIMITS['span'],70)

    # FR-32 一旦轉彎或碰牆不得再探，邊界只看正前，不得查時間表、教師或連結資料。
    def test_occluded(self):
        from . import sight
        from types import SimpleNamespace
        w,obs,info=at(cross(5))
        allowed={(2,0),(2,1),(2,2),(1,1),(1,2),(3,1),(3,2),(7,0)}
        allowed.update((x,y) for x in range(3,7) for y in (-1,0,1))

        class LocalCells:
            # 任何未許可查詢都立即拒絕，不提供列舉整圖的能力。
            def __contains__(self,p):
                if p not in allowed:
                    raise AssertionError(p)
                return p in w.s.cells

        proxy=SimpleNamespace(pos=w.pos,s=SimpleNamespace(cells=LocalCells(),goal=w.s.goal),
                              endpoints=set(),obstacle=None)
        self.assertEqual(sight.scan(proxy,obs),info.view)
        w,obs,info=at(cross(2))
        allowed.difference_update((x,y) for x in range(5,8) for y in (-1,0,1))
        allowed.add((5,0))
        self.assertEqual(sight.scan(proxy,obs),info.view)

    # FR-32 父代保留停步競爭、額度與十九期同輸入回退。實扣也要能由影子重建。
    def test_ledger(self):
        from . import escape as x,evaluate as ev
        from walk_v16 import escape as prev
        a=torch.tensor([-.2,-.2,-.12])
        z=torch.tensor([-1.5,.8,-1e9,.3,-1e9,0.,-1e9,-1e9,-1e9])
        for scene in (cross(),cross(6),cross(reverse=True)):
            info=x.bind(at(scene)[2],z)
            raw=x.effective('v17_child',info,1)
            if scene==cross():
                self.assertEqual(raw.raw[1].tolist(),[1.,1.,1.])
                self.assertEqual(float(raw.raw.sum()),3.)
                self.assertFalse(raw.pooled)
            for name in x.CANDIDATES:
                missing=replace(info,view=None)
                old=prev.effective('v16_child',missing,1)
                for alternate in (missing,info) if scene!=cross() else (missing,):
                    new=x.effective(name,alternate,1)
                    o,t=x.Meter(),x.Meter()
                    for _ in range(4):
                        q,f=x.payment(name,o,z,new,a,torch.ones(4))
                        r,g=prev.payment('v16_child',t,z,old,a,torch.ones(4))
                        self.assertTrue(torch.equal(q,r))
                        self.assertEqual((f,o.ticks),(g,t.ticks))
        for scene,steps,kind in ((cross(),(1,1),'sight'),(twin(False),(1,)*5+(5,)*3+(3,3)+(1,)*8,'pause')):
            info=x.bind(at(scene,steps)[2],z)
            net=x.Adapter(m.Policy())
            q,f=x.payment('v17_child',x.Meter(),z,x.effective('v17_child',info,1),a,net.offset)
            rows=[(2,{'parent':1,'v17_child':x.selected(z,q,1)},info,True,{}, {'v17_child':f})]
            cancelled=[]
            log=ev.direction_log(rows,'v17_child',cancelled)
            self.assertEqual((len(log),len(cancelled)),(int(kind=='sight'),int(kind=='pause')))
            self.assertEqual((log+cancelled)[0]['view'],info.view)


# 只回傳下一步的事前證據，不把用來驗算的分類或分數給策略。
def seen(rows,obs):
    from . import escape as x
    h=x.History()
    for row,a,changed in rows:
        h.before(row,changed)
        h.advance(row,a)
    return h.before(obs,False)


# 無需模型，用同兩格上的三步往返構造提案前可見的事實。
def path(actions=(1,5,1),*,masks=None,event=-1,dead=0,visited=0):
    from . import escape as x
    h=x.History()
    dx=12
    for i,a in enumerate((*actions,None)):
        mask=masks[i] if masks else 35
        obs=(mask,5,dx,3,0,0,visited,dead,0,0)
        r=h.before(obs,event==i)
        if a is None:
            return r
        h.advance(obs,a)
        dx-=m.DIR[a][0]


# 以未受訓的共用父代建立十一種獨立走法。
def untrained():
    import copy
    a=m.Policy()
    from .escape import Adapter
    b=Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v11_child=b,v12_child=b,
                v13_child=b,v14_child=b,v15_child=b,v16_child=b,v17_control=Adapter(a),v17_child=b)


class Evaluation(unittest.TestCase):
    # FR-32 逐步與累計值須成對封存。任一歷期缺值都不能只用剩下的最大值交付。
    def test_saved_drift(self):
        from .experiment import metrics,history_limits
        names=('','raw_','fourteen_','fifteen_','sixteen_','seventeen_','eighteen_','nineteen_')
        row=dict(loss=.1)
        for i,k in enumerate(names):
            row[k+'step']=dict(kl=.005*i)
            row[k+'total']=dict(mean=.01,kl=.03,prefix_max=.02)
        parent={k:v for k,v in row.items() if k in ('loss','step','total','raw_step','raw_total')}
        control=metrics([parent]*4,'v17_control')
        child=metrics([row]*4,'v17_child')
        self.assertEqual(child[0]['eighteen_step']['kl'],.005*6)
        self.assertEqual(history_limits(dict(v17_control=control,v17_child=child)),(.005*7,.01))
        for prefix in names:
            for field in ('step','total'):
                incomplete={k:v for k,v in row.items() if k!=prefix+field}
                with self.assertRaises(ValueError):
                    metrics([row,row,row,incomplete],'v17_child')
                with self.assertRaises(ValueError):
                    history_limits(dict(v17_control=control,v17_child=[incomplete,*child[1:]]))
        with self.assertRaises(ValueError):
            history_limits(dict(v17_child=child))
        with self.assertRaises(ValueError):
            history_limits(dict(v17_control=control,v17_child=child[:3]))
        bad=dict(row,seventeen_step=dict(kl=float('nan')))
        with self.assertRaises(ValueError):
            history_limits(dict(v17_control=control,v17_child=[bad]*4))

    # FR-32 封存與出報都須檢查數值內容，不接受空物件、無效數字或超過原始累計上限。
    def test_metric_payload(self):
        from .experiment import metrics,history_limits
        row=dict(loss=.34,step=dict(kl=.05),total=dict(kl=.18,mean=.02,prefix_max=.03),
                 raw_step=dict(kl=.02),raw_total=dict(kl=.35,mean=.03))
        child=dict(row)
        for name in ('fourteen_','fifteen_','sixteen_','seventeen_','eighteen_','nineteen_'):
            child[name+'step']=row['step']
            child[name+'total']=row['total']
        history=dict(v17_control=[row]*4,v17_child=[child]*4)
        self.assertEqual(history_limits(history),(.05,.02))
        for name,records in history.items():
            for key in records[0]:
                if key=='loss':
                    bad=[float('inf'),None,True]
                else:
                    valid=records[0][key]
                    bad=[{},None,[],dict(valid,kl=.35001),dict(valid,kl=True),
                         dict(valid,kl=float('nan')),dict(valid,kl=-.001)]
                    if key.endswith('step'):
                        bad.append(dict(valid,kl=.05001))
                    if key.endswith('total'):
                        bad.extend([dict(valid,mean=None),dict(valid,mean=float('inf'))])
                    if key.endswith('total') and key!='raw_total':
                        bad.extend([dict(valid,mean=.05001),dict(valid,prefix_max=.04901)])
                for value in bad:
                    invalid=[*records[:3],{**records[-1],key:value}]
                    with self.subTest(name=name,key=key,value=value):
                        with self.assertRaises(ValueError):
                            metrics(invalid,name)
                        with self.assertRaises(ValueError):
                            history_limits({**history,name:invalid})

    # FR-32 核對逐幀優化和原始公式，包含同分、父代停步、回放消費、價值與診斷。
    def test_equivalence(self):
        from . import escape as x,scenes as s
        from walk_v16 import escape as old_rule
        models=untrained()
        for z in (torch.zeros(9),torch.tensor([0.,1.,1.,0.,0.,0.,0.,0.,0.]),torch.arange(9.)):
            for q in (z,z.clone(),z.flip(0)):
                self.assertEqual(x.selected(z,q,int(z.argmax())),int(x.pick(z,q,True)))
        for c in s.fixed('smoke'):
            for role in ('fixed','v17_child'):
                e=x.rollout(c,models[role],name=role)
                ref=m.play(c,actions=[r.action for r in e.rows])
                self.assertEqual(replace(e,rows=tuple(replace(r,logp=0.,value=0.) for r in e.rows)),ref)
                for obs,info in zip(e.rows,x.prefixes(c,e),strict=True):
                    for name in x.METERED:
                        if not getattr(info,'view',None):
                            expected=old_rule.effective(x.role(name),info,obs.action)
                            actual=x.effective(name,info,obs.action)
                            self.assertEqual(actual.pulse,expected.pulse)
                            self.assertEqual(actual.raw is None,expected.raw is None)
                            if actual.raw is not None:
                                self.assertTrue(torch.equal(actual.raw,expected.raw))

    # FR-32 核對全段重算的共用邊界，確認不同序列不會被合併。
    def test_distinct_ledgers(self):
        """FR-32：逐幀同一份已驗收支才可共用重算。後段不同或少一幀皆須獨算。"""
        from . import evaluate as ev
        a,b,c=object(),object(),object()
        paths=dict(first=[a,b],same=[a,b],cut=[a],different=[a,c])
        with patch.object(ev,'drift',side_effect=lambda rows:tuple(rows)) as calc:
            results=ev.actual_drift(paths)
            self.assertEqual(calc.call_count,3)
            self.assertEqual(results,{k:tuple(v) for k,v in paths.items()})
            self.assertEqual(ev.actual_drift(paths,reuse=False),results)
            self.assertEqual(calc.call_count,7)

    # FR-32：比對快取和逐版重算，拒絕篡改的動作、機率、遮罩和帳目。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),11)
        self.assertNotEqual(ids['v17_child'],ids['v11_child'])
        with self.assertRaises(ValueError):
            ev.versions({**models,'v11_child':old.Adapter(m.Policy())})
        cases=s.fixed('smoke')
        locked=ev.predict(cases,models)
        data=ev.replay(cases,models,locked)
        simple=ev.replay(cases,models,locked,reuse=False)
        for key in data.keys()-{'recovery'}:
            self.assertEqual(data[key],simple[key],key)
        c=cases[0]
        _,games,_=ev.forecast(c,models)
        e=games['v17_child']
        rows=ev.shadow(c,e,models,'v17_child')
        self.assertNotIn('imitation',rows[0][1])
        i=rows[0][0]
        for r in [replace(e.rows[i],logp=.1),replace(e.rows[i],action=99)]:
            with self.assertRaises(ValueError):
                ev.validate_shadow(rows,replace(e,rows=(*e.rows[:i],r,*e.rows[i+1:])),'v17_child')
        rows[0][1]['v11_child']=12
        with self.assertRaises(ValueError):
            ev.validate_shadow(rows,e,'v17_child')
        for i,result in enumerate(data['interventions']):
            self.assertEqual(set(result['frames']),set(ev.METERED))
            child=result['frames']['v17_child']
            self.assertEqual(len(child),sum(result['status'].values()))
            self.assertEqual(sum(r['eligible'] for r in child),result['eligible_pool'])
            for name,frames in result['frames'].items():
                self.assertEqual([r['step'] for r in frames],sorted({r['step'] for r in frames}))
                for r in frames:
                    self.assertEqual(r['action'],locked['games'][i]['actions'][name][r['step']])
                    self.assertEqual(r['switched'],r['action']!=r['parent'])
                    self.assertTrue(0<=r['spent']<=r['window']<=r['cap']<=.32)
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(len(item['refs']),8)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        saved=locked['games'][0]['sight']['v17_child']
        locked['games'][0]['sight']['v17_child']='invalid'
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)
        locked['games'][0]['sight']['v17_child']=saved
        locked['games'][0]['actions']['v17_child'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(cases,models,locked)


    # FR-32 若唯一優勢來自拒絕再次走回舊支路，必須拿出當時的出口紀錄和對手實採證明。
    def test_branch_witness(self):
        from types import SimpleNamespace as Record
        from . import evaluate as ev,scenes as s
        r=branch()
        obs=(*r[-1][0][:6],43,*r[-1][0][7:])
        no_exit=seen(r[:-1],obs)
        wins={k:dict(direct=1,arrived=1,navigation=0) for k in ev.NAMES}
        wins['v12_child']=dict(direct=0,arrived=0,navigation=0)
        actions={k:Record(rows=[Record(action=a,control='policy',obs=obs)])
                 for k,a in [('v12_child',5),('v17_child',1)]}
        votes={'parent':1,'v12_child':5,'v17_child':1}

        # 只換事前紀錄或舊版建議，檢查是否還能證明首個實採差異。
        def proof(info,record):
            return ev.gain(s.fixed('smoke')[0],actions,wins,[(0,record,info,True,{}, {})])['autonomous']

        self.assertTrue(proof(no_exit,votes))
        self.assertFalse(proof(path(()),votes))
        self.assertFalse(proof(no_exit,{**votes,'v12_child':1}))
        wins['v17_child']['navigation']=1
        self.assertFalse(proof(no_exit,votes))

    # FR-32 前段、雙臂都要嚴格改善。未到、未決或接管不得代替成功選路。
    def test_strict(self):
        from .experiment import progress
        totals=dict(arrived=64,direct=63,navigation=1,fallback=.01,loop=15,loop_games=4,timeout=24,
                    long_frames=3,multi=3,reentry=4,multi_games=2,reentry_games=1,trio=3,trio_games=2)
        versions=[f'v{i}_child' for i in range(11,18)]
        joint=dict(common=62,child_extra=14,prior_extra=14)
        families={f:dict(n=16,models={k:dict(arrived=12,revisits=50,timeout=4) for k in versions})
                  for f in ('detour','transfer','escape')}
        families['transfer']['models']['v17_child']['timeout']=3
        junctions=[dict(index=i,models={k:[dict(outcome='side' if k=='v17_child' else 'wrong'),
                                           dict(outcome='side')] for k in versions}) for i in range(16)]
        refs={k:totals for k in versions}

        # 使用獨立副本逐一破壞必要條件，任何一項不合均不得通過。
        def valid(group=families,choices=junctions,summary=refs,pair=joint):
            return progress(summary,pair,group,choices)

        import copy
        self.assertTrue(valid())
        for key in ('transfer','escape','detour'):
            for n in (15,16.,True):
                self.assertFalse(valid({**families,key:dict(families[key],n=n)}))
        for family,key,val in [('transfer','timeout',4),('escape','timeout',5),
                               ('detour','revisits',51),('detour','arrived',11),('detour','arrived',True)]:
            group=copy.deepcopy(families)
            group[family]['models']['v17_child'][key]=val
            self.assertFalse(valid(group))
        for k in ('v12_child','v13_child','v14_child','v16_child'):
            group=copy.deepcopy(families)
            group['detour']['models'][k]['arrived']=13
            self.assertFalse(valid(group))
        for stage,v in ((0,'unreached'),(0,'control'),(0,'undecided'),(0,'unknown'),(1,'back'),(1,'wrong')):
            records=copy.deepcopy(junctions)
            records[0]['models']['v17_child'][stage]['outcome']=v
            self.assertFalse(valid(choices=records))
        same=copy.deepcopy(junctions)
        for j in same:
            j['models']['v17_child'][0]['outcome']='wrong'
        for bad in (same,junctions[:-1],junctions[1:]+junctions[1:2]):
            self.assertFalse(valid(choices=bad))
        for k in ('multi','multi_games','loop','loop_games','trio','trio_games'):
            self.assertFalse(valid(summary={**refs,'v16_child':{**totals,k:0}}))
        for k in ('timeout','long_frames','reentry','reentry_games','navigation','fallback','arrived','direct'):
            for name in versions[:-1]:
                better={**totals,k:totals[k]+1 if k in ('arrived','direct') else 0}
                self.assertFalse(valid(summary={**refs,name:better}),k)
        for key,val in [('common',0),('common',64),('child_extra',15),('prior_extra',13),('child_extra',float('nan'))]:
            self.assertFalse(valid(pair={**joint,key:val}))
        for bad in (True,-1,.5,float('nan')):
            self.assertFalse(valid(summary={**refs,'v17_child':{**totals,'trio':bad}}))

    # FR-32 交集只算兩版都自主抵達，等待、短停和額外完成局不能抵銷繞路。
    def test_distance(self):
        from . import measures as ms
        rows=[dict(fixed=dict(moves=5),v16_child=dict(moves=x,direct=ok),
                   v13_child=dict(moves=300,direct=1),v17_child=dict(moves=y,direct=new)) for x,y,ok,new in
              ((7,6,1,1),(4,4,1,1),(5,6,1,1),(55,1,0,1),(1,55,1,0))]
        v=ms.efficiency(rows)
        self.assertEqual([v[k] for k in ('common','prior_only','child_only','prior_extra','child_extra',
                         'prior_moves','child_moves','better','equal','worse')],[3,1,1,2,2,16,16,1,1,1])
        self.assertEqual(ms.efficiency(rows[3:])['common'],0)

    # FR-32 每個圖族計時皆須走過取景入口，首幀、十次暖機與百次量測分開。
    def test_timing(self):
        from . import evaluate as ev,scenes as s,escape as x
        cases=s.fixed('smoke')
        with patch.object(x,'observe',wraps=x.observe) as take:
            measured=ev.timing(cases,untrained())
        self.assertEqual(take.call_count,6*11*111)
        for c in cases:
            group=measured['families'][c.family]
            self.assertEqual(group['sources'],[s.source(c)])
            for role in ev.NAMES:
                self.assertEqual(group['models'][role]['samples'],100)
                self.assertEqual(group['models'][role]['warmup'],10)

    # FR-32 抽樣不干擾正式首選，亂數一致時兩個零方向層的全局軌跡一致。
    def test_sampled(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        c=s.fixed('smoke')[0]
        state=torch.random.get_rng_state()
        before=ev.versions(models)
        pair=ev.probe(c,models,0)
        self.assertEqual(pair['v16_child']['actions'],pair['v17_child']['actions'])
        self.assertEqual(pair['v16_child']['runs'],pair['v17_child']['runs'])
        self.assertEqual(sum(pair['v17_child']['kinds'].values()),len(pair['v17_child']['runs']))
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
                               wait=sum(r['control']=='wait' for r in frames),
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
    return dict(sights=examples(),forks=[paired_fork(t,k) for t in (True,False) for k in ('v15_child','v16_child')],
                bypasses=[bypass(k) for k in ('v14_child','v16_child')],
                corridors=[corridor(k) for k in ('v13_child','v14_child')],
                reserve=reserve(),roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()),movement=check,
                periods=[cycles(toy(n)) for n in (1,2,24)])
