"""FR-32　第八期無更新測試。沒有正式種子、遊戲或既有權重。"""
import copy
from dataclasses import replace
import json
import os
from pathlib import Path
import random
import tempfile
import time
import unittest
from unittest.mock import patch

import torch
from walk_v4 import motion as m, scenes as previous
from . import scenes as s

torch.set_num_threads(1)


class Maps(unittest.TestCase):
    # FR-32 所有尺寸與前三期互斥，公開各批不得替換順序、來源或幾何。
    def test_split(self):
        batches=s.public()
        self.assertEqual([len(batches[k]) for k in ('demo','dev','regression','smoke')],[12,18,18,6])
        self.assertEqual(len(s.SIZES),150)
        self.assertEqual(len(set(s.SIZES)),150)
        self.assertFalse(set(s.SIZES)&set(previous.SIZES))
        for a,b in s.SIZES:
            self.assertTrue(0<=a<=b<=32 and b>=12)
            self.assertFalse(3<=a<=11 and b<=29)
        s.audit(batches)
        dev=batches['dev']
        for wrong in [dev[::-1],(replace(dev[0],seed=1),*dev[1:]),batches['regression']]:
            with self.assertRaises(ValueError):
                s.audit({**batches,'dev':wrong})
        with self.assertRaises(ValueError):
            s.batch('held',[1]*4)
        with self.assertRaises(ValueError):
            s.batch('dev',[9])

    # FR-32 合成窄圖和極端尺寸的可達性必須由結構保證，測試不抽正式題。
    def test_routes(self):
        for i,size in enumerate(s.SIZES):
            family=s.FAMILIES[i%6]
            if family=='bend' and i>=54:
                family='transfer'
            for seed in (0,4):
                c=s.build('fixture',family,size,random.Random(seed))
                self.assertEqual(s.span(c),size)
                self.assertLessEqual(max(abs(a-b) for p in c.cells for a,b in zip(p,c.goal)),32)
                self.assertEqual(set(m._routes(c,None))|{c.goal},c.cells)
                if c.schedule:
                    (on,cell),(off,end)=c.schedule
                    self.assertTrue(0<=on<max(abs(x-y) for x,y in zip(c.start,cell)))
                    self.assertIsNone(end)
                    self.assertLess(on,off)
                    self.assertEqual(set(m._routes(c,cell))|{c.goal},c.cells-{cell})
                e=m.play(c)
                self.assertTrue(e.rows[-1].success)
                self.assertLess(len(e.rows),112)
                if family=='door':
                    self.assertEqual(e.tags.count('wait'),60)
                if family=='dead':
                    self.assertTrue(any(sum(1 for _ in m.World(c).edges(p))>2 for p in c.cells))
                if family in ('escape','transfer'):
                    self.assertTrue(e.escaped)
                    self.assertGreater(e.retreats,0)
        for h in (0,1,2):
            for family in ('door','dead'):
                c=s.build('fixture',family,(h,12),random.Random(6))
                self.assertTrue(m.play(c).rows[-1].success)
                self.assertEqual(set(m._routes(c,None))|{c.goal},c.cells)

    # FR-32 測試純人工走道橫跨代步，整局獎勵不得重置。
    def test_credit(self):
        c=previous.Scene('fixture','line',0,frozenset((x,0) for x in range(5)),(0,0),(4,0))
        e=m.play(c,actions=[1,1,1,5,5,0,0,0,1,1,1])
        self.assertEqual(e.rows[8].control,'navigation')
        self.assertEqual(e.rows[9].reward,0)
        self.assertEqual(e.rows[-1].reward,1.15)


class Escape(unittest.TestCase):
    # FR-32 第四步完成後才看見兩圈，前面各步不得因事後標記而啟用殘差。
    def test_prefix(self):
        from . import escape as x
        h=x.History()
        for j,a in enumerate([1,5,1,5]):
            obs=(35,1,3-j%2,0,0 if not j else 6-a,0,1,0,0,0)
            self.assertIsNone(h.before(obs,False))
            h.advance(obs,a)
        obs=(35,5,3,0,5,0,1,0,0,0)
        phi=h.before(obs,False)
        self.assertIsNotNone(phi)
        self.assertTrue(torch.equal(phi[0],torch.zeros(x.WIDTH)))
        self.assertGreater(float(phi[1].sum()),float(phi[5].sum()))
        self.assertTrue(torch.equal(phi,h.before((35,1,*obs[2:]),False)))
        self.assertIsNone(h.before(obs,True))
        self.assertFalse(h.edges)
        self.assertFalse(h.visits)
        for j,a in enumerate([1,5,1,5]):
            h.advance((35,1,3-j%2,0,0,0,1,0,0,0),a)
        self.assertIsNotNone(h.before(obs,False))
        self.assertIsNone(h.before((*obs[:-1],3),False))
        self.assertIsNone(h.before(obs,False))

    # FR-32 只停、一次回看和有事件的折返不可算兩次閉環，控制切換清空歷史。
    def test_protect(self):
        from . import escape as x
        for seq in ([0],[0,0],[1,5,1],[1,5,1,0,5],[1,5,1,5,1,5]):
            h=x.History()
            p=3
            for i,a in enumerate(seq):
                obs=(35,1,p,0,0,0,1,0,0,0)
                self.assertIsNone(h.before(obs,i==2 and len(seq)==6))
                h.advance(obs,a)
                p-=m.DIR[a][0]
            self.assertFalse(h.armed)

    # FR-32 初始層有梯度又不改亂數、原權重或合法機率。人為測試向量不經優化器。
    def test_gradient(self):
        from . import escape as x
        from policy_v1.model import signature
        parent=m.Policy().eval()
        rng=torch.get_rng_state()
        version=signature(parent)
        net=x.Adapter(parent)
        self.assertTrue(torch.equal(rng,torch.get_rng_state()))
        self.assertTrue(all(p.requires_grad for p in parent.parameters()))
        z=torch.tensor([0.,1.,-1e9,-1e9,-1e9,.5,-1e9,-1e9,-1e9])
        phi=torch.zeros(9,x.WIDTH)
        phi[1]=1.
        y=x.correct(z,phi,net.weight)
        self.assertTrue(torch.equal(y,z))
        self.assertGreater(torch.autograd.grad(y[1]-y[5],net.weight)[0].norm().item(),0.)
        vector=torch.full((x.WIDTH,),-1.6/x.WIDTH)
        z2=x.correct(z,phi,vector)
        self.assertEqual(int(z2.argmax()),5)
        self.assertTrue(torch.equal(z2[z<-100],z[z<-100]))
        self.assertAlmostEqual(z.softmax(-1)[0].item(),z2.softmax(-1)[0].item(),places=6)
        self.assertTrue(torch.equal(z,x.correct(z,None,vector)))
        self.assertEqual(signature(parent),version)

    # FR-32 零殘差的實採與父代相同，重演逐步驗證原始動作與前綴證據。
    def test_replay(self):
        from . import escape as x
        parent=m.Policy().eval()
        for c in s.fixed('smoke'):
            e=m.play(c,parent)
            candidate=x.rollout(c,x.Adapter(parent))
            self.assertEqual(candidate,e)
            evidence=x.prefixes(c,e)
            self.assertEqual(len(evidence),len(e.rows))
            self.assertTrue(all(phi is None for r,phi in zip(e.rows,evidence) if not r.active))
            with self.assertRaises(ValueError):
                x.prefixes(c,replace(e,rows=e.rows[:-1]))


class Learning(unittest.TestCase):
    # FR-32 只能使用完整同批開發軌跡，拒絕事後改獎勵、改診斷及換題。
    def test_sources(self):
        from . import learn as l
        dev=tuple(m.play(c) for c in s.fixed('dev'))
        l.verify(dev)
        bad=replace(dev[0].rows[0],reward=10.)
        for altered in (dev[::-1],dev[:-1],(replace(dev[0],rows=(bad,*dev[0].rows[1:])),*dev[1:]),
                        (replace(dev[0],tags=()),*dev[1:]),tuple(m.play(c) for c in s.fixed('regression'))):
            with self.assertRaises(ValueError):
                l.verify(altered)
        with self.assertRaises(ValueError):
            l.verify(dev,demo=True)

    # FR-32 固定人造分數驗證聚焦、梯度與漂移上限，不執行優化器更新。
    def test_sampling(self):
        from . import learn as l, escape as x
        tensor=torch.zeros(16,9,x.WIDTH)
        tensor[10,1]=1.
        z=torch.zeros(16,9)
        z[:,1]=.8
        w=torch.zeros(x.WIDTH,requires_grad=True)
        pool=dict(z=z,phi=tensor,positive=torch.full((16,),5),negative=torch.ones(16,dtype=torch.long),
                  errors=[10],keys=[(0,i) for i in range(16)])
        a,b=l.draw(pool,False),l.draw(pool,True)
        self.assertEqual(len(a),128)
        self.assertEqual(len(b),128)
        self.assertEqual(a[:64],b[:64])
        self.assertGreater(b.count(10),a.count(10))
        self.assertEqual(l.draw({**pool,'errors':[]},True),a)
        ga,gb=[torch.autograd.grad(l.objective(pool,w,ids),w)[0] for ids in (a,b)]
        self.assertGreater(gb.norm(),ga.norm())
        self.assertTrue((gb>0).all())
        capped=l.limit_gradient(gb*100)
        self.assertLessEqual(float((capped*l.RULES['lr']).abs().sum()),.400001)
        next_z=x.correct(z,tensor,-capped*l.RULES['lr'])
        diff=l.compare(z,next_z)
        self.assertLessEqual(diff['kl'],.05)
        self.assertLess(diff['stay_max'],1e-6)
        with self.assertRaises(ValueError):
            l.objective(pool,w,[-1]*128)


    def test_pool(self):
        from . import learn as l
        parent=m.Policy().eval()
        games=tuple(m.play(c,parent) for c in s.fixed('dev'))
        p=l.samples(games,parent)
        for i in p['errors']:
            case,j=p['keys'][i]
            self.assertEqual(games[case].tags[j],'loop')
            self.assertTrue(p['phi'][i].any())
            self.assertTrue(p['negative'][i]>0)
            self.assertNotEqual(int(p['positive'][i]),int(p['negative'][i]))
            self.assertGreaterEqual(j,4)
        self.assertEqual(len(p['keys']),sum(r.active for e in games for r in e.rows))


# 回傳未訓練七版供自測，不讀存檔。
def untrained():
    from . import escape as x
    parent=m.Policy().eval()
    return dict(fixed=None,imitation=m.Policy(),parent=parent,v4_control=copy.deepcopy(parent),
                v4_child=copy.deepcopy(parent),v5_control=x.Adapter(parent),v5_child=x.Adapter(parent))


class Scoring(unittest.TestCase):
    # FR-32 七版先各自決策、再驗證重演，攔截來源、步號、建議、動作及版本的變造。
    def test_replay(self):
        from . import evaluate as ev
        nets=untrained()
        cases=s.fixed('smoke')
        record=ev.predict(cases,nets)
        result=ev.replay(cases,nets,record)
        self.assertEqual(result['n'],6)
        self.assertEqual(result['total']['fixed']['arrived'],6)
        self.assertEqual(result['total']['v5_child'],result['total']['parent'])
        self.assertEqual(result['drift']['paired']['different'],0)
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
        from . import evaluate as ev
        self.assertTrue(ev.autonomous(0,True,True))
        for row in [(1,True,True),(0,False,True),(0,True,False)]:
            self.assertFalse(ev.autonomous(*row))

    # FR-32 逐族計時和整體樣本數不能以單張圖取代。
    def test_timing(self):
        from . import evaluate as ev
        profile=ev.timing(s.fixed('smoke'),untrained())
        self.assertEqual(len(profile['families']),6)
        for k in ev.NAMES:
            self.assertEqual(profile['total'][k]['samples'],600)
            for group in profile['families'].values():
                self.assertEqual(group['models'][k]['samples'],100)
                self.assertGreater(group['models'][k]['first_ms'],0)

    # FR-32 漂移門檻要求逐步、累計及非觸發保護，空證據不可當成改善。
    def test_drift(self):
        from . import evaluate as ev
        args=dict(kl=.3,mean=.04,quiet=0.,stay_mean=.01)
        self.assertTrue(ev.safe(**args))
        for key,value in [('kl',.351),('mean',.051),('quiet',.01),('stay_mean',.021),('mean',float('nan'))]:
            self.assertFalse(ev.safe(**{**args,key:value}))


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v5')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with patch.object(g,'trial_root',return_value=root),patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl')):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v5',cap=285,start=time.monotonic(),threads=1,cores=4,
                         mask=15,gpu=False,priority='BelowNormal')
                ledger.write_text(json.dumps(rec))
                with patch.object(g,'in_job',return_value=True):
                    g.authorized(root,os.getpid())
                    for key,value in [('gpu',True),('mask',31),('cap',300),('label','walk-v4'),('threads',2)]:
                        ledger.write_text(json.dumps({**rec,key:value}))
                        with self.assertRaises(RuntimeError):
                            g.authorized(root,os.getpid())
        with patch.dict(os.environ,LOCALAPPDATA='redirected'):
            with self.assertRaises(ValueError):
                g.trial_root()

    # FR-32 儲存入口不產生舊切分，不允許重開或覆寫，測試只寫臨時空白 JSON。
    def test_storage(self):
        from . import experiment as ex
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
                  vs_parent=.1,vs_prior=.1,autonomous=True,loops=True,escape=True,drift=True)
        self.assertTrue(ex.passes(**opts))
        for key,val in dict(lower=.05,worst=-.021,violations=1,p99=15.1,fallback=.051,kl=.051,pairs=95,
                            focus=False,vs_parent=0.,vs_prior=0.,autonomous=False,loops=False,escape=False,drift=False).items():
            self.assertFalse(ex.passes(**{**opts,key:val}))


# 產生新的合成片段及連續路線，只依可見資訊與固定自測圖，不讀正式題或權重。
def bridge():
    cases=[]
    for case in m.boundaries():
        frames=[{**f,'p':(f['p'][1]+7,13-f['p'][0]),'q':(f['q'][1]+7,13-f['q'][0]),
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
    return dict(roads=roads,cases=cases)


class Roles(unittest.TestCase):
    # FR-32 不同角色投票必須真正分開。此測試替身永遠建議合法停留，不更新任何權重。
    def test_different_control(self):
        from . import evaluate as ev

        class Stop(m.Policy):
            # 回傳只偏好合法停留的測試分數、價值與原本的下一個隱藏狀態。
            def forward(self,x,h=None):
                logits,v,h=super().forward(x,h)
                logits[0]=100.
                return logits,v,h

        nets=untrained()
        nets['v4_control']=Stop()
        cases=s.fixed('smoke')
        locked=ev.predict(cases,nets)
        votes=locked['games'][0]['votes']
        self.assertTrue(all(v[ev.NAMES.index('v4_control')]==0 for _,v,_ in votes))
        self.assertTrue(any(v[ev.NAMES.index('parent')]!=0 for _,v,_ in votes))
        result=ev.replay(cases,nets,locked)
        self.assertGreater(result['drift']['v4_control']['different'],0)

    # FR-32 更換所有合法提示時，已觸發的歷史特徵與網路輸出不變。
    def test_no_hint(self):
        from . import escape as x
        h=x.History()
        for j,a in enumerate([1,5,1,5]):
            h.advance((511,1,3-j%2,0,0,0,1,0,0,0),a)
        net=x.Adapter(m.Policy())
        obs=(511,1,3,0,5,0,1,0,0,0)
        phi=h.before(obs,False)
        self.assertIsNotNone(phi)
        orig=net(m.features(obs),None,phi)
        for a in range(9):
            changed=(511,a,*obs[2:])
            alternate=h.before(changed,False)
            self.assertTrue(torch.equal(phi,alternate))
            self.assertTrue(all(torch.equal(u,v) for u,v in zip(orig,net(m.features(changed),None,alternate))))
