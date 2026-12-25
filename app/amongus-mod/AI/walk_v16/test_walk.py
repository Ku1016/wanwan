"""FR-32、D-13　第十九期離線合成檢查。不更新權重、不抽封存題。"""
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

torch.set_num_threads(1)


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v16')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with (patch.object(g,'trial_root',return_value=root),patch.object(g,'require_approval'),
                  patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl'))):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v16',cap=285,start=time.monotonic(),threads=1,cores=4,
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
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'argv',['walk_v16','verify-once']),patch.object(g,'claim') as claim:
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
        for n in range(4,16):
            used.update(import_module(f'walk_v{n}.scenes').SIZES)
        used.update(SIZES)
        self.assertEqual(len(used),2145)
        self.assertFalse(used.intersection(s.SIZES))
        self.assertEqual(len(set(s.SIZES)),150)
        a,b=s.SIZES[52]
        self.assertGreaterEqual(b-a,4)
        doors=[(h,w) for w in range(68,71) for h in range(35,44)][:25]
        pool=sorted([(h,w) for w in range(53,71) for h in range(27,w+1)
                     if 102<=h+w<=112 and (h,w) not in used and (h,w) not in doors],key=sum)
        pairs=list(zip(s.FAMILIES*25,s.SIZES,strict=True))
        self.assertEqual({size for kind,size in pairs if kind=='bend'},set(pool[:25]))
        self.assertEqual({size for kind,size in pairs if kind not in ('bend','door')},set(pool[25:125]))
        self.assertEqual({size for kind,size in pairs if kind=='door'},
                         set(doors))
        self.assertTrue(all(a+b<=112 for kind,(a,b) in pairs))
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
                self.assertEqual(diagonals,size[0])
                reversed_gate=replace(c,links=((b,a,k),))
                self.assertNotIn(c.start,m._routes(reversed_gate,None))
                other=s.build('smoke','door',size,random.Random(seed),unsupported=True)
                self.assertFalse(other.supported)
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
            c=s.build('smoke',f,size,Far(19))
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


# 用另一張自測小圖和固定分數，逐幀保留事前證據、收支與實採。全程不用模型。
def bypass(name):
    from . import escape as x
    from walk_v4.scenes import Scene
    cells={(i,0) for i in range(7)}|{(2,1)}|{(i,2) for i in range(2,60)}|{(59,j) for j in range(2,44)}
    c=Scene('smoke','detour',18,frozenset(cells),(0,0),(59,43))
    w,h,cash=m.World(c),x.History(),x.Meter()
    steps=[]
    while not w.reason:
        obs=w.observe_local()
        info=h.before(obs,w.event)
        z=torch.tensor([v if obs[0]&(1<<a) else -1e9 for a,v in
                        enumerate((-1.5,.8,.1,.3,.1,0.,.1,-.3,.1))])
        parent=int(z.argmax())
        facts=x.effective(name,info,parent)
        q,fee=x.payment(name,cash,z,facts,torch.tensor([-.55,-.55,-.3]),torch.zeros(4))
        a=int(x.pick(z,q,True))
        steps.append(dict(pos=w.pos,kind=x.mode(name,info,parent),parent=parent,action=a,
                          mask=obs[0],actual=x.cost(z,q),original=torch.equal(z,q),**vars(fee)))
        row,_=w.advance(a)
        if row.control!='policy' or a!=row.action:
            raise ValueError('自測不容許代步')
        h.advance(obs,row.action)
    return dict(reason=w.reason,steps=steps,remaining=sum(abs(i-j) for i,j in zip(w.pos,c.goal)))


# 自測兩圖只有遠端出口不同。第一次岔路的直行支路相同，第二次可能直行才正確。
def twin(turn=True):
    from walk_v4.scenes import Scene
    cells={(i,0) for i in range(6)}|{(2,1),(10,3),(10,4)}|{(i,2) for i in range(2,14)}
    y=4 if turn else 2
    cells|={(i,y) for i in range(10,61)}|{(60,j) for j in range(y,42)}
    return Scene('smoke','detour',19,frozenset(cells),(0,0),(60,41))


# 同一固定父代分數在兩圖各自走完全程，回傳可由另一語言逐格核算的實採。
def paired_fork(turn,name):
    from . import escape as x
    w,h,cash=m.World(twin(turn)),x.History(),x.Meter()
    steps=[]
    while not w.reason:
        obs=w.observe_local()
        z=torch.tensor([v if obs[0]&(1<<i) else -1e9 for i,v in
                        enumerate((-1.5,.8,.1,.3,.1,0.,.1,-.3,.1))])
        parent=int(z.argmax())
        info=x.bind(h.before(obs,w.event),z)
        facts=x.effective(name,info,parent)
        q,fee=x.payment(name,cash,z,facts,torch.tensor([-.55,-.55,-.3]),torch.zeros(4))
        action=int(x.pick(z,q,True))
        kind=x.mode(name,info,parent)
        steps.append(dict(pos=w.pos,obs=obs[:1]+obs[2:],parent=parent,action=action,rule=kind,
                          actual=x.cost(z,q),source=info.example if kind=='fork' else None,**vars(fee)))
        row,_=w.advance(action)
        if row.control!='policy' or row.action!=action:
            raise ValueError('岔路自測不能代步')
        h.advance(obs,action)
    return dict(turn=turn,name=name,reason=w.reason,steps=steps,end=w.pos)


# 將已確認的前例與第二個路口一起旋轉或鏡像，保留可干預的中斷與提示。
def approach(forward=1,side=3,alter=''):
    from . import escape as x
    h=x.History()
    f,b=forward,(forward+3)%8+1
    dirs=(f,f,f,f,f,b,b,b,side,side)+(f,)*8
    w=m.World(twin())
    for i,a in enumerate((*dirs,None)):
        # 原圖重建遮罩和可見紀錄，轉換後只用目前幀的資料。
        obs=w.observe_local()
        back=(side+3)%8+1
        remap={0:0,1:f,5:b,3:side,7:back}
        dx,dy=m.DIR[f]
        sx,sy=m.DIR[side]
        u,v=obs[2:4]
        row=list(obs)
        for idx in (0,6,7,8):
            row[idx]=sum(1<<d for k,d in remap.items() if obs[idx]&(1<<k))
        row[1]=b if alter=='teacher' else 0
        row[2:4]=[u*dx+v*sx,u*dy+v*sy]
        row[4]=remap[obs[4]]
        if alter=='pause' and i==11:
            h.before(tuple(row),False)
            h.advance(tuple(row),0)
        if alter=='control' and i==11:
            h.before((1,0,*row[2:-1],1),False)
            h.advance((1,0,*row[2:-1],1),0)
        if alter=='open' and i==5:
            row[0]|=1<<f
        if alter=='exit' and i==4:
            row[0]|=1<<side
        if alter=='jump' and i==10:
            row[2]+=1
        if a is None:
            if alter=='used':
                row[6]|=1<<side
            if alter=='blocked':
                row[8]|=1<<f
            if alter=='missing':
                h.returned.clear()
            if alter=='lie':
                h.trail.steps[4]=((0,0),*h.trail.steps[4][1:])
            if alter=='reverse':
                row[4]=b
            if alter=='dead':
                row[7]|=1<<f
            if alter=='different':
                row[0]^=(1<<side)|(1<<back)
        info=h.before(tuple(row),i==11 and alter=='event')
        if a is None:
            return info
        h.advance(tuple(row),a)
        w.advance({f:1,b:5,side:3}[a])


class Fork(unittest.TestCase):
    # FR-32 眼前資訊相同時兩圖須同選，並保留走錯新側路造成的額外成本。
    def test_twins(self):
        from . import measures as ms
        for name in ('v15_child','v16_child','v16_control'):
            left,right=[paired_fork(t,name) for t in (True,False)]
            self.assertEqual(left['steps'][:19],right['steps'][:19])
            self.assertEqual(left['steps'][2]['action'],1)
            old_rule=name=='v15_child'
            self.assertEqual(left['steps'][18]['action'],1 if old_rule else 3)
            self.assertEqual(left['reason'],'timeout' if old_rule else 'arrived')
            self.assertEqual(len(left['steps']),112 if old_rule else 107)
            self.assertEqual(right['reason'],'arrived')
            self.assertEqual(len(right['steps']),107 if old_rule else 111)
            for game in (left,right):
                c=twin(game['turn'])
                ep=m.play(c,actions=[s['action'] for s in game['steps']])
                records=ms.first_choices(c,ep)
                self.assertEqual(len(records),2 if game['turn'] else 1)
                self.assertEqual(records[0]['outcome'],'wrong')
                if game['turn']:
                    self.assertEqual(records[1]['outcome'],'wrong' if old_rule else 'side')
                    brief=replace(ep,rows=ep.rows[:8])
                    self.assertEqual(ms.first_choices(c,brief)[1]['outcome'],'unreached')

    # FR-32 只有同段真實去回可以借用，改變教師提示不影響證據。
    def test_observed_only(self):
        from . import escape as x
        for f in (1,3,5,7):
            for side in ((f+1)%8+1,(f+5)%8+1):
                info=approach(f,side)
                self.assertEqual(info.example,approach(f,side,'teacher').example)
                self.assertEqual((info.example['front'],info.example['side'],info.example['depth']),(f,side,3))
                z=torch.full((9,),-1e9)
                z[0],z[f],z[side],z[(f+3)%8+1]=-1.5,.8,.3,0.
                facts=x.bind(info,z)
                self.assertEqual(x.mode('v16_child',facts,f),'fork')
                self.assertEqual(x.mode('v15_child',facts,f),'pause')
                self.assertEqual(x.mode('v16_child',facts,side),'pause')
                for bad in ('pause','control','open','exit','jump','used','blocked','missing',
                            'lie','reverse','dead','different','event'):
                    self.assertIsNone(approach(f,side,bad).example,bad)

    # FR-32 停步最大增分仍可改變首選就保留停步提案，校正、影子重演與實採同看原分數。
    def test_pause_margin(self):
        from . import escape as x,learn as l
        name='v16_child'
        info=approach()
        for gap,kind in ((-1.,'regular'),(.5,'pause'),(1.6,'pause'),(1.6000001,'pause'),(1.61,'fork')):
            z=torch.tensor([.8-gap,.8,-1e9,.3,-1e9,0.,-1e9,-1e9,-1e9])
            choice=int(z.argmax())
            bound=x.bind(info,z)
            self.assertEqual(x.mode(name,bound,choice),kind)
            direct=x.effective(name,bound,choice)
            view=l.view(dict(evidence=[info],negative=torch.tensor([choice]),z=z[None]),name)
            self.assertEqual(view['evidence'][0].pulse,direct.pulse)
            q,fee=x.payment(name,x.Meter(),z,direct,torch.tensor([-.55,-.55,-.3]),torch.full((4,),1.6))
            if kind=='fork':
                self.assertEqual(q[0],z[0])
                self.assertFalse(fee.pooled)
            elif kind=='pause':
                self.assertTrue(torch.equal(q[1:],z[1:]))
                self.assertGreater(q[0],z[0])

    # FR-32 累積餘額不能繞過方向計時。保存實扣但未改選的數字與前例，不得假設零支出。
    def test_fees(self):
        import json
        from . import escape as x,evaluate as ev
        name='v16_child'
        z=torch.tensor([-1.5,.8,-1e9,.3,-1e9,0.,-1e9,-1e9,-1e9])
        for scale in (0.,.1,1.):
            info=x.bind(approach(),z)
            facts=x.effective(name,info,1)
            cash=x.Meter()
            cash.credit=.5
            q,fee=x.payment(name,cash,z,facts,torch.tensor([-.55,-.55,-.3])*scale,torch.zeros(4))
            a=int(x.pick(z,q,True))
            row=(18,{'parent':1,name:a},info,True,{name:q},{name:fee})
            record,=json.loads(json.dumps(ev.direction_log([row],name),allow_nan=False))
            self.assertEqual(record['source']['depth'],3)
            self.assertEqual(record['reason'],'changed' if scale==1 else 'unchanged')
            self.assertEqual(a,3 if scale==1 else 1)
            self.assertAlmostEqual(record['spent'],x.cost(z,q))
            self.assertAlmostEqual(record['left']+record['spent'],.549)
            self.assertEqual(record['window'],.049)
            self.assertEqual(record['spent']>0,scale>0)
        z[1]=2.
        cash=x.Meter()
        cash.credit=.5
        q,fee=x.payment(name,cash,z,facts,torch.tensor([-.55,-.55,-.3]),torch.zeros(4))
        self.assertTrue(fee.deferred and not fee.spent and torch.equal(q,z))
        self.assertEqual(ev.disposition(fee,1,False),'time')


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


# 以未受訓的共用父代建立十種獨立走法。
def untrained():
    import copy
    a=m.Policy()
    from .escape import Adapter
    b=Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v11_child=b,v12_child=b,
                v13_child=b,v14_child=b,v15_child=b,v16_control=Adapter(a),v16_child=b)


class Evaluation(unittest.TestCase):
    # FR-32 逐步與累計值須成對封存。任一歷期缺值都不能只用剩下的最大值交付。
    def test_saved_drift(self):
        from .experiment import metrics,history_limits
        names=('','raw_','fourteen_','fifteen_','sixteen_','seventeen_','eighteen_')
        row=dict(loss=.1)
        for i,k in enumerate(names):
            row[k+'step']=dict(kl=.005*i)
            row[k+'total']=dict(mean=.01,kl=.03,prefix_max=.02)
        parent={k:v for k,v in row.items() if k in ('loss','step','total','raw_step','raw_total')}
        control=metrics([parent]*4,'v16_control')
        child=metrics([row]*4,'v16_child')
        self.assertEqual(child[0]['eighteen_step']['kl'],.005*6)
        self.assertEqual(history_limits(dict(v16_control=control,v16_child=child)),(.005*6,.01))
        for prefix in names:
            for field in ('step','total'):
                incomplete={k:v for k,v in row.items() if k!=prefix+field}
                with self.assertRaises(ValueError):
                    metrics([row,row,row,incomplete],'v16_child')
                with self.assertRaises(ValueError):
                    history_limits(dict(v16_control=control,v16_child=[incomplete,*child[1:]]))
        with self.assertRaises(ValueError):
            history_limits(dict(v16_child=child))
        with self.assertRaises(ValueError):
            history_limits(dict(v16_control=control,v16_child=child[:3]))
        bad=dict(row,seventeen_step=dict(kl=float('nan')))
        with self.assertRaises(ValueError):
            history_limits(dict(v16_control=control,v16_child=[bad]*4))

    # FR-32 封存與出報都須檢查數值內容，不接受空物件、無效數字或超過原始累計上限。
    def test_metric_payload(self):
        from .experiment import metrics,history_limits
        row=dict(loss=.34,step=dict(kl=.05),total=dict(kl=.18,mean=.02,prefix_max=.03),
                 raw_step=dict(kl=.02),raw_total=dict(kl=.35,mean=.03))
        child=dict(row)
        for name in ('fourteen_','fifteen_','sixteen_','seventeen_','eighteen_'):
            child[name+'step']=row['step']
            child[name+'total']=row['total']
        history=dict(v16_control=[row]*4,v16_child=[child]*4)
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
        from walk_v15 import escape as old_rule
        models=untrained()
        for z in (torch.zeros(9),torch.tensor([0.,1.,1.,0.,0.,0.,0.,0.,0.]),torch.arange(9.)):
            for q in (z,z.clone(),z.flip(0)):
                self.assertEqual(x.selected(z,q,int(z.argmax())),int(x.pick(z,q,True)))
        for c in s.fixed('smoke'):
            for role in ('fixed','v16_child'):
                e=x.rollout(c,models[role],name=role)
                ref=m.play(c,actions=[r.action for r in e.rows])
                self.assertEqual(replace(e,rows=tuple(replace(r,logp=0.,value=0.) for r in e.rows)),ref)
                for obs,info in zip(e.rows,x.prefixes(c,e),strict=True):
                    for name in x.METERED:
                        if not info.example:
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
        self.assertEqual(len(ids),10)
        self.assertNotEqual(ids['v16_child'],ids['v11_child'])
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
        e=games['v16_child']
        rows=ev.shadow(c,e,models,'v16_child')
        self.assertNotIn('imitation',rows[0][1])
        i=rows[0][0]
        for r in [replace(e.rows[i],logp=.1),replace(e.rows[i],action=99)]:
            with self.assertRaises(ValueError):
                ev.validate_shadow(rows,replace(e,rows=(*e.rows[:i],r,*e.rows[i+1:])),'v16_child')
        rows[0][1]['v11_child']=12
        with self.assertRaises(ValueError):
            ev.validate_shadow(rows,e,'v16_child')
        for i,result in enumerate(data['interventions']):
            self.assertEqual(set(result['frames']),set(ev.METERED))
            child=result['frames']['v16_child']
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
            self.assertEqual(len(item['refs']),7)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v16_child'][0]=999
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
                 for k,a in [('v12_child',5),('v16_child',1)]}
        votes={'parent':1,'v12_child':5,'v16_child':1}

        # 只換事前紀錄或舊版建議，檢查是否還能證明首個實採差異。
        def proof(info,record):
            return ev.gain(s.fixed('smoke')[0],actions,wins,[(0,record,info,True,{}, {})])['autonomous']

        self.assertTrue(proof(no_exit,votes))
        self.assertFalse(proof(path(()),votes))
        self.assertFalse(proof(no_exit,{**votes,'v12_child':1}))
        wins['v16_child']['navigation']=1
        self.assertFalse(proof(no_exit,votes))

    # FR-32 旁路嚴格勝十八且不低於十五至十七，所有旁路含逾時重訪都入帳。其餘逐版比較。
    def test_strict(self):
        from .experiment import progress
        a=dict(arrived=64,direct=63,navigation=1,fallback=.01,loop=15,loop_games=4,timeout=24,
               long_frames=3,multi=3,reentry=4,multi_games=2,reentry_games=1,trio=3,trio_games=2)
        b={**a,'multi':0,'multi_games':0,'loop':0,'loop_games':0,'trio':0,'trio_games':0}
        joint=dict(common=62,child_extra=14,prior_extra=14)
        family=dict(n=16,models={k:dict(arrived=n,revisits=v) for k,n,v in
                    [('v12_child',4,110),('v13_child',3,90),('v14_child',4,110),('v15_child',3,138),('v16_child',4,138)]})
        self.assertTrue(progress(b,b,b,b,a,a,joint,family))
        self.assertTrue(progress(a,a,a,a,a,a,joint,family))
        for role,key,v in [('v12_child','arrived',5),('v13_child','arrived',5),('v14_child','arrived',5),('v15_child','arrived',4),('v16_child','revisits',139),
                           ('v16_child','arrived',True),('v15_child','arrived',16),('v16_child','arrived',17),
                           ('v15_child','revisits',float('nan')),('v16_child','revisits',-1)]:
            items=family['models']
            group=dict(n=16,models={**items,role:{**items[role],key:v}})
            self.assertFalse(progress(a,a,a,a,a,a,joint,group),key)
        for bad in ({},dict(family,n=15),dict(family,n=16.0)):
            self.assertFalse(progress(a,a,a,a,a,a,joint,bad))
        for k in ('multi','multi_games','loop','loop_games','trio','trio_games'):
            self.assertFalse(progress(a,a,a,a,{**a,k:0},a,joint,family))
        for k in ('timeout','long_frames','reentry','reentry_games','navigation','fallback','arrived','direct'):
            for idx in range(5):
                refs=[a]*5
                refs[idx]={**a,k:a[k]+1 if k in ('arrived','direct') else 0}
                self.assertFalse(progress(*refs,a,joint,family),k)
        for key,val in [('common',0),('common',64),('child_extra',15),('prior_extra',13),('child_extra',float('nan'))]:
            self.assertFalse(progress(a,a,a,a,a,a,{**joint,key:val},family))
        for bad in (True,-1,.5,float('nan')):
            self.assertFalse(progress(a,a,a,a,a,{**a,'trio':bad},joint,family))

    # FR-32 交集只算兩版都自主抵達，等待、短停和額外完成局不能抵銷繞路。
    def test_distance(self):
        from . import measures as ms
        rows=[dict(fixed=dict(moves=5),v15_child=dict(moves=x,direct=ok),
                   v13_child=dict(moves=300,direct=1),v16_child=dict(moves=y,direct=new)) for x,y,ok,new in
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
        self.assertEqual(pair['v15_child'],pair['v16_child'])
        self.assertEqual(sum(pair['v16_child']['kinds'].values()),len(pair['v16_child']['runs']))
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
    return dict(forks=[paired_fork(t,k) for t in (True,False) for k in ('v15_child','v16_child')],
                bypasses=[bypass(k) for k in ('v14_child','v16_child')],
                corridors=[corridor(k) for k in ('v13_child','v14_child')],
                reserve=reserve(),roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()),movement=check,
                periods=[cycles(toy(n)) for n in (1,2,24)])
