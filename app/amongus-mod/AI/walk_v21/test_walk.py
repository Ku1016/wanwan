"""FR-32　所有單元案例只使用固定的合成輸入，不更新權重、抽正式題或領票。"""
import math
import random
import unittest
from dataclasses import replace
from unittest.mock import patch
from pathlib import Path

import torch
from walk_v4 import motion as m
from walk_v17 import escape as prior
from walk_v17.test_walk import cross
from walk_v8.test_walk import controlled, exceptions
from walk_v20 import scenes as earlier

torch.set_num_threads(1)
PREF = dict(pause=1.3, pace=1.5, cue="time", outward=1.6, returning=1.6,follow=1.6)


class Maps(unittest.TestCase):
    # FR-32 新尺寸互斥，含訓練、回歸及未見區的規格，絕不在測試中開封。
    def test_sizes(self):
        from . import scenes as s, escape as x
        slots=set(s.SIZES)
        self.assertEqual(slots,{(h,w) for w in range(76,81) for h in range(31,61)})
        self.assertEqual(len(s.SIZES),150)
        from importlib import import_module
        for module in [*(f'walk_v{i}.scenes' for i in range(4,21)),'walk_v13.fresh']:
            self.assertTrue(slots.isdisjoint(import_module(module).SIZES))
        self.assertEqual([len(c) for c in s.public().values()],[12,18,18,6])
        s.audit(s.public())
        for kind,(h,w) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            self.assertEqual((kind=='door',kind=='bend'),(h<=35,(w==76 and 36<=h<=48 or w==77 and 36<=h<=47)))
        for group in s.public().values():
            for c in group:
                e=m.play(c)
                self.assertTrue(e.rows[-1].success and len(e.rows)<112 and not e.errors)
                if c.family=='door':
                    self.assertEqual((len(e.rows),sum(r.control=='wait' for r in e.rows)),(108,60))
                    self.assertEqual(len(controlled(c,3)),111)
                obs=e.rows[0].obs
                self.assertTrue(torch.equal(x.features(obs),x.features((obs[0],0,*obs[2:]))))
        with self.assertRaises(ValueError):
            s.batch('held',[2]*4)
        with self.assertRaises(ValueError):
            s.audit({**s.public(),'demo':s.fixed('demo')[::-1]})
        obs=(35,1,70,2,0,0,0,0,0,0)
        self.assertTrue(torch.equal(x.features(obs),prior.features(obs)))
        with self.assertRaises(ValueError):
            x.features((35,1,81,*obs[3:]))


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v21')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with (patch.object(g,'trial_root',return_value=root),patch.object(g,'require_approval'),
                  patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl'))):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v21',cap=285,start=time.monotonic(),threads=1,cores=4,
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
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'argv',['walk_v21','verify-once']),patch.object(g,'claim') as claim:
            with self.assertRaises(PermissionError):
                g.main()
            claim.assert_not_called()


    # FR-32 單次授權、線索及門檻必須明示，舊版識別碼不通用。
    def test_three_decisions(self):
        import os
        from . import __main__ as g
        from walk_v20.__main__ import NAME as old_name
        self.assertNotEqual(g.NAME,old_name)
        keys=dict(WANWAN_FR32_APPROVED_RUN=g.NAME,WANWAN_FR32_GATE='standard',WANWAN_FR32_CUE='time')
        for key in keys:
            with patch.dict(os.environ,{k:v for k,v in keys.items() if k!=key},clear=True):
                with self.assertRaises(PermissionError):
                    g.require_approval()
        for key,value in [('WANWAN_FR32_APPROVED_RUN',old_name),('WANWAN_FR32_GATE','observe'),('WANWAN_FR32_CUE','history'),('WANWAN_FR32_GATE','strict')]:
            with patch.dict(os.environ,{**keys,key:value},clear=True):
                with self.assertRaises(PermissionError):
                    g.require_approval()
        with patch.dict(os.environ,keys,clear=True):
            self.assertEqual((g.selection(),g.cue()),('standard','time'))
            g.require_approval()


# 從本期自測圖取得首次開闊格及當時的歷史，回傳合成首選分數。
def example():
    from . import scenes as s,escape as x
    world=m.World(next(c for c in s.fixed('smoke') if c.family=='detour'))
    history=x.History()
    while not world.reason:
        obs=world.observe_local()
        ctx=x.state(history,world,obs)
        if ctx.opening:
            z=torch.tensor([(-2.7 if not i else 0. if ctx.fresh & 1<<i else -2.)
                            if obs[0]&1<<i else -1e9 for i in range(9)])
            z[obs[1]]=.15
            return ctx,z,world,history
        r,_=world.advance(obs[1])
        history.advance(obs,r.action)
    raise AssertionError('自測缺少開闊格')


# 取開闊格同一觀察，僅調整可用幀數，故意排除導航提示的影響。
def opening(margin):
    from . import escape as x
    _,z,w,hist=example()
    obs=w.observe_local()
    w.tick=m.CONTRACT['steps']-abs(obs[2])-abs(obs[3])-margin
    return x.state(hist,w,obs,'time'),z


# 單一新出口的走廊。只在小型合成觀察上測試分數，不使用模型檔。
def corridor(*,visited=33,event=False,teacher=1,dead=0,prev=1,mask=35,visible=0,blocked=0):
    from . import escape as x
    from types import SimpleNamespace
    h=x.History()
    w=SimpleNamespace(event=False,tick=0,pos=(0,0),endpoints={(0,0)})
    for i in range(5):
        w.event=i==4 and event
        obs=(35,1,20-i,0,1,0,33,0,0,0) if i<4 else (mask,teacher,16,0,prev,blocked,visited,dead,visible,0)
        ctx=x.state(h,w,obs,'time')
        h.advance(obs,1)
        w.tick+=1
    return ctx,torch.tensor([-2.5,.6,-1e9,-1e9,-1e9,-1.6,-1e9,-1e9,-1e9])


# 讓各個版本在相同初始額度決策，回傳含支出的本幀結果。
def decide(ctx,z,name='v21_child',style=PREF,credit=1.,alpha=1.):
    from . import escape as x
    cash=x.Meter()
    cash.credit=credit
    cash.ticks=7
    row=x.adjust(name,z,ctx,x.Adapter(m.Policy()),cash,style,alpha)
    if cash.credit!=row[-1].left:
        raise AssertionError('最終實扣未寫回')
    return row


class Choices(unittest.TestCase):
    # FR-32 餘裕只有13幀時只撤加分，14幀仍可自己停，無證據不強迫。
    def test_margin(self):
        from . import escape as x
        tight,z=opening(13)
        free,_=opening(14)
        self.assertEqual((tight.margin,free.margin),(13,14))
        self.assertTrue(tight.risk and not free.risk)
        a,b=decide(tight,z),decide(tight,z,x.BASE)
        self.assertEqual(a[2],'withdraw')
        self.assertTrue(torch.equal(a[0],b[0]))
        self.assertEqual((a[1],a[-1]),(b[1],b[-1]))
        self.assertEqual(decide(tight,z,x.P21)[1],0)
        self.assertEqual(decide(free,z)[1:3],(0,'rest'))
        self.assertNotEqual(decide(free,z,style=dict(PREF,pause=0.))[1],0)
        self.assertNotEqual(decide(free,z,credit=.2)[1],0)
        self.assertEqual(x.draw(a[0],0.),0)

    # FR-32 隔絕教師、控制重置及時間參數越界。
    def test_sources(self):
        from . import escape as x
        _,_,w,h=example()
        obs=w.observe_local()
        a=x.state(h,w,obs,'time')
        b=x.state(h,w,(obs[0],0,*obs[2:]),'time')
        self.assertEqual((a.opening,a.fresh,a.margin,a.risk),(b.opening,b.fresh,b.margin,b.risk))
        self.assertTrue(a.opening)
        control=(1,0,*obs[2:-1],1)
        x.state(h,w,control,'time')
        h.advance(control,0)
        c=x.state(h,w,obs,'time')
        self.assertTrue(c.info.reset)
        self.assertFalse(c.opening or c.clear)
        for bad in (-1,112,True):
            w.tick=bad
            with self.assertRaises(ValueError):
                x.state(h,w,obs,'time')


# 以實際東行、碰壁、西退重建前綴。只提供局部欄位，東側來路更靠近目標。
def retreat(*,event=False,stops=0,single=True):
    from . import escape as x
    from types import SimpleNamespace
    world=SimpleNamespace(event=False,tick=0,pos=(0,0),endpoints={(0,0)})
    h=x.History()
    # 起點距折返格九步，測試七次移動時不會回到單出口起點而改變遮罩。
    for i in range(9):
        obs=(3 if not i else 35,1,25-i,0,int(i>0),0,33 if i else 1,0,0,0)
        x.state(h,world,obs)
        h.advance(obs,1)
        world.tick+=1
    obs=(33 if single else 35,5,16,0,1,0,33,0,2 if event else 0,0)
    world.event=event
    ctx=x.state(h,world,obs)
    if ctx.follow or ctx.remaining:
        raise AssertionError('一般起步不能啟動脫困')
    h.advance(obs,5)
    world.event=False
    for i in range(stops+1):
        world.tick+=1
        obs=(35,1,17,0,0 if i else 5,i,35,2 if single else 0,0,0)
        ctx=x.state(h,world,obs)
        if i<stops:
            h.advance(obs,0)
    return h,world,obs,ctx


# 取得西行嚴格勝出、東行仍有機率的分數。
def west():
    return torch.tensor([-2.5,-1.6,-1e9,-1e9,-1e9,.6,-1e9,-1e9,-1e9])


class Follow(unittest.TestCase):
    # FR-32 障礙事件切段後，首次到達就短停的格子也要記住當時的出口。
    def test_mask_after_stop(self):
        from . import escape as x
        h,w,obs,c=retreat(event=True,stops=1)
        self.assertEqual(c.follow,5)
        changed=x.state(h,w,(43,*obs[1:]))
        self.assertEqual((changed.entry,changed.remaining,changed.follow),(0,0,0))

    # FR-32 已經實際走出兩格死巷，抵達岔路應排除已退回的支路，保留原本想走的新出口。
    def test_leave(self):
        from . import escape as x
        from types import SimpleNamespace
        w=SimpleNamespace(event=False,tick=0,pos=(0,0),endpoints={(0,0)})
        h=x.History()
        for i in range(9):
            obs=(43 if i==7 else 35,1,25-i,0,int(i>0),0,33,0,0,0)
            x.state(h,w,obs)
            h.advance(obs,1)
            w.tick+=1
        for i in (0,1):
            obs=(33 if not i else 35,5,16+i,0,5 if i else 1,0,35,2 if i else 0,0,0)
            x.state(h,w,obs)
            h.advance(obs,5)
            w.tick+=1
        ctx=x.state(h,w,(43,3,18,0,5,0,35,0,0,0))
        self.assertEqual((ctx.entry,ctx.remaining,ctx.follow),(1,6,3))
        self.assertIn(((18,0),(17,0)),h.returned & h.closed)
        z=torch.tensor([-2.,-1.,-1e9,.6,-1e9,-1.6,-1e9,-1e9,-1e9])
        self.assertEqual(decide(ctx,z,x.P22)[2],'leave')
        self.assertEqual(decide(ctx,z)[2],'follow_leave')

    # FR-32 真退回後可朝離目標較遠處延續，保留前期連續折返定義，單停不借新步數。
    def test_retreat(self):
        for event in (False,True):
            for n in (0,1,2):
                h,w,obs,c=retreat(event=event,stops=n)
                self.assertEqual((c.entry,c.remaining,c.follow),(1,6,5) if n<2 else (0,0,0))
                self.assertEqual(c.back,1 if not event and not n else 0)
                self.assertEqual(((17,0),(16,0)) in h.closed,n<2)
                if n<2:
                    self.assertEqual(decide(c,west())[2],'follow_guard')
        h,_,_,ctx=retreat(single=False)
        self.assertEqual((ctx.entry,ctx.remaining,ctx.follow),(1,6,5))
        self.assertFalse(h.closed)
        self.assertEqual(decide(ctx,west())[2],'follow_keep')

    # FR-32 普通移動只扣步。期限過後不再延續，教師為何與是否靠近目標都不能影響。
    def test_expiry(self):
        from . import escape as x
        h,w,obs,c=retreat(single=False)
        for i in range(1,8):
            h.advance(obs,5)
            w.tick+=1
            obs=(35,1,17+i,0,5,0,35,0,0,0)
            c=x.state(h,w,obs)
            self.assertEqual((c.remaining,c.follow),(max(0,6-i),5 if i<6 else 0))
        for teacher in (0,1,5):
            h,w,obs,c=retreat()
            self.assertEqual(x.state(h,w,(obs[0],teacher,*obs[2:])).follow,5)

    # FR-32 移動不連續、同格遮罩變化、控制與新障礙都清除，不能拿前段的方向重啟。
    def test_interrupt(self):
        from . import escape as x
        for k,v in ((0,43),(2,9),(4,1),(8,2),(-1,1),(5,2),(None,None)):
            h,w,obs,_=retreat()
            altered=list(obs)
            if k is None:
                w.event=True
            else:
                altered[k]=v
            c=x.state(h,w,tuple(altered))
            self.assertEqual((c.entry,c.remaining,c.follow),(0,0,0))
            self.assertFalse(h.closed)
        h,w,obs,_=retreat(single=False)
        h.advance(obs,5)
        c=x.state(h,w,(33,5,18,0,5,0,35,0,0,0))
        self.assertEqual(c.remaining,0)

    # FR-32 唯一新出口勝過舊路，多個新出口不任選，退回紀錄及已知死格都要排除。
    def test_direction(self):
        from . import escape as x
        for mask,visited,dead,closed,want in ((43,35,0,False,3),(43,3,0,False,0),
                (43,43,0,False,0),(43,43,8,False,5),(43,43,0,True,5),(3,3,0,False,0)):
            h,w,obs,c=retreat(single=False)
            h.advance(obs,5)
            # 僅此例改成初訪路口，兩種歷史都未登記該格的出口。
            h.masks.pop((18,0),None)
            h.trail.masks.pop((18,0),None)
            if closed:
                h.closed.add(((18,0),(18,-1)))
            ctx=x.state(h,w,(mask,1,18,0,5,0,visited,dead,0,0))
            self.assertEqual(ctx.follow,want)

    # FR-32 五種有效的更新都保持停步與移動首選，且只扣最終聯合分布。
    def test_project(self):
        from . import escape as x,learn
        ctx,z=corridor()
        ctx=replace(ctx,entry=5,remaining=1,follow=1)
        for c,v,style,expected in ((ctx,z,PREF,'steady'),(replace(ctx,clear=False),z,PREF,'pace'),
                (ctx,z,dict(PREF,pace=0.),'regular'),(retreat()[3],west(),PREF,'guard'),
                (retreat(single=False)[3],west(),PREF,'keep')):
            old=decide(c,v,x.P22,style)
            q,a,kind,_,fee=decide(c,v,style=style)
            self.assertEqual((old[2],kind,a),(expected,'follow_'+expected,c.follow))
            p,r=[u.double().softmax(0) for u in (old[0],q)]
            self.assertGreater(r[a],p[a])
            self.assertAlmostEqual(float(p[0]),float(r[0]),places=7)
            self.assertTrue(0<r[6-a]<p[6-a] and r[0]>0 and r[2]==0)
            self.assertAlmostEqual(fee.spent,x.cost(v,q),places=9)
            self.assertAlmostEqual(fee.spent+fee.left,1.049,places=9)
            self.assertTrue(0<fee.spent-old[-1].spent<=min(.015,(old[-1].left-.48)*.05) and fee.spent<=.049)
            learn.check_follow(v,c,q,a,kind,fee,old)
            for wrong in (q+torch.tensor([.01]+[0.]*8),old[0],v):
                with self.assertRaises(ValueError):
                    learn.check_follow(v,c,wrong,a,kind,fee,old)
            with self.assertRaises(ValueError):
                learn.check_follow(v,c,q,a,kind,replace(fee,left=.1),old)

    # FR-32 沒有餘額、延續、偏好與嚴格首選就逐項沿用第22期，不能讓原平手被改寫。
    def test_unchanged(self):
        from . import escape as x
        c,v=corridor()
        ctx=replace(c,entry=5,remaining=2,follow=1)
        for item,z,kw in ((c,v,{}),(ctx,v,dict(credit=.43)),(ctx,v,dict(style=dict(PREF,follow=0.))),
                (ctx,v,dict(alpha=0.)),(replace(ctx,follow=5),v,{}),
                (ctx,v.index_fill(0,torch.tensor([5]),.6),{})):
            ref=decide(item,z,x.P22,**{k:a for k,a in kw.items() if k!='alpha'})
            new=decide(item,z,**kw)
            self.assertTrue(torch.equal(ref[0],new[0]))
            self.assertEqual((ref[1:3],ref[-1]),(new[1:3],new[-1]))
        for bad in (dict(cue='history'),dict(follow=True),dict(returning=math.inf),dict(extra=1)):
            with self.assertRaises(ValueError):
                decide(ctx,v,style=dict(PREF,**bad))

class Learning(unittest.TestCase):
    # FR-32 本期只接受這批教師及開發集，拒絕回歸、探索冒充和實採被改。
    def test_sources(self):
        from . import learn,scenes as s
        net=m.Policy().eval()
        teacher=tuple(m.play(c) for c in s.fixed('demo'))
        learn.verify(teacher,demo=True)
        with torch.no_grad():
            self.assertTrue(torch.isfinite(learn.loss(net,teacher[:1],demo=True)))
            self.assertEqual(learn.distance(net,net,teacher[:1]),0)
        for cases in [s.fixed('regression'),earlier.fixed('dev')]:
            with self.assertRaises(ValueError):
                learn.verify(tuple(m.play(c) for c in cases))
        with self.assertRaises(ValueError):
            learn.collect(net,learn.EXPLORE_SEEDS[0])
        seed=learn.STOP_SEEDS[0]
        batch=learn.collect(net,seed)
        learn.recheck(net,batch,seed,False)
        with self.assertRaises(ValueError):
            learn.recheck(net,batch,seed,True)
        old=batch[0]
        fake=replace(old,rows=(replace(old.rows[0],logp=-999.),*old.rows[1:]))
        with self.assertRaises(ValueError):
            learn.recheck(net,(fake,*batch[1:]),seed,False)

    # FR-32 開發路線每一步從零結帳，完整執行四組插值，無優化器或正式題。
    def test_steps(self):
        from . import scenes as s,learn,escape as x
        with torch.random.fork_rng(devices=[]):
            torch.random.default_generator.manual_seed(987)
            parent=m.Policy()
            c=s.fixed('dev')[1]
            game=learn.interact(c,parent,None)
            data=learn.path(c,game,parent,'time')
            net=x.Adapter(parent)
            steps=learn.steps(data,net,PREF)
            self.assertEqual({k:len(v) for k,v in steps.items()},{x.P21:16,x.P22:32,x.PREVIOUS:8,x.CHILD:8})
            for v in steps.values():
                self.assertLessEqual(max(r['step']['kl'] for r in v),.05)
            scores,stats,choices=learn.projected(data,net,x.CHILD,PREF)
            self.assertLessEqual(stats['prefix_max'],.049001)
            self.assertEqual(stats['normal'],sum(r.active and r.obs[5]<2 for r in game.rows))
            choices[0]=(*choices[0][:-1],replace(choices[0][-1],left=10))
            with self.assertRaises(ValueError):
                learn.check(data,scores,choices)


    # FR-32 八批校正嚴格分開。探索局沒有方向票，原始批正例太少或不佔優就保持原分布。
    def test_support(self):
        from . import learn
        rows=[dict(explore=i>=4,source=dict(seed=seed,model='f'*64),
                   turns=None if i>=4 else dict(outward=[2,1],returning=[1,1],follow=[1,0]))
              for i,seed in enumerate((*learn.STOP_SEEDS,*learn.EXPLORE_SEEDS))]
        prefs,counts=learn.turn_fit(rows)
        self.assertEqual(counts,dict(outward=[8,4],returning=[4,4],follow=[4,0]))
        self.assertAlmostEqual(prefs['outward'],math.log(9/5))
        self.assertEqual(prefs['returning'],0.)
        self.assertEqual(prefs['follow'],1.6)
        with patch.dict(rows[0]['turns'],follow=[0,0]):
            self.assertEqual(learn.turn_fit(rows)[0]['follow'],0.)
        with patch.dict(rows[0]['turns'],returning=[0,0],outward=[100,0],follow=[10,0]):
            self.assertEqual(learn.turn_fit(rows)[0],dict(outward=1.6,returning=0.,follow=1.6))
        for bad in (rows[:-1],rows[::-1],rows[:4]*2):
            with self.assertRaises(ValueError):
                learn.turn_fit(bad)
        for row,change in ((rows[0],dict(explore=0)),(rows[6],dict(turns=rows[0]['turns'])),
                           (rows[1]['turns'],dict(outward=[True,0])),(rows[2]['source'],dict(model='a'*64))):
            with patch.dict(row,change),self.assertRaises(ValueError):
                learn.turn_fit(rows)

# 用新建的未訓練網路重演合成資料，五個版本共享同一份聚焦參數。
def models():
    from . import escape as x
    net=m.Policy().eval()
    shared=x.Adapter(net)
    return dict(fixed=None,parent=net,v17_control=x.Adapter(net),v17_child=shared,v18_child=shared,v19_child=shared,v20_child=shared,v21_child=shared)


class Replay(unittest.TestCase):
    # FR-32 共用計算只限同圖、同一路徑和同一份權重，實走計時及重演必須可各自還原。
    def test_same_path(self):
        from . import scenes as s,evaluate as ev,escape as x
        nets=models()
        c=s.fixed('smoke')[1]
        with torch.inference_mode():
            saved,_=ev.forecast(c,nets,PREF,1,False)
            live,games=ev.forecast(c,nets,PREF,1,False,{k:[] for k in ev.NAMES})
            self.assertEqual(saved,live)
            paths={}
            for k in x.METERED:
                e,notes=games[k]
                args=(c,e,notes,nets,PREF,k,None)
                self.assertEqual(ev.audit_path(*args),ev.audit_path(*args,paths))
                wrong=replace(e,rows=(replace(e.rows[0],logp=-999.),*e.rows[1:]))
                with self.assertRaises(ValueError):
                    ev.audit_path(c,wrong,notes,nets,PREF,k,None,paths)
            self.assertTrue(paths)

    # FR-32 讓本期程式實際封存和回讀，結案不得因角色型別誤判為換版。
    def test_freeze_roundtrip(self):
        import json
        from unittest.mock import Mock
        from . import experiment as ex,evaluate as ev
        nets=models()
        store=Mock()
        store.read.side_effect=lambda *_: json.loads(json.dumps(store.write.call_args.args[2]))
        frozen=ex.lock(store,None,'freeze',dict(versions=ev.versions(nets,PREF)))
        self.assertEqual(ev.versions(nets,PREF),frozen['versions'])
        self.assertEqual(frozen['versions']['roles'],list(ev.NAMES))

    # FR-32 在首次開闊格停一幀後接續走完，無提案不能歸功於新增短停機制。
    def test_parent_pause(self):
        from . import scenes as s,evaluate as ev,escape as x
        c=next(c for c in s.fixed('smoke') if c.family=='detour')
        route=m.play(c)
        i=next(i for i,ctx in enumerate(x.contexts(c,route,'time')) if ctx.opening)
        actions=[r.action for r in route.rows]
        actions.insert(i,0)
        e=m.play(c,actions=actions)
        notes=[(None,None,ctx.opening,ctx.fresh,0,ctx.margin,ctx.risk,ctx.clear,ctx.back,ctx.hint,ctx.band) for ctx in x.contexts(c,e,'time')]
        self.assertTrue(notes[i][2] and e.rows[-1].success)
        row,events=ev.grade(c,e,notes)
        self.assertEqual((events[0]['kind'],row['style_runs'],row['openings']),('style',1,1))
        self.assertEqual((row['rest_games'],row['recovered'],row['recovered_games']),(0,0,0))
        self.assertIsNone(notes[i][0])
        notes[i]=(('rest',0),*notes[i][1:])
        row,_=ev.grade(c,e,notes)
        self.assertEqual((row['rest_games'],row['recovered'],row['recovered_games']),(1,1,1))

    # FR-32 正式首選同場核對五版，不能更換線索、方向層或證據型別。
    def test_versions(self):
        from . import scenes as s,evaluate as ev,escape as x
        nets=models()
        cases=s.fixed('smoke')
        sealed=ev.predict(cases,nets,PREF)
        result=ev.replay(cases,nets,PREF,sealed)
        from .experiment import drift_ok
        self.assertTrue(drift_ok(result))
        self.assertEqual((result['n'],result['violations']),(6,0))
        self.assertEqual(set(result['efficiency']),{x.BASE,x.P21,x.P22,x.PREVIOUS})
        self.assertIn('withdraw',result['models'][x.CHILD])
        self.assertIn('timeout_after_rest',result['models'][x.CHILD])
        self.assertEqual(set(result['families']),set(s.FAMILIES))
        with self.assertRaises(ValueError):
            ev.versions(dict(nets,v19_child=x.Adapter(nets['parent'])),PREF)
        with self.assertRaises(ValueError):
            ev.replay(cases,nets,dict(PREF,cue='history'),sealed)
        v=sealed['games'][0][x.CHILD]
        v['actions'][0]=bool(v['actions'][0])
        with self.assertRaises(ValueError):
            ev.replay(cases,nets,PREF,sealed)

    # FR-32 同幀同亂數，無證據版三條路徑相同，抽樣拒絕開發集與竄改帳目。
    def test_sampling(self):
        from . import scenes as s,evaluate as ev,escape as x
        nets=models()
        cases=s.fixed('smoke')
        neutral=dict(PREF,outward=0.,returning=0.,follow=0.)
        state=torch.random.get_rng_state()
        proof=ev.predict(cases,nets,neutral,sample=True)
        self.assertTrue(torch.equal(state,torch.random.get_rng_state()))
        for game in proof['games']:
            self.assertEqual(game[x.PREVIOUS],game[x.CHILD])
            self.assertEqual(game[x.P22],game[x.CHILD])
            self.assertNotIn(x.BASE,game)
        result=ev.replay(cases,nets,neutral,proof,sample=True)
        from .experiment import drift_ok
        self.assertTrue(drift_ok(result,sample=True))
        self.assertIsNone(result['efficiency'])
        with self.assertRaises(ValueError):
            ev.predict(s.fixed('dev'),nets,PREF,sample=True)
        with self.assertRaises(ValueError):
            ev.replay(cases,nets,neutral,proof)
        proof['games'][0][x.CHILD]['ledger']='tampered'
        with self.assertRaises(ValueError):
            ev.replay(cases,nets,neutral,proof,sample=True)

    # FR-32 即使動作未變，決策前時間或實際機率遭替換仍必須拒絕。
    def test_evidence(self):
        from . import scenes as s,evaluate as ev,escape as x
        nets=models()
        c=s.fixed('smoke')[1]
        e,notes=x.rollout(c,nets[x.CHILD],x.CHILD,PREF)
        fake=notes.copy()
        fake[0]=(*notes[0][:5],-999,*notes[0][6:])
        with self.assertRaises(ValueError):
            ev.audit_path(c,e,fake,nets,PREF,x.CHILD,None)
        for i in (-1,-2,-3):
            row=list(notes[0])
            row[i]=-1
            fake[0]=tuple(row)
            with self.assertRaises(ValueError):
                ev.audit_path(c,e,fake,nets,PREF,x.CHILD,None)
        wrong=replace(e,rows=(replace(e.rows[0],logp=-999.),*e.rows[1:]))
        with self.assertRaises(ValueError):
            ev.audit_path(c,wrong,notes,nets,PREF,x.CHILD,None)

    # FR-32 以第23期合法的合成小圖驗證四版首選與兩版抽樣完全一致。
    def test_baselines(self):
        from . import scenes as s,evaluate as ev,escape as x
        nets=models()
        c=earlier.fixed('smoke')[2]
        for k,draws in ((x.BASE,None),(x.P21,None),(x.P22,None),(x.P22,ev.uniforms(2)),(x.PREVIOUS,None),(x.PREVIOUS,ev.uniforms(2))):
            old,notes=x.prev.rollout(c,nets[k],k,x.validate(PREF),draws)
            e,new=x.rollout(c,nets[k],k,PREF,draws)
            self.assertEqual(old,e)
            self.assertEqual([u[:11] for u in new],notes)


class Decision(unittest.TestCase):

    # FR-32 對第23期三項嚴格下降，對第22期三項容許相等，七項每版均查型別和缺欄。
    def test_gate(self):
        from . import experiment as ex
        base=dict(timeout=9,stuck=5,navigation=2,revisits=70,escape_revisits=8,moving_revisits=4,direct=7)
        row=dict(safety=True,formal=True,drift=True,focus=True,latency=True,sampled=True,recovered=1,**base)
        row.update({'p22_'+k:v for k,v in base.items()})
        row.update({'p23_'+k:v+int(k in ('timeout','revisits','escape_revisits')) for k,v in base.items()})
        self.assertTrue(ex.gate('standard',row))
        for field in row:
            self.assertFalse(ex.gate('standard',{k:v for k,v in row.items() if k!=field}))
            for bad in (math.nan,False,None,0.,-1):
                self.assertFalse(ex.gate('standard',dict(row,**{field:bad})))
        for key,value in base.items():
            for prefix in ('p22_','p23_'):
                with self.subTest(key=key,prefix=prefix):
                    bad=row[prefix+key]+(1 if key=='direct' else -1)
                    self.assertFalse(ex.gate('standard',dict(row,**{prefix+key:bad})))
        self.assertFalse(ex.gate('strict',row))
        self.assertFalse(ex.gate('standard',dict(row,recovered=0)))

    # FR-32 第20至23期的逐族自主抵達、效率、錯誤與逾時任何一項退步都能否決。
    def test_each_reference(self):
        from . import experiment as ex,evaluate as ev,escape as x
        fields=('navigation','fallback','timeout','through_long','loop','loop_games','multi','multi_games',
                'trio','trio_games','reentry','reentry_games','stuck_runs','long_frames','dead_end','stall')
        base=dict.fromkeys(fields,1)
        base.update(arrived=14,direct=14,fallback=.02)
        group=dict(n=16,models={k:base.copy() for k in (*ev.REFS,x.CHILD)},
                   efficiency={k:dict(common=14,prior_extra=3,child_extra=3) for k in ev.REFS})
        self.assertTrue(ex.preserved(group))
        for ref in ev.REFS:
            for field in base:
                with self.subTest(ref=ref,field=field):
                    with patch.dict(group['models'][ref],{field:15 if field in ('direct','arrived') else 0}):
                        self.assertFalse(ex.preserved(group))
            for delta in (dict(common=0),dict(child_extra=4)):
                with patch.dict(group['efficiency'][ref],delta):
                    self.assertFalse(ex.preserved(group))
        with patch.dict(group['models'][x.CHILD],timeout=False):
            self.assertFalse(ex.preserved(group))

    # FR-32 跨四個基準各自比較前後兩個路口與重訪。
    def test_forks(self):
        from . import experiment as ex,evaluate as ev,escape as x
        rows=[{k:[dict(outcome='side'),dict(outcome='side')] for k in (*ev.REFS,x.CHILD)} for _ in range(16)]
        detour={k:dict(revisits=1) for k in (*ev.REFS,x.CHILD)}
        data=dict(junctions=rows,families=dict(detour=dict(models=detour)))
        self.assertTrue(ex.forks(data,16))
        for ref in ev.REFS:
            with patch.dict(detour[ref],revisits=0):
                self.assertFalse(ex.forks(data,16))
        for j in range(2):
            with patch.dict(rows[0][x.CHILD][j],outcome='wrong'):
                self.assertFalse(ex.forks(data,16))

    # FR-32 入口在建立權重前就要把整棵驗證工作樹放進外層限時監督。
    def test_supervisor(self):
        import sys
        from . import __main__ as g
        with (patch.object(g,'limits'),patch.object(g,'require_approval'),patch.object(g,'claim') as claim,
              patch.object(g.time,'monotonic',return_value=2.),patch.object(g,'child',return_value=9) as child,
              patch.object(sys,'argv',['walk_v21','verify-once'])):
            self.assertEqual(g.main(),9)
            self.assertEqual(child.call_args.args[1],299.)
            self.assertIn('supervise()',child.call_args.args[0][1])
            claim.assert_not_called()
        with patch.object(g,'in_job',return_value=False),patch.object(g,'claim') as claim:
            with self.assertRaises(RuntimeError):
                g.supervise()
            claim.assert_not_called()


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
    from walk_v17.measures import account,cycles
    from walk_v15.test_walk import corridor as reference_corridor,reserve
    from walk_v12.test_walk import scripted,toy
    check=account(scripted(),[dict(start=3,frames=1,kind='unknown')])

    from . import escape as x
    windows=[]
    for margin in (13,14):
        ctx,z=opening(margin)
        _,a,kind,_,_=decide(ctx,z)
        _,_,w,_=example()
        obs=w.observe_local()
        windows.append(dict(remaining=margin+abs(obs[2])+abs(obs[3]),dx=obs[2],dy=obs[3],
                            margin=ctx.margin,kind=kind,action=a,original=decide(ctx,z,x.BASE)[1]))
    ctx,z=corridor()
    base=decide(ctx,z,x.P21)
    scores,a,kind,_,fee=decide(ctx,z,x.P22)
    if kind!='steady':
        raise ValueError('自測沒有觸發走廊延續')
    steady=dict(base=z.tolist(),prior=base[0].tolist(),scores=scores.tolist(),
                spent=fee.spent,oldSpent=base[-1].spent,balance=1.,left=fee.left,action=a)
    turns=[]
    item=replace(ctx,entry=5,remaining=3,follow=1)
    for item,z in ((item,z),(replace(item,clear=False),z),(retreat()[3],west()),(retreat(single=False)[3],west())):
        old=decide(item,z,x.P22)
        q,a,kind,_,bill=decide(item,z)
        turns.append(dict(base=z.tolist(),prior=old[0].tolist(),scores=q.tolist(),action=a,
                          balance=1.,left=bill.left,oldSpent=old[-1].spent,spent=bill.spent,kind=kind))
    return dict(windows=windows,steady=steady,turns=turns,
                corridors=[reference_corridor(k) for k in ('v13_child','v14_child')],
                reserve=reserve(),roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()),movement=check,
                periods=[cycles(toy(n)) for n in (1,2,24)])


class Reports(unittest.TestCase):
    # FR-32 即使數值相等，浮點數或布林值也不能充當量測次數。
    def test_latency_counts(self):
        from . import experiment as ex,escape as x,evaluate as ev,scenes as s
        total={k:dict(n=600,p99=.2) for k in x.METERED}
        groups={f:{k:dict(n=100,p99=.2) for k in x.METERED} for f in s.FAMILIES}
        timing=dict(total=total,families=groups)
        reg=dict(timing=timing,active={k:dict(n=1,p99=.2) for k in x.METERED})
        sample=dict(active={k:dict(n=1,p99=.3) for k in ev.PROBES})
        self.assertEqual(ex.latency(timing,reg,reg,sample),.3)
        for row,n in ((total[x.BASE],600.),(reg['active'][x.CHILD],True),(sample['active'][x.CHILD],math.nan)):
            with self.subTest(n=n),patch.dict(row,n=n),self.assertRaises(ValueError):
                ex.latency(timing,reg,reg,sample)

    # 以固定導航自測產生完整的合法逐局欄位，不用正式資料或權重。
    def evidence(self,control=None):
        from . import evaluate as ev,escape as x,scenes as s
        c=s.fixed('smoke')[0]
        if control=='unsupported':
            c=s.build('smoke','door',(33,78),random.Random(12),unsupported=True)
        elif control=='manual':
            c=s.build('smoke','dead',(47,77),random.Random(12),manual=True)
        e,notes=x.rollout(c,None,'fixed',PREF)
        r,_=ev.grade(c,e,notes)
        return {name:r.copy() for name in ev.NAMES}

    # FR-32 逐局計數須在加總前拒絕布林值、浮點數、負數及遺漏欄位，固定導航也要有內容。
    def test_row_counts(self):
        from . import evaluate as ev,experiment as ex,escape as x
        full=self.evidence()
        for sample in (False,True):
            row={k:full[k].copy() for k in (ev.PROBES if sample else ev.NAMES)}
            r=row[x.CHILD]
            d=dict(n=r['eligible'],normal=r['normal'],kl=0.,mean=0.,stay_mean=0.,prefix_max=0.)
            ledger={k:{a:d for a in (x.METERED if k=='parent' else (k,))} for k in row if k!='fixed'}
            data=dict(n=1,rows=[row],drift=[ledger])
            self.assertTrue(ex.drift_ok(data,sample=sample))
            for owner in row:
                with patch.dict(row,{owner:{}}):
                    self.assertFalse(ex.drift_ok(data,sample=sample))
                for key in row[owner]:
                    with patch.dict(row[owner]),self.subTest(sample=sample,role=owner,field=key):
                        del row[owner][key]
                        self.assertFalse(ex.drift_ok(data,sample=sample))
                        for bad in (False,True,0.,-1,math.nan,None):
                            row[owner][key]=bad
                            self.assertFalse(ex.drift_ok(data,sample=sample))
                            with self.assertRaises(ValueError):
                                ev.group([full if not sample else {k:full[k] for k in ev.PROBES},row],sample)

    # FR-32 未支援才會從第一幀全程沒有策略。人工接管之前的帳仍須存在。
    def test_control_proof(self):
        from . import evaluate as ev,experiment as ex,escape as x
        row=self.evidence('unsupported')
        ledger={k:{} for k in ev.NAMES if k!='fixed'}
        data=dict(n=1,rows=[row],drift=[ledger])
        self.assertTrue(ex.drift_ok(data))
        for bad in (dict(reason=''),dict(reason='arrived'),dict(reason='timeout'),dict(reason='manual'),
                    dict(steps=0),dict(steps=3),dict(revisits=1),dict(navigation=1)):
            with patch.dict(row[x.CHILD],bad):
                self.assertFalse(ex.drift_ok(data))
        manual=self.evidence('manual')
        self.assertTrue(ev.valid_row(manual,False))
        for extra in (dict(wait=1),dict(eligible=3,navigation=1,moves=3)):
            with self.subTest(extra=extra),patch.dict(manual[x.CHILD],extra):
                self.assertFalse(ev.valid_row(manual,False))
        self.assertFalse(ex.drift_ok(dict(data,rows=[manual])))
        with patch.dict(row,{'fixed':manual['fixed']}):
            self.assertFalse(ex.drift_ok(data))
        with self.assertRaises(ValueError):
            ev.group([{k:row[k] for k in ev.PROBES}],True)

    # FR-32 每局的角色、有效幀與實際帳目要互相吻合。空局不得充當控制幀。
    def test_drift_roles(self):
        from . import experiment as ex,escape as x,evaluate as ev
        row=self.evidence()
        d=dict(n=row[x.CHILD]['eligible'],normal=row[x.CHILD]['normal'],kl=0.,mean=0.,stay_mean=0.,prefix_max=0.)
        ledgers={name:{k:d for k in (x.METERED if name=='parent' else [name])}
                 for name in ev.NAMES if name!='fixed'}
        data=dict(n=1,rows=[row],drift=[ledgers])
        self.assertFalse(ex.drift_ok(dict(n=1,rows=[{}],drift=[{}])))
        self.assertFalse(ex.drift_ok(dict(n=0,rows=[],drift=[])))
        self.assertTrue(ex.drift_ok(data))
        sampled=dict(n=1,rows=[{k:row[k] for k in ev.PROBES}],drift=[{k:ledgers[k] for k in ev.PROBES}])
        self.assertTrue(ex.drift_ok(sampled,sample=True))
        self.assertFalse(ex.drift_ok(sampled))
        self.assertFalse(ex.drift_ok(data,sample=True))
        for key,value in d.items():
            with self.subTest(key=key),patch.dict(d,{key:bool(value)}):
                self.assertFalse(ex.drift_ok(data))
        for name in ev.NAMES:
            with patch.dict(row),patch.dict(ledgers):
                del row[name]
                ledgers.pop(name,None)
                self.assertFalse(ex.drift_ok(data))
        with patch.dict(row[x.CHILD],eligible=0,normal=0),patch.dict(ledgers,{x.CHILD:{}}):
            self.assertFalse(ex.drift_ok(data))
        with patch.dict(row,self.evidence('unsupported')),patch.dict(ledgers,{k:{} for k in ledgers}):
            self.assertTrue(ex.drift_ok(data))
            for key in ('eligible','navigation','normal'):
                with patch.dict(row[x.CHILD],{key:False}):
                    self.assertFalse(ex.drift_ok(data))
            with patch.dict(row[x.CHILD],normal=1):
                self.assertFalse(ex.drift_ok(data))

    # FR-32 在同一份虛構報表上分開驗證各抽樣否決、正式否決及安全上限。
    def test_report(self):
        from . import experiment as ex,escape as x,evaluate as ev,scenes as s

        # 建立六族的合成計數，僅隔離原本需要長軌跡的計時和漂移核對。
        def group(n,roles):
            fields=('navigation','timeout','through_long','long_frames','dead_end','stall','loop','loop_games',
                    'multi','multi_games','trio','trio_games','reentry','reentry_games','stuck_runs','violations',
                    'wait_moved','revisits')
            base=dict(dict.fromkeys(fields,0),direct=n,arrived=n,fallback=0.,recovered=1)
            return dict(n=n,models={k:base.copy() for k in roles},
                        efficiency={k:dict(common=n,prior_extra=0,child_extra=0) for k in ev.REFS})

        # 合成各批次的聚合資料，三版對照及兩個岔路都要有完整分母。
        def batch(n,roles):
            families=set(s.FAMILIES) if n==18 else (set(s.FAMILIES)-{'bend'})|{'transfer'}
            junctions=[{k:[dict(outcome='side') for _ in range(2 if n==96 else 1)] for k in roles}
                       for _ in range(n//6)]
            return dict(group(n,roles),families={k:group(n//6,roles) for k in families},
                        rows=[{}]*n,violations=0,junctions=junctions,
                        paired=dict(parent=dict(delta=.2),v17_control=dict(ci95=[.1,.3])))

        reg,held,sample=batch(18,ev.NAMES),batch(96,ev.NAMES),batch(18,ev.PROBES)
        sample['models'][x.P22].update(timeout=8,arrived=10,direct=10,revisits=7)
        sample['families']['escape']['models'][x.PREVIOUS].update(revisits=2)
        sample['models'][x.PREVIOUS].update(timeout=9,arrived=9,direct=9,revisits=8)
        sample['models'][x.CHILD].update(timeout=8,arrived=10,direct=10,navigation=0,revisits=7,fallback=.01)
        update=dict(history={},changes=dict(selected=1,l1=1,l2=1),room=True,style=PREF,
                    hits={x.BASE:2,'v17_control':1})
        step=dict(step=dict(kl=0.),total=dict(mean=0.,prefix_max=0.,kl=0.,stay_mean=0.))
        prefs=dict(steps={x.P21:[step]*16,x.P22:[step]*32,x.PREVIOUS:[step]*8,x.CHILD:[step]*8})

        # 按指定選項生成報告，不載入模型或對局。
        def report(mode):
            with (patch.object(ex,'latency',return_value=1.),patch.object(ex,'history_limits',return_value=(0.,0.)),
                  patch.object(ex,'drift_ok',return_value=True)):
                return ex.report(reg,held,sample,{},update,prefs,mode)

        self.assertTrue(report('standard')['numeric_gate'])
        self.assertFalse(report('strict')['numeric_gate'])
        self.assertFalse(report('standard')['adoption'])
        for patch_row,change in ((sample['models'][x.CHILD],dict(revisits=8)),
                                 (sample['families']['escape']['models'][x.PREVIOUS],dict(revisits=0)),
                                 (sample['families']['escape']['models'][x.CHILD],dict(revisits=1)),
                                 (sample['models'][x.CHILD],dict(direct=8)),
                                 (sample['families']['moving']['models'][x.CHILD],dict(revisits=1))):
            with patch.dict(patch_row,change):
                self.assertFalse(report('standard')['numeric_gate'])
        with patch.dict(sample['families']['door']['models'][x.CHILD],fallback=.06):
            self.assertFalse(report('standard')['numeric_gate'])
        for data in (reg,held):
            with patch.dict(data['families']['escape']['models'][x.CHILD],direct=1):
                self.assertFalse(report('standard')['numeric_gate'])
        with patch.dict(held['models'][x.CHILD],recovered=0):
            self.assertFalse(report('standard')['numeric_gate'])
        for source,field,bad in (
                (step['step'],'kl',False),(step['step'],'kl',math.nan),
                (step['total'],'kl',False),(step['total'],'mean',False),
                (step['total'],'prefix_max',False),(step['total'],'stay_mean',False),
                (step['total'],'stay_mean',.021),(update['changes'],'selected',True),
                (update['changes'],'l1',math.inf),(update['changes'],'l2',True),
                (update['hits'],'v17_control',False),(update,'room',1),
                (held['paired']['parent'],'delta',True),(held['paired']['parent'],'delta',math.inf),
                (held['paired']['v17_control'],'ci95',[True,.3]),
                (held['paired']['v17_control'],'ci95',[.1,math.inf]),
                (held['paired']['v17_control'],'ci95',[]),
                (held,'violations',False),(reg,'n',18.0),
                (reg['families']['detour']['models'][x.CHILD],'revisits',False),
                (reg['junctions'][0][x.CHILD][0],'outcome',True)):
            with self.subTest(field=field,bad=bad),patch.dict(source,{field:bad}):
                self.assertFalse(report('standard')['numeric_gate'])
        with patch.dict(prefs['steps'],{x.CHILD:[step]*7}):
            with self.assertRaises(ValueError):
                report('standard')
