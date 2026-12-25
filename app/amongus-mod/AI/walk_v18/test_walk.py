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

torch.set_num_threads(1)
PREF = dict(pause=1.3, pace=1.5)


class Maps(unittest.TestCase):
    # FR-32 新尺寸互斥，含訓練、回歸及未見區的規格，絕不在測試中開封。
    def test_sizes(self):
        from . import scenes as s, escape as x
        slots=set(s.SIZES)
        self.assertEqual(slots,{(h,w) for w in range(71,76) for h in range(23,53)})
        self.assertEqual(len(s.SIZES),150)
        self.assertEqual([len(c) for c in s.public().values()],[12,18,18,6])
        s.audit(s.public())
        for kind,(h,w) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            self.assertEqual((kind=='door',kind=='bend'),(h<=27,28<=h<=32))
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
            x.features((35,1,76,*obs[3:]))

    # FR-32 所有當期訓練特徵與距離均能讀取 75 格，不執行優化器。
    def test_loss(self):
        from . import scenes as s, learn
        with torch.no_grad():
            net=m.Policy()
            e=m.play(max(s.fixed('demo'),key=lambda c:s.span(c)[1]))
            self.assertTrue(torch.isfinite(learn.loss(net,[e],demo=True)))
            self.assertEqual(learn.distance(net,net,[e]),0)
        with self.assertRaises(ValueError):
            learn.verify(tuple(m.play(c) for c in s.fixed('regression')))


# 從真實步序走到開闊格，方向分數用固定替身，沒有讀取父代檔案。
def example():
    from . import scenes as s, escape as x
    c=next(c for c in s.fixed('smoke') if c.family=='dead')
    w=m.World(c)
    hist=x.History()
    while not w.reason:
        obs=w.observe_local()
        ctx=x.state(hist,w,obs)
        if ctx.opening:
            z=torch.tensor([(-2.7 if not i else 0. if ctx.fresh & 1<<i else -2.)
                            if obs[0]&1<<i else -1e9 for i in range(9)])
            z[obs[1]]=.15
            return ctx,z,w,hist
        r,_=w.advance(obs[1])
        hist.advance(obs,r.action)
    raise AssertionError('範例缺少開闊格')


# 只用固定輸出及新帳測試分數變化，回傳分布、動作和帳務。
def decision(ctx,z,style=PREF,*,credit=1.,alpha=1.,name='v18_child'):
    from . import escape as x
    account=x.Meter()
    account.credit=credit
    account.ticks=15
    net=x.Adapter(m.Policy())
    return x.adjust(name,z,ctx,net,account,style,alpha)


class Choices(unittest.TestCase):
    # FR-32 連續強化移動不應耗盡下一個岔口的額度，按同一開發路徑重現原本失敗的第十三步。
    def test_stable_opening(self):
        from . import learn,scenes as s,escape as x
        with torch.random.fork_rng(devices=[]):
            torch.random.default_generator.manual_seed(987)
            net=m.Policy().eval()
            c=s.fixed('dev')[8]
            data=learn.path(c,learn.interact(c,net,None),net)
            history=learn.steps(data,x.Adapter(net),dict(pause=1.3,pace=1.6))
            self.assertLessEqual(max(r['step']['kl'] for r in history),.05)
            self.assertEqual(len(history),16)

    # FR-32 情境短停有競爭力才停，恢復由下一次觀察決定；事件、來路中斷不得沿用。
    def test_context(self):
        from . import escape as x
        ctx,z,w,hist=example()
        self.assertTrue(ctx.fresh.bit_count()>=3)
        self.assertIsNone(getattr(ctx.info,'view',None))
        scores,a,kind,info,bill=decision(ctx,z)
        self.assertEqual((a,kind),(0,'rest'))
        self.assertTrue(torch.equal(scores[1:],z[1:]))
        self.assertGreater(float(scores[0]),float(scores[1:].max()))
        self.assertAlmostEqual(bill.spent,x.cost(z,scores),places=8)
        self.assertAlmostEqual(bill.left,1+.049-bill.spent)
        self.assertLessEqual(bill.spent,.32)
        decisive=z.clone()
        decisive[z.argmax()]+=6
        self.assertNotEqual(decision(ctx,decisive)[1],0)
        self.assertNotEqual(decision(ctx,z,credit=.32)[1],0)
        self.assertFalse(x.state(x.History(),w,w.observe_local()).opening)
        row,_=w.advance(a)
        hist.advance(row.obs,row.action)
        after=x.state(hist,w,w.observe_local())
        self.assertFalse(after.opening)
        self.assertNotEqual(decision(after,z)[1],0)

    # FR-32 無學習證據和零插值時，分布、實採、計時及餘額不變。
    def test_fallback(self):
        from . import escape as x
        ctx,z,_,_=example()
        a=decision(ctx,z,name='v17_child')
        for b in (decision(ctx,z,dict(pause=0.,pace=0.)),decision(ctx,z,alpha=0.)):
            self.assertTrue(torch.equal(a[0],b[0]))
            self.assertEqual((a[1:3],a[4]),(b[1:3],b[4]))
        for bad in (math.nan,math.inf,-1,1.61):
            with self.assertRaises(ValueError):
                decision(ctx,z,dict(pause=bad,pace=0.))
        self.assertEqual(x.preference(3,0),0)
        self.assertEqual(x.preference(5,5),0)
        self.assertEqual(x.preference(100,1),1.6)
        self.assertAlmostEqual(x.preference(7,3),math.log(2))

    # FR-32 移動集中仍能抽中其他選項，停步機率、遮罩和首選都保留。
    def test_pace(self):
        from . import escape as x
        ctx,z,_,_=example()
        ctx=replace(ctx,opening=False)
        q,a,kind,_,fee=decision(ctx,z)
        self.assertEqual(kind,'pace')
        self.assertEqual(a,int(z.argmax()))
        self.assertAlmostEqual(float(q.softmax(0)[0]),float(z.softmax(0)[0]),places=6)
        self.assertGreater(q.softmax(0)[a],z.softmax(0)[a])
        self.assertTrue(torch.equal(z<-1e8,q<-1e8))
        self.assertGreaterEqual(fee.left,.32)
        self.assertEqual(x.draw(q,0.),0)
        choices={x.draw(q,i/1000) for i in range(1000)}
        self.assertGreater(len(choices),2)
        for bad in (-.1,1.,math.nan):
            with self.assertRaises(ValueError):
                x.draw(q,bad)

    # FR-32 方向、視線校正不能被搶走，突發事件須清帳，不讀教師選項。
    def test_priority(self):
        from . import escape as x
        w=m.World(cross())
        h=x.History()
        for _ in range(2):
            obs=w.observe_local()
            x.state(h,w,obs)
            r,_=w.advance(1)
            h.advance(obs,r.action)
        obs=w.observe_local()
        ctx=x.state(h,w,obs)
        z=torch.tensor([-3.,.7,-1e9,.4,-1e9,-1.,-1e9,-1e9,-1e9])
        old=decision(ctx,z,name='v17_child')
        new=decision(ctx,z)
        self.assertEqual(old[2],'sight')
        self.assertTrue(torch.equal(old[0],new[0]))
        self.assertEqual((old[1:3],old[-1]),(new[1:3],new[-1]))
        w.event=True
        ctx=x.state(h,w,obs)
        self.assertTrue(ctx.info.reset)
        self.assertAlmostEqual(decision(ctx,z)[-1].left,.049)


class Evaluation(unittest.TestCase):
    # FR-32 第三次停步前的 blocked 已達二，不能拿來稀釋正常幀的降幅。
    def test_normal_rows(self):
        from . import learn,scenes as s
        c=s.fixed('smoke')[0]
        w=m.World(c)
        actions=[]
        while not w.reason:
            obs=w.observe_local()
            r,_=w.advance(0 if len(actions)<3 or obs[-1] else obs[1])
            actions.append(r.action)
        e=m.play(c,actions=actions)
        data=learn.path(c,e,m.Policy())
        self.assertEqual(data['normal'].tolist(),[r.obs[5]<2 for r in e.rows if r.active])
        self.assertEqual(data['normal'][:3].tolist(),[True,True,False])

    # FR-32 四次降幅合計 0.09，加上一幀不計的連停會從超限變成假通過。
    def test_normal_denominator(self):
        from . import learn,escape as x
        from walk_v7.escape import Charge
        ctx,_,_,_=example()
        facts=replace(ctx.info,raw=x.EMPTY,phi=x.EMPTY,pulse=3,reset=False)
        z=torch.log(torch.tensor([[.2,.8]]*5))
        q=torch.log(torch.tensor([[.1775,.8225]]*4+[[.2,.8]]))
        choices=[]
        credit=0.
        for a,b in zip(z,q,strict=True):
            credit+=.049
            fee=x.cost(a,b)
            choices.append((1,'pause',facts,Charge(min(.32,credit),fee,credit-fee)))
            credit-=fee
        data=dict(z=z,normal=torch.ones(5,dtype=torch.bool))
        self.assertAlmostEqual(learn.check(data,q,choices)['stay_mean'],.018,places=6)
        data['normal'][-1]=False
        with self.assertRaisesRegex(ValueError,'停步機率降幅'):
            learn.check(data,q,choices)

    # FR-32 新停步勝出必須反映在校正改選統計中，不能只數改向。
    def test_actual_selection(self):
        from . import learn,escape as x
        ctx,z,_,_=example()
        data=dict(z=z.repeat(20,1),contexts=[replace(ctx,opening=False)]*19+[ctx],
                  normal=torch.ones(20,dtype=torch.bool))
        _,stats,choices=learn.projected(data,x.Adapter(m.Policy()),x.CHILD,dict(pause=1.3,pace=0.))
        self.assertEqual(choices[-1][0],0)
        self.assertEqual(stats['selected'],1)

    # FR-32 同樣六步往返，中間停一幀會打斷連續長往返，略過停步的口徑仍要計入。
    def test_long_frames(self):
        from . import evaluate as ev,escape as x
        c=cross()

        # 以相同的交叉口及固定後續路徑，回傳每種步序的統計。
        def measure(moves):
            it=iter(moves)

            # 按指定動作建立同一條六步往返，之後恢復固定路線。
            def choose(net,obs,h,ctx,cash,name,style,u):
                return next(it,obs[1]),0.,0.,None,None
            with patch.object(x,'choose',choose):
                e,notes=x.rollout(c,None,'fixed',PREF)
            return ev.grade(c,e,notes)[0]
        a,b=measure([1,5]*2+[0,1,5]),measure([1,5]*3)
        self.assertEqual(a['through_long'],b['through_long'])
        self.assertGreater(b['long_frames'],a['long_frames'])

    # FR-32 整體與各族共用同一守門函式。任何一種失誤單獨增加都要拒絕。
    def test_regressions(self):
        from . import experiment as ex,evaluate as ev
        fields=('navigation','fallback','timeout','through_long','loop','loop_games','multi','multi_games',
                'trio','trio_games','reentry','reentry_games','stuck_runs','long_frames','dead_end','stall')
        baseline=dict.fromkeys(fields,0)
        baseline.update(arrived=1,direct=1)
        group=dict(models={k:baseline.copy() for k in ev.PAIR},efficiency=dict(common=1,child_extra=0,prior_extra=0))
        self.assertTrue(ex.preserved(group))
        for field in ('long_frames','dead_end','stall'):
            with self.subTest(field=field):
                group['models']['v18_child']=dict(baseline,**{field:1})
                self.assertFalse(ex.preserved(group))

    # FR-32 封存動作要連同型別比對，不能把等門的 0 換成布林值。
    def test_typed_proof(self):
        from . import evaluate as ev,scenes as s,escape as x
        net=m.Policy()
        b=x.Adapter(net)
        nets=dict(fixed=None,parent=net,v17_control=x.Adapter(net),v17_child=b,v18_child=b)
        cases=s.fixed('smoke')
        proof=ev.predict(cases,nets,PREF)
        i=next(i for i,c in enumerate(cases) if c.family=='door')
        actions=proof['games'][i]['fixed']['actions']
        self.assertIs(type(actions[4]),int)
        self.assertEqual(actions[4],0)
        actions[4]=False
        with self.assertRaisesRegex(ValueError,'封存'):
            ev.replay(cases,nets,PREF,proof)

    # FR-32 每一條判定都要明示。缺值、卡住增加和抽樣無改善不能放行。
    def test_gate(self):
        from .experiment import gate
        row=dict(safety=True,formal=True,drift=True,focus=True,latency=True,
                 sampled=True,recovered=1,previous_timeout=18,timeout=9,stuck=2,previous_stuck=2)
        self.assertTrue(gate('standard',row))
        self.assertFalse(gate('strict',row))
        self.assertTrue(gate('strict',dict(row,timeout=0)))
        self.assertTrue(gate('observe',dict(row,recovered=0)))
        self.assertFalse(gate('standard',dict(row,recovered=0)))
        self.assertFalse(gate(None,row))
        for field in row:
            self.assertFalse(gate('standard',{k:v for k,v in row.items() if k!=field}))
            self.assertFalse(gate('standard',dict(row,**{field:math.nan})))
        for changes in (dict(timeout=18),dict(stuck=3),dict(timeout=-1),dict(recovered=True),
                        dict(focus=False),dict(drift=False),dict(safety=False),dict(formal=False)):
            self.assertFalse(gate('standard',dict(row,**changes)))

    # FR-32 用虛構彙總確認抽樣進步只看逾時與卡住，另報抵達和代步並保留安全上限。
    def test_sampled_diagnostics(self):
        from . import experiment as ex, evaluate as ev, scenes as s, escape as x
        base,child=ev.PAIR

        # 建立足額的合成計數，讓報表的抽樣判定和安全檢查使用實際欄位。
        def batch(n):
            families=set(s.FAMILIES)
            if n==96:
                families=(families-{'bend'})|{'transfer'}
            models={k:dict(violations=0,wait_moved=0,fallback=0.,recovered=1,
                           direct=10,arrived=10,timeout=8,stuck_runs=3,navigation=0) for k in ev.PAIR}
            return dict(n=n,rows=[{}]*n,violations=0,models=models,efficiency={},
                        families={f:dict(n=n//6,models=models) for f in families},
                        paired=dict(parent=dict(delta=.2),v17_control=dict(ci95=[.1,.3])))

        reg,held,probes=batch(18),batch(96),batch(18)
        update=dict(history={},changes=dict(selected=1,l1=1,l2=1),room=True,style={},
                    hits={base:2,'v17_control':1})
        step=dict(step=dict(kl=0.),total=dict(mean=0.,prefix_max=0.,kl=0.))
        prefs=dict(steps=[step]*x.LIMITS['increments'])

        # 只隔離計時、漂移與正式路線，抽樣欄位、正式否決和安全判定都經過完整報表。
        def assess(formal=True,**changes):
            probes['models'][child]=dict(probes['models'][base],**changes)
            with (patch.object(ex,'latency',return_value=1.),patch.object(ex,'history_limits',return_value=(0.,0.)),
                  patch.object(ex,'drift_ok',return_value=True),patch.object(ex,'preserved',return_value=formal),
                  patch.object(ex,'forks',return_value=True)):
                return ex.report(reg,held,probes,{},update,prefs,'standard')

        for changes in (dict(navigation=1,fallback=.01),dict(direct=9),dict(arrived=9,direct=9)):
            with self.subTest(changes=changes):
                result=assess(timeout=7,**changes)
                self.assertTrue(result['limits']['sampled'])
                self.assertTrue(result['numeric_gate'])
                for field,value in changes.items():
                    self.assertEqual(result['sampled'][child][field],value)
        for changes in (dict(timeout=8),dict(timeout=7,stuck_runs=4)):
            result=assess(**changes)
            self.assertFalse(result['limits']['sampled'])
            self.assertFalse(result['numeric_gate'])
        for changes in (dict(fallback=.06),dict(formal=False)):
            result=assess(timeout=7,**changes)
            self.assertTrue(result['limits']['sampled'])
            self.assertFalse(result['numeric_gate'])

    # FR-32 形式相似的受控等待、未知、代步、抽中非首選停步都不是情境自主恢復。
    def test_recovery(self):
        from .evaluate import recovered
        from types import SimpleNamespace
        e=SimpleNamespace(rows=[None,SimpleNamespace(active=True,action=3)])
        runs=[dict(start=0,frames=1,kind='style')]
        notes=[(('rest',0),None,True)]
        self.assertEqual(recovered(e,notes,runs),1)
        for change in [(('rest',2),None,True),(('pause',0),None,True),(('rest',0),None,False)]:
            self.assertEqual(recovered(e,[change],runs),0)
        self.assertEqual(recovered(e,notes,[dict(runs[0],kind='unknown')]),0)
        e.rows[1].active=False
        self.assertEqual(recovered(e,notes,runs),0)

    # FR-32 沒有明示門檻不可消耗本期票據。
    def test_selection(self):
        import os,sys
        from . import __main__ as entry
        with patch.dict(os.environ,{'WANWAN_FR32_APPROVED_RUN':entry.NAME},clear=True), \
                patch.object(sys,'argv',['walk_v18','verify-once']),patch.object(entry,'claim') as claim, \
                patch.object(entry,'bounded'),patch.object(entry,'limits'):
            with self.assertRaises(PermissionError):
                entry.main()
            claim.assert_not_called()

    # FR-32 六族各量測一百個預熱後樣本，每個計費角色都要完整。
    def test_time(self):
        from . import escape as x,scenes as s,evaluate as ev
        net=m.Policy()
        b=x.Adapter(net)
        models=dict(fixed=None,parent=net,v17_control=x.Adapter(net),v17_child=b,v18_child=b)
        timing=ev.timing(s.fixed('smoke'),models,PREF)
        self.assertEqual(set(timing['families']),set(s.FAMILIES))
        for k in x.METERED:
            self.assertEqual(timing['total'][k]['n'],600)
            self.assertTrue(all(t[k]['n']==100 for t in timing['families'].values()))

    # FR-32 開發證據按情境及判定取樣。未知、不足或純卡住不會學出正偏好。
    def test_fit(self):
        from . import learn,escape as x
        ctx,z,_,_=example()
        a=int(z.argmax())
        pool=dict(contexts=[ctx]*6,negative=torch.tensor([a]*6),positive=torch.tensor([a]*5+[0]))
        rows=[dict(context=1,kind='style')]*5+[dict(context=1,kind='stuck'),
              dict(context=1,kind='unknown'),dict(context=0,kind='stuck')]
        prefs,counts=learn.fit(rows,pool)
        self.assertEqual(prefs,dict(pace=math.log(3),pause=math.log(3)))
        self.assertEqual(counts['pause'],[5,1])
        self.assertEqual(learn.fit(rows[:3],pool)[0]['pause'],0)
        self.assertEqual(learn.fit([],pool)[0]['pause'],0)
        with self.assertRaises(ValueError):
            learn.fit([dict(context=1,kind='fake')],pool)

    # FR-32 在同一條開發路徑逐步核對聯合分布，計時和實扣不可偽造。
    def test_audit(self):
        from . import learn,scenes as s,escape as x
        net=m.Policy()
        game=learn.interact(s.fixed('dev')[0],net,None)
        data=learn.path(s.fixed('dev')[0],game,net)
        adapter=x.Adapter(net)
        scores,stats,choices=learn.projected(data,adapter,x.CHILD,PREF)
        self.assertLessEqual(stats['prefix_max'],.049001)
        self.assertLessEqual(stats['kl'],.35)
        self.assertEqual(len(choices),len(scores))
        self.assertEqual(len(learn.steps(data,adapter,PREF)),16)
        bad=list(choices)
        bad[0]=(*bad[0][:-1],replace(bad[0][-1],left=100))
        with self.assertRaises(ValueError):
            learn.check(data,scores,bad)

    # FR-32 先固化預測，任一路徑與帳目竄改或版本交換都必須拒絕。
    def test_replay(self):
        from . import evaluate as ev,scenes as s,escape as x
        parent=m.Policy()
        base=x.Adapter(parent)
        nets=dict(fixed=None,parent=parent,v17_control=x.Adapter(parent),v17_child=base,v18_child=base)
        games=s.fixed('smoke')
        proof=ev.predict(games,nets,PREF)
        result=ev.replay(games,nets,PREF,proof)
        self.assertEqual(result['n'],6)
        self.assertEqual(result['violations'],0)
        self.assertEqual(set(result['families']),set(s.FAMILIES))
        with self.assertRaises(ValueError):
            ev.versions({**nets,'v18_child':x.Adapter(parent)},PREF)
        proof['games'][0]['v18_child']['ledger']='tampered'
        with self.assertRaises(ValueError):
            ev.replay(games,nets,PREF,proof)

    # FR-32 同步亂數在固定回歸才可用，抽樣也必須重演，不能混入正式首選。
    def test_probe(self):
        from . import evaluate as ev,scenes as s,escape as x
        net=m.Policy()
        b=x.Adapter(net)
        models=dict(fixed=None,parent=net,v17_control=x.Adapter(net),v17_child=b,v18_child=b)
        state=torch.random.get_rng_state()
        games=s.fixed('smoke')
        neutral=dict(pause=0.,pace=0.)
        p=ev.predict(games,models,neutral,sample=True)
        for row in p['games']:
            self.assertEqual(row['v17_child'],row['v18_child'])
        self.assertTrue(torch.equal(state,torch.random.get_rng_state()))
        self.assertEqual(ev.replay(games,models,neutral,p,sample=True)['n'],6)
        with self.assertRaises(ValueError):
            ev.replay(games,models,neutral,p)
        with self.assertRaises(ValueError):
            ev.predict(s.fixed('dev'),models,neutral,sample=True)
        p['games'][0]['v17_child']['actions'][0]=999
        with self.assertRaises(ValueError):
            ev.replay(games,models,neutral,p,sample=True)


class Isolation(unittest.TestCase):
    # FR-32 專用根、票據與總帳一致。測試臨時替身，不申領正式次數。
    def test_ticket(self):
        from . import __main__ as g
        import tempfile,os,json,time
        self.assertEqual(g.trial_root().name,g.NAME)
        self.assertEqual(g.LABEL,'walk-v18')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with (patch.object(g,'trial_root',return_value=root),patch.object(g,'require_approval'),
                  patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl'))):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v18',cap=285,start=time.monotonic(),threads=1,cores=4,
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
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'argv',['walk_v18','verify-once']),patch.object(g,'claim') as claim:
            with self.assertRaises(PermissionError):
                g.main()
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
    from walk_v15.test_walk import corridor,reserve
    from walk_v12.test_walk import scripted,toy
    check=account(scripted(),[dict(start=3,frames=1,kind='unknown')])
    ctx,z,_,_=example()
    choices=[]
    for item in [ctx,replace(ctx,opening=False)]:
        scores,a,kind,_,fee=decision(item,z)
        choices.append(dict(base=z.tolist(),scores=scores.tolist(),action=a,kind=kind,spent=fee.spent,
                            balance=1.,left=fee.left))
    return dict(choices=choices,
                corridors=[corridor(k) for k in ('v13_child','v14_child')],
                reserve=reserve(),roads=roads,cases=cases,pauses=pauses,probes=probes,diagnostic=counts(toy()),movement=check,
                periods=[cycles(toy(n)) for n in (1,2,24)])
