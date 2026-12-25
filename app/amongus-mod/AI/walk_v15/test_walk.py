"""FR-32、D-13　第十八期離線合成檢查。不更新權重、不抽封存題。"""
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
        self.assertEqual(g.LABEL,'walk-v15')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with (patch.object(g,'trial_root',return_value=root),patch.object(g,'require_approval'),
                  patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl'))):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v15',cap=285,start=time.monotonic(),threads=1,cores=4,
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
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'argv',['walk_v15','verify-once']),patch.object(g,'claim') as claim:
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
        for n in range(4,15):
            used.update(import_module(f'walk_v{n}.scenes').SIZES)
        used.update(SIZES)
        self.assertEqual(len(used),1995)
        self.assertFalse(used.intersection(s.SIZES))
        self.assertEqual(len(set(s.SIZES)),150)
        a,b=s.SIZES[52]
        self.assertGreaterEqual(b-a,4)
        pool=sorted([(h,w) for w in range(50,71) for h in range(25,w+1) if 96<=h+w<=101],key=sum)
        pairs=list(zip(s.FAMILIES*25,s.SIZES,strict=True))
        self.assertEqual({size for kind,size in pairs if kind=='bend'},set(pool[:25]))
        self.assertEqual({size for kind,size in pairs if kind not in ('bend','door')},set(pool[25:125]))
        self.assertEqual({size for kind,size in pairs if kind=='door'},
                         {(h,w) for w in range(63,68) for h in range(39,44)})
        self.assertTrue(all(a+b<=110 if kind=='door' else a+b<=101 for kind,(a,b) in pairs))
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

    # FR-32 切斷必經通道或雙臂，逐一檢查死巷末端與新路網的連通性。
    def test_channels(self):
        from . import scenes as s
        for family in s.NEW:
            for seed in range(6):
                c=s.build('smoke',family,(38,58),random.Random(seed))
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



# 採最長回頭及雙臂距離，讓合成障礙最早生效、最晚解除。
class Far(random.Random):
    # 選出最長的分支尺寸。
    def choice(self,seq):
        return max(seq)

    # 依觸障與解除區間回傳最壞端點。
    def randrange(self,a,b=None,*args):
        return 1 if a==1 and b==4 else (b if b else a)-1


class Worst(unittest.TestCase):
    # FR-32 以自測重塑中段，所有非門尺寸都須能在期限內抵達。
    def test_all(self):
        from . import scenes as s
        for kind,size in zip(s.FAMILIES*25,s.SIZES,strict=True):
            if kind=='door':
                continue
            f='transfer' if kind=='bend' else kind
            c=s.build('smoke',f,size,Far(18))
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


# 直接消費一條來回路徑，僅修改指定的事前條件，用來查證不宜介入的情形。
def proof(direction=1,alter='',depth=3):
    from . import escape as x
    back=(direction+3)%8+1
    mask=1|1<<direction|1<<back
    dx,dy=m.DIR[direction]
    history=x.History()
    for i,t in enumerate([*range(-1,depth+1),*range(depth-1,-1,-1)]):
        pos=(10-t*dx,5-t*dy)
        end=i==2*depth+1
        a=direction if i<=depth else back
        legal=1|1<<back if t==depth and alter!='open' else mask
        dead=1<<direction if t==depth-1 and i>depth else 0
        control=0
        if end:
            if alter=='jump':
                pos=(1,1)
            if alter=='dead':
                dead=1<<back
            if alter=='mask':
                legal|=1<<(direction%8+1)
            if alter=='no_exit':
                legal=1|1<<direction
            if alter=='both':
                history.returned.add((pos,(10+dx,5+dy)))
            if alter=='missing':
                history.returned.discard(((10-dx,5-dy),(10-2*dx,5-2*dy)))
            if alter=='fabricated':
                history.trail.steps[2]=((0,0),*history.trail.steps[2][1:])
        if alter=='fork' and t==0:
            legal|=1<<(direction%8+1)
        if alter=='control' and i==2:
            legal,control,a=1,1,0
        if alter=='pause' and i==2:
            a=0
        obs=(legal,back if alter=='teacher' else direction,*pos,0,0,mask,dead,0,control)
        info=history.before(obs,alter=='event' and i==2)
        if end:
            return info
        history.advance(obs,a)


class Bypass(unittest.TestCase):
    # FR-32 盡頭退回後仍有一路可撤。第十步在相同餘額下離開，不能把第一次探索誤判為重訪。
    def test_exit(self):
        from . import escape as x
        before=bypass('v14_child')
        self.assertEqual((before['reason'],before['remaining']),('timeout',4))
        self.assertEqual(len(bypass('v12_child')['steps']),110)
        for name in x.CANDIDATES:
            after=bypass(name)
            self.assertEqual(after['steps'][:9],before['steps'][:9])
            self.assertEqual((after['reason'],len(after['steps'])),('arrived',110))
            self.assertEqual(before['steps'][9]['kind'],'regular')
            self.assertEqual(before['steps'][9]['action'],1)
            step=after['steps'][9]
            self.assertEqual((step['kind'],step['parent'],step['action']),('backtrack',1,5))
            self.assertTrue(step['pooled'] and step['timed']<step['floor']<=step['window']==step['cap'])
            self.assertAlmostEqual(step['actual'],step['spent'])
            self.assertAlmostEqual(step['spent']+step['left'],after['steps'][8]['left']+.049)
            self.assertLess(len(after['steps'])-len({r['pos'] for r in after['steps']}),
                            len(before['steps'])-len({r['pos'] for r in before['steps']}))

    # FR-32 只使用實際邊與合法來路，旋轉、鏡像或更換提示不改證據。拒絕中斷和偽造。
    def test_evidence(self):
        from . import escape as x
        for a in range(1,9):
            for depth in (3,4,8):
                for alter in ('','teacher'):
                    info=proof(a,alter,depth)
                    self.assertEqual(info.backtrack,a)
                    self.assertEqual(x.mode('v14_child',info,a),'regular')
                    self.assertEqual(x.mode('v15_child',info,a),'backtrack')
                    self.assertNotEqual(x.mode('v15_child',info,(a+3)%8+1),'backtrack')
                    self.assertNotEqual(x.mode('v15_child',info,0),'backtrack')
                    facts=x.effective('v15_child',info,a)
                    self.assertTrue(facts.pooled and facts.pulse<0)
                    self.assertEqual(facts.raw[a].tolist(),[1.,1.,1.])
                    self.assertEqual(float(facts.raw.sum()),3.)
        for bad in ('open','dead','jump','mask','no_exit','both','missing','fabricated','fork','event','control','pause'):
            self.assertFalse(proof(alter=bad).backtrack,bad)
        self.assertFalse(proof(depth=2).backtrack)

    # FR-32 只有證據不保證改選。零權重或不足的實際餘額都不能讓策略強制轉向。
    def test_unforced(self):
        from . import escape as x
        z=torch.tensor([-1.5,.8,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        for name in x.CANDIDATES:
            info=x.effective(name,proof(),1)
            for credit,weight in ((0.,torch.full((3,),-.5)),(.22,torch.zeros(3))):
                cash=x.Meter()
                cash.credit=credit
                q,fee=x.payment(name,cash,z,info,weight,torch.zeros(4))
                self.assertEqual(fee.deferred,not credit)
                self.assertTrue(torch.equal(q,z) and fee.spent==0)
                self.assertAlmostEqual(fee.left,credit+.049)
                with self.assertRaises(ValueError):
                    x.check_payment(name,z,q,replace(fee,pooled=False),info,1)


# 在六格直廊逐幀記錄累計餘額、是否延後、分布有無改變和真正消費的動作。
def corridor(name):
    from . import escape as x
    from walk_v4.scenes import Scene
    c=Scene('smoke','escape',17,frozenset((i,0) for i in range(-2,4)),(-1,0),(-2,0))
    w,h,cash=m.World(c),x.History(),x.Meter()
    steps=[]
    while not w.reason:
        obs=w.observe_local()
        info=h.before(obs,w.event)
        pos=w.pos[0]
        f=5 if pos==2 or pos==-1 and w.tick else 1
        z=torch.tensor([-1.5,0.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        z[f]=3. if pos==2 else 1.
        kind=x.mode(name,info,f)
        facts=x.effective(name,info,f)
        q,fee=x.payment(name,cash,z,facts,torch.tensor([-.55,-.55,-.3]),torch.zeros(4))
        a=int(x.pick(z,q,True))
        steps.append(dict(step=w.tick,kind=kind,action=a,parent=f,original=torch.equal(q,z),
                          actual=x.cost(z,q),**vars(fee)))
        r,_=w.advance(a)
        h.advance(obs,r.action)
    return dict(reason=w.reason,steps=steps)


class Short(unittest.TestCase):
    # FR-32 保留前三版的決策。新走法在第十步或更早靠現有餘額改選，途中不代步。
    def test_escape(self):
        for name in ('v11_child','v12_child'):
            self.assertEqual(len(corridor(name)['steps']),11)
        before=corridor('v13_child')
        self.assertEqual(before['reason'],'timeout')
        self.assertEqual(sum(r['kind']=='multi' and r['deferred'] for r in before['steps']),26)
        for name in ('v14_child','v15_control','v15_child'):
            now=corridor(name)
            self.assertEqual(now['reason'],'arrived')
            self.assertLessEqual(len(now['steps']),11)
            r=next(r for r in now['steps'] if r['action']!=r['parent'] and r.get('pooled'))
            self.assertIn(r['kind'],('multi','short'))
            self.assertTrue(r['pooled'] and r['timed']<r['floor']<=r['window']==r['cap'])
            self.assertLessEqual(r['step'],9)
            self.assertAlmostEqual(r['spent'],r['actual'])

    # FR-32 三格相異、連續逐邊、可離開、事前同向才介入。禁止以教師提示決定。
    def test_pattern(self):
        from . import escape as x
        actions=(1,1,5,5)
        fresh=path(actions)
        self.assertEqual(x.mode('v14_child',fresh,1),'trio')
        self.assertTrue(x.effective('v14_child',fresh,1).pooled)
        r=path(actions,visited=32)
        self.assertEqual(r.short,1)
        self.assertEqual(r.short_phi[1].tolist(),[1.,1.,1.])
        self.assertEqual(float(r.short_phi.sum()),3.)
        self.assertEqual(x.mode('v14_child',r,1),'short')
        self.assertFalse(x.effective('v14_child',r,5).pooled)
        for name in x.LEGACY[:-1]:
            self.assertFalse(x.effective(name,r,1).pooled)
        for bad in (path(actions,event=3),path(actions,event=4),path((1,1,0,5,5)),
                    path(actions,masks=[35,35,35,35,43]),path((1,5)*2),path(actions,dead=32)):
            self.assertFalse(bad.short)
        self.assertEqual(x.mode('v14_child',path(actions*2,visited=32),1),'multi')
        self.assertFalse(x.effective('v14_child',path(actions*2,visited=32),0).pooled)


# 原方向延後對照與新額度案例共用固定分數，不產生權重。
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


# 以未受訓的共用父代建立九種獨立走法。
def untrained():
    import copy
    a=m.Policy()
    from .escape import Adapter
    b=Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v11_child=b,v12_child=b,
                v13_child=b,v14_child=b,v15_control=Adapter(a),v15_child=b)


class Evaluation(unittest.TestCase):
    # FR-32 逐步與累計值須成對封存。任一歷期缺值都不能只用剩下的最大值交付。
    def test_saved_drift(self):
        from .experiment import metrics,history_limits
        names=('','raw_','fourteen_','fifteen_','sixteen_','seventeen_')
        row=dict(loss=.1)
        for i,k in enumerate(names):
            row[k+'step']=dict(kl=.005*i)
            row[k+'total']=dict(mean=.01,kl=.03,prefix_max=.02)
        parent={k:v for k,v in row.items() if k in ('loss','step','total','raw_step','raw_total')}
        control=metrics([parent]*4,'v15_control')
        child=metrics([row]*4,'v15_child')
        self.assertEqual(child[0]['seventeen_step']['kl'],.025)
        self.assertEqual(history_limits(dict(v15_control=control,v15_child=child)),(.025,.01))
        for prefix in names:
            for field in ('step','total'):
                incomplete={k:v for k,v in row.items() if k!=prefix+field}
                with self.assertRaises(ValueError):
                    metrics([row,row,row,incomplete],'v15_child')
                with self.assertRaises(ValueError):
                    history_limits(dict(v15_control=control,v15_child=[incomplete,*child[1:]]))
        with self.assertRaises(ValueError):
            history_limits(dict(v15_child=child))
        with self.assertRaises(ValueError):
            history_limits(dict(v15_control=control,v15_child=child[:3]))
        bad=dict(row,seventeen_step=dict(kl=float('nan')))
        with self.assertRaises(ValueError):
            history_limits(dict(v15_control=control,v15_child=[bad]*4))

    # FR-32 封存與出報都須檢查數值內容，不接受空物件、無效數字或超過原始累計上限。
    def test_metric_payload(self):
        from .experiment import metrics,history_limits
        row=dict(loss=.34,step=dict(kl=.05),total=dict(kl=.18,mean=.02,prefix_max=.03),
                 raw_step=dict(kl=.02),raw_total=dict(kl=.35,mean=.03))
        child=dict(row)
        for name in ('fourteen_','fifteen_','sixteen_','seventeen_'):
            child[name+'step']=row['step']
            child[name+'total']=row['total']
        history=dict(v15_control=[row]*4,v15_child=[child]*4)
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
        from walk_v14 import escape as old_rule
        models=untrained()
        for z in (torch.zeros(9),torch.tensor([0.,1.,1.,0.,0.,0.,0.,0.,0.]),torch.arange(9.)):
            for q in (z,z.clone(),z.flip(0)):
                self.assertEqual(x.selected(z,q,int(z.argmax())),int(x.pick(z,q,True)))
        for c in s.fixed('smoke'):
            for role in ('fixed','v15_child'):
                e=x.rollout(c,models[role],name=role)
                ref=m.play(c,actions=[r.action for r in e.rows])
                self.assertEqual(replace(e,rows=tuple(replace(r,logp=0.,value=0.) for r in e.rows)),ref)
                for obs,info in zip(e.rows,x.prefixes(c,e),strict=True):
                    for name in x.METERED:
                        if not info.backtrack:
                            expected=old_rule.effective(x.role(name),info,obs.action)
                            actual=x.effective(name,info,obs.action)
                            self.assertEqual(actual.pulse,expected.pulse)
                            self.assertEqual(actual.raw is None,expected.raw is None)
                            if actual.raw is not None:
                                self.assertTrue(torch.equal(actual.raw,expected.raw))

    # FR-32 同權重須標記決策身分，重演不得接受竄改或漏算對照。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),9)
        self.assertNotEqual(ids['v15_child'],ids['v11_child'])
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
        e=games['v15_child']
        rows=ev.shadow(c,e,models,'v15_child')
        self.assertNotIn('imitation',rows[0][1])
        i=rows[0][0]
        for r in [replace(e.rows[i],logp=.1),replace(e.rows[i],action=99)]:
            with self.assertRaises(ValueError):
                ev.validate_shadow(rows,replace(e,rows=(*e.rows[:i],r,*e.rows[i+1:])),'v15_child')
        rows[0][1]['v11_child']=12
        with self.assertRaises(ValueError):
            ev.validate_shadow(rows,e,'v15_child')
        for i,result in enumerate(data['interventions']):
            self.assertEqual(set(result['frames']),set(ev.METERED))
            child=result['frames']['v15_child']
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
            self.assertEqual(len(item['refs']),6)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v15_child'][0]=999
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
                 for k,a in [('v12_child',5),('v15_child',1)]}
        votes={'parent':1,'v12_child':5,'v15_child':1}

        # 只換事前紀錄或舊版建議，檢查是否還能證明首個實採差異。
        def proof(info,record):
            return ev.gain(s.fixed('smoke')[0],actions,wins,[(0,record,info,True,{}, {})])['autonomous']

        self.assertTrue(proof(no_exit,votes))
        self.assertFalse(proof(path(()),votes))
        self.assertFalse(proof(no_exit,{**votes,'v12_child':1}))
        wins['v15_child']['navigation']=1
        self.assertFalse(proof(no_exit,votes))

    # FR-32 旁路嚴格勝十七且不低於十五，所有旁路含逾時重訪都入帳。其餘逐版比較。
    def test_strict(self):
        from .experiment import progress
        a=dict(arrived=64,direct=63,navigation=1,fallback=.01,loop=15,loop_games=4,timeout=24,
               long_frames=3,multi=3,reentry=4,multi_games=2,reentry_games=1,trio=3,trio_games=2)
        b={**a,'multi':0,'multi_games':0,'loop':0,'loop_games':0,'trio':0,'trio_games':0}
        joint=dict(common=62,child_extra=14,prior_extra=14)
        family=dict(n=16,models={k:dict(arrived=n,revisits=v) for k,n,v in
                    [('v12_child',4,110),('v14_child',3,138),('v15_child',4,138)]})
        self.assertTrue(progress(b,b,b,a,a,joint,family))
        self.assertTrue(progress(a,a,a,a,a,joint,family))
        for role,key,v in [('v12_child','arrived',5),('v14_child','arrived',4),('v15_child','revisits',139),
                           ('v15_child','arrived',True),('v14_child','arrived',16),('v15_child','arrived',17),
                           ('v14_child','revisits',float('nan')),('v15_child','revisits',-1)]:
            items=family['models']
            group=dict(n=16,models={**items,role:{**items[role],key:v}})
            self.assertFalse(progress(a,a,a,a,a,joint,group),key)
        for bad in ({},dict(family,n=15),dict(family,n=16.0)):
            self.assertFalse(progress(a,a,a,a,a,joint,bad))
        for k in ('multi','multi_games','loop','loop_games','trio','trio_games'):
            self.assertFalse(progress(a,a,a,{**a,k:0},a,joint,family))
        for k in ('timeout','long_frames','reentry','reentry_games','navigation','fallback','arrived','direct'):
            for idx in range(4):
                refs=[a]*4
                refs[idx]={**a,k:a[k]+1 if k in ('arrived','direct') else 0}
                self.assertFalse(progress(*refs,a,joint,family),k)
        for key,val in [('common',0),('common',64),('child_extra',15),('prior_extra',13),('child_extra',float('nan'))]:
            self.assertFalse(progress(a,a,a,a,a,{**joint,key:val},family))
        for bad in (True,-1,.5,float('nan')):
            self.assertFalse(progress(a,a,a,a,{**a,'trio':bad},joint,family))

    # FR-32 交集只算兩版都自主抵達，等待、短停和額外完成局不能抵銷繞路。
    def test_distance(self):
        from . import measures as ms
        rows=[dict(fixed=dict(moves=5),v14_child=dict(moves=x,direct=ok),
                   v13_child=dict(moves=300,direct=1),v15_child=dict(moves=y,direct=new)) for x,y,ok,new in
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
        self.assertEqual(pair['v14_child'],pair['v15_child'])
        self.assertEqual(sum(pair['v15_child']['kinds'].values()),len(pair['v15_child']['runs']))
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
    return dict(bypasses=[bypass(k) for k in ('v14_child','v15_child')],
                corridors=[corridor(k) for k in ('v13_child','v14_child')],
                reserve=reserve(),roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()),movement=check,
                periods=[cycles(toy(n)) for n in (1,2,24)])


class Ledger(unittest.TestCase):
    # FR-32 同一餘額、相同多格事實只有新走法可及早支用，舊走法與非循環提案維持原限制。
    def test_shared_credit(self):
        from . import escape as x,evaluate as ev
        info=path((1,1,5,5)*2,visited=32)
        base=torch.tensor([-1.5,1.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        weight=torch.tensor([-.55,-.55,-.3])
        proofs={}
        for name in x.TIMED:
            cash=x.Meter()
            cash.credit=.2
            facts=x.effective(name,info,1)
            self.assertEqual(x.mode(name,info,1),'multi')
            q,fee=x.payment(name,cash,base,facts,weight,torch.zeros(4))
            x.check_payment(name,base,q,fee,facts,1)
            a=int(x.pick(base,q,True))
            proofs[name]=ev.witness(name,'multi',a,fee,(.2,0))
            self.assertEqual(a,1 if name=='v13_child' else 5)
            self.assertAlmostEqual(fee.left+fee.spent,.249)
            self.assertTrue(fee.deferred==(name=='v13_child'))
            self.assertEqual(cash.ticks,int(fee.deferred))
            for bad in (replace(fee,window=.03),replace(fee,floor=.1),replace(fee,spent=.4)):
                with self.assertRaises(ValueError):
                    x.check_payment(name,base,q,bad,facts,1)
        current,old=proofs['v15_child'],proofs['v13_child']
        self.assertEqual(ev.cause(current,old,False),'window')
        self.assertEqual(ev.cause({**current,'rule':'short'},old,True),'short')
        self.assertEqual(ev.cause(current,{**old,'role':'v12_child','rule':'trio'},True),'history')
        # 同一方向嘗試卻未能改選，依實際分布扣款，接著的一般方向仍受幀數限制。
        cash=x.Meter()
        cash.credit=.2
        q,fee=x.payment('v15_child',cash,base,facts,weight*.1,torch.zeros(4))
        self.assertEqual(int(x.pick(base,q,True)),1)
        self.assertTrue(0<fee.spent<.049)
        self.assertEqual(cash.ticks,0)
        common=x.effective('v15_child',path((1,5)),1)
        original,wait=x.payment('v15_child',cash,base,common,weight,torch.zeros(4))
        self.assertTrue(wait.deferred and torch.equal(original,base))
        self.assertEqual(wait.window,.049)
        self.assertEqual(ev.disposition(wait,1,False),'time')
        _,reset=x.payment('v15_child',cash,base,replace(facts,reset=True),weight,torch.zeros(4))
        self.assertTrue(reset.deferred and reset.left==.049)
        self.assertEqual(ev.disposition(reset,1,False),'balance')
        for z,why in ((base*3,'peak'),(base.clone(),'stopped'),(base.clone(),'single')):
            if why=='stopped':
                z[0]=2.
            if why=='single':
                z[5]=-1e9
            q,k=x.payment('v15_child',cash,z,common,weight,torch.zeros(4))
            self.assertTrue(k.deferred and torch.equal(q,z))
            self.assertEqual(ev.disposition(k,int(z.argmax()),False),why)

    # FR-32 用真實收支函式合成同一局多筆提案，保存逐幀分類而非只留下改選次數。
    def test_direction_log(self):
        from . import evaluate as ev,escape as x
        import json
        z=torch.tensor([-1.5,.8,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        cash=x.Meter()
        rows=[]
        name='v15_child'
        for i,(info,amount) in enumerate([(proof(),-.55),(proof(),0.),(path((1,5)),-.55),
                                          (proof(),0.),(proof(),-.55)]):
            facts=x.effective(name,info,1)
            q,fee=x.payment(name,cash,z,facts,torch.full((3,),amount),torch.zeros(4))
            votes={'parent':1,name:int(x.pick(z,q,True))}
            rows.append((i,votes,info,True,{name:q},{name:fee}))
        log=json.loads(json.dumps(ev.direction_log(rows,name),allow_nan=False))
        self.assertEqual([r['step'] for r in log],[0,1,2,3,4])
        self.assertEqual([r['reason'] for r in log],['balance','unchanged','time','unchanged','changed'])
        self.assertEqual([r['deferred'] for r in log],[True,False,True,False,False])
        self.assertEqual([r['switched'] for r in log],[False,False,False,False,True])
        self.assertEqual([r['pooled'] for r in log],[True,True,False,True,True])
        self.assertEqual([r['eligible'] for r in log],[False,False,False,False,True])
        self.assertEqual(log[-1]['rule'],'backtrack')
        self.assertGreater(log[-1]['spent'],log[-1]['timed'])
        self.assertAlmostEqual(log[-1]['window'],.245)
        self.assertEqual(log[-1]['action'],5)

    # FR-32 先前僅計數或實扣不同也須可追溯；兩者相同又無規則差異時禁止事後歸因。
    def test_trace(self):
        from . import evaluate as ev
        old=dict(rule='bounce',role='v13_child',action=5,window=.147,cap=.27,ticks=2,balance=.221,
                 pooled=False,deferred=False)
        now={**old,'role':'v15_child','action':1,'ticks':0,'window':.049,'deferred':True}
        self.assertEqual(ev.cause(now,old,False),'ticks')
        self.assertEqual(ev.cause(now,{**old,'role':'v14_child'},False),'ticks')
        self.assertEqual(ev.cause({**now,'balance':.001,'cap':.05},old,False),'credit')
        with self.assertRaises(ValueError):
            ev.cause({**old,'action':1},old,False)

    # FR-32 短停、換位置、控制接管與已確認退回的唯一替代出口都不能充當脫困依據。
    def test_reset(self):
        from . import escape as x
        for field in ('returned','jump','control','teacher'):
            h=x.History()
            for dx,a in ((12,1),(11,1),(10,5),(11,5)):
                obs=(35,5,dx,3,0,0,32,0,0,0)
                h.before(obs,False)
                h.advance(obs,a)
            if field=='returned':
                h.returned.add(((12,3),(13,3)))
            ctl=int(field=='control')
            obs=(1 if ctl else 35,1,12+int(field=='jump'),3,0,0,32,0,0,ctl)
            self.assertEqual(h.before(obs,False).short,int(field=='teacher'))

    # FR-32 從零餘額重建前綴，方向關閉時不收費；重領、偷換資格或計數均必須被拒。
    def test_audit(self):
        from . import escape as x,learn as l
        z=torch.tensor([-1.5,1.,-1e9,-1e9,-1e9,0.,-1e9,-1e9,-1e9])
        for name in x.TIMED:
            facts=x.effective(name,path((1,1,5,5)*2,visited=32),1)
            info=[x.effective(name,path(()),1)]*3+[facts]
            cash=x.Meter()
            q,charges=zip(*(x.payment(name,cash,z,r,torch.zeros(3),torch.zeros(4)) for r in info))
            x.check_sequence(name,[z]*4,q,info,charges)
            l.audit(torch.stack([z]*4),torch.stack(q),info,charges)
            bad=(*charges[:-1],replace(charges[-1],left=1.))
            with self.assertRaises(ValueError):
                l.audit(torch.stack([z]*4),torch.stack(q),info,bad)
            with self.assertRaises(ValueError):
                x.check_sequence(name,[z]*4,q,[*info[:-1],replace(facts,pooled=not facts.pooled)],charges)
            if name=='v13_child':
                with self.assertRaises(ValueError):
                    x.check_payment(name,z,q[-1],charges[-1],facts,1)
