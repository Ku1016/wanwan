"""FR-32、D-13　第十七期離線合成檢查。不更新權重、不抽封存題。"""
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
        self.assertEqual(g.LABEL,'walk-v14')
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/g.NAME
            with (patch.object(g,'trial_root',return_value=root),patch.object(g,'require_approval'),
                  patch.object(g,'ledger_path',return_value=root.with_suffix('.budget.jsonl'))):
                g.claim()
                with self.assertRaises(FileExistsError):
                    g.claim()
                ledger=root.with_suffix('.budget.jsonl')
                ledger.with_suffix('.lock').write_text(str(os.getpid()))
                rec=dict(event='start',label='walk-v14',cap=285,start=time.monotonic(),threads=1,cores=4,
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
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'argv',['walk_v14','verify-once']),patch.object(g,'claim') as claim:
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
        for n in range(4,14):
            used.update(import_module(f'walk_v{n}.scenes').SIZES)
        used.update(SIZES)
        self.assertEqual(len(used),1845)
        self.assertFalse(used.intersection(s.SIZES))
        self.assertEqual(len(set(s.SIZES)),150)
        a,b=s.SIZES[52]
        self.assertGreaterEqual(b-a,4)
        for kind,(a,b) in zip(s.FAMILIES*25,s.SIZES,strict=True):
            self.assertLessEqual(a+b,95)
            if kind=='bend':
                self.assertLessEqual(a+b,89)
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
            c=s.build('smoke',f,size,Far(17))
            if f in s.NEW:
                c=s.reshape(c)
            self.assertLessEqual(max(abs(x-y) for p in c.cells for x,y in zip(p,c.goal)),70)
            e=m.play(c)
            self.assertTrue(e.rows[-1].success)
            self.assertLessEqual(len(e.rows),110 if f=='transfer' else 109)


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
        for name in ('v14_control','v14_child'):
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
        for name in x.LEGACY:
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


# 以未受訓的共用父代建立八種獨立走法。
def untrained():
    import copy
    a=m.Policy()
    from .escape import Adapter
    b=Adapter(a)
    return dict(fixed=None,imitation=copy.deepcopy(a),parent=a,v11_child=b,v12_child=b,
                v13_child=b,v14_control=Adapter(a),v14_child=b)


class Evaluation(unittest.TestCase):
    # FR-32 同權重須標記決策身分，重演不得接受竄改或漏算對照。
    def test_replay(self):
        from . import evaluate as ev,scenes as s
        models=untrained()
        ids=ev.versions(models)
        self.assertEqual(len(ids),8)
        self.assertNotEqual(ids['v14_child'],ids['v11_child'])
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
        e=games['v14_child']
        rows=ev.shadow(c,e,models,'v14_child')
        self.assertNotIn('imitation',rows[0][1])
        i=rows[0][0]
        for r in [replace(e.rows[i],logp=.1),replace(e.rows[i],action=99)]:
            with self.assertRaises(ValueError):
                ev.validate_shadow(rows,replace(e,rows=(*e.rows[:i],r,*e.rows[i+1:])),'v14_child')
        rows[0][1]['v11_child']=12
        with self.assertRaises(ValueError):
            ev.validate_shadow(rows,e,'v14_child')
        self.assertEqual(len(data['comparisons']),6)
        for item in data['comparisons']:
            self.assertEqual(len(item['refs']),5)
            self.assertTrue(all(r['first'] is None and r['direct']==0 for r in item['refs'].values()))
        self.assertEqual(set(data['actual']),set(ev.METERED))
        locked['games'][0]['actions']['v14_child'][0]=999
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
                 for k,a in [('v12_child',5),('v14_child',1)]}
        votes={'parent':1,'v12_child':5,'v14_child':1}

        # 只換事前紀錄或舊版建議，檢查是否還能證明首個實採差異。
        def proof(info,record):
            return ev.gain(s.fixed('smoke')[0],actions,wins,[(0,record,info,True,{}, {})])['autonomous']

        self.assertTrue(proof(no_exit,votes))
        self.assertFalse(proof(path(()),votes))
        self.assertFalse(proof(no_exit,{**votes,'v12_child':1}))
        wins['v14_child']['navigation']=1
        self.assertFalse(proof(no_exit,votes))

    # FR-32 三格輪次和逾時嚴格對十六期。閉環、多格和額外步數僅對十四期。
    def test_strict(self):
        from .experiment import progress
        a=dict(arrived=86,direct=85,navigation=1,fallback=.01,loop=15,loop_games=4,timeout=2,
               long_frames=3,multi=3,reentry=4,multi_games=2,reentry_games=1,trio=3)
        b={**a,'multi':0,'multi_games':0,'loop':0,'loop_games':0}
        good={**a,'timeout':1,'trio':2}
        joint=dict(common=84,child_extra=14,prior_extra=14)
        self.assertTrue(progress(a,b,b,good,joint))
        self.assertTrue(progress(good,b,b,good,joint))
        for k in ('trio','timeout'):
            self.assertFalse(progress(a,b,b,{**good,k:b[k]},joint))
            self.assertFalse(progress(a,b,{**b,k:0},{**good,k:0},joint))
        for k in ('multi','multi_games','loop','loop_games'):
            self.assertFalse(progress({**a,k:0},b,b,good,joint))
        for k in ('timeout','long_frames','reentry','reentry_games','navigation','fallback','arrived','direct'):
            for idx in range(3):
                refs=[a,b,b]
                refs[idx]={**refs[idx],k:a[k]+1 if k in ('arrived','direct') else 0}
                self.assertFalse(progress(*refs,good,joint),k)
        for key,val in [('common',0),('common',87),('child_extra',15),('prior_extra',13),('child_extra',float('nan'))]:
            self.assertFalse(progress(a,b,b,good,{**joint,key:val}))
        for bad in (True,-1,.5,float('nan')):
            self.assertFalse(progress(a,b,b,{**good,'trio':bad},joint))

    # FR-32 交集只算兩版都自主抵達，等待、短停和額外完成局不能抵銷繞路。
    def test_distance(self):
        from . import measures as ms
        rows=[dict(fixed=dict(moves=5),v11_child=dict(moves=x,direct=ok),
                   v13_child=dict(moves=300,direct=1),v14_child=dict(moves=y,direct=new)) for x,y,ok,new in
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
        self.assertEqual(pair['v13_child'],pair['v14_child'])
        self.assertEqual(sum(pair['v14_child']['kinds'].values()),len(pair['v14_child']['runs']))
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
    return dict(corridors=[corridor(k) for k in ('v13_child','v14_child')],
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
        current,old=proofs['v14_child'],proofs['v13_child']
        self.assertEqual(ev.cause(current,old,False),'window')
        self.assertEqual(ev.cause({**current,'rule':'short'},old,True),'short')
        self.assertEqual(ev.cause(current,{**old,'role':'v12_child','rule':'trio'},True),'history')
        # 同一方向嘗試卻未能改選，依實際分布扣款，接著的一般方向仍受幀數限制。
        cash=x.Meter()
        cash.credit=.2
        q,fee=x.payment('v14_child',cash,base,facts,weight*.1,torch.zeros(4))
        self.assertEqual(int(x.pick(base,q,True)),1)
        self.assertTrue(0<fee.spent<.049)
        self.assertEqual(cash.ticks,0)
        common=x.effective('v14_child',path((1,5)),1)
        original,wait=x.payment('v14_child',cash,base,common,weight,torch.zeros(4))
        self.assertTrue(wait.deferred and torch.equal(original,base))
        self.assertEqual(wait.window,.049)
        self.assertEqual(ev.disposition(wait,1,False),'time')
        _,reset=x.payment('v14_child',cash,base,replace(facts,reset=True),weight,torch.zeros(4))
        self.assertTrue(reset.deferred and reset.left==.049)
        self.assertEqual(ev.disposition(reset,1,False),'balance')
        for z,why in ((base*3,'peak'),(base.clone(),'stopped'),(base.clone(),'single')):
            if why=='stopped':
                z[0]=2.
            if why=='single':
                z[5]=-1e9
            q,k=x.payment('v14_child',cash,z,common,weight,torch.zeros(4))
            self.assertTrue(k.deferred and torch.equal(q,z))
            self.assertEqual(ev.disposition(k,int(z.argmax()),False),why)

    # FR-32 先前僅計數或實扣不同也須可追溯；兩者相同又無規則差異時禁止事後歸因。
    def test_trace(self):
        from . import evaluate as ev
        old=dict(rule='bounce',role='v13_child',action=5,window=.147,cap=.27,ticks=2,balance=.221,
                 pooled=False,deferred=False)
        now={**old,'role':'v14_child','action':1,'ticks':0,'window':.049,'deferred':True}
        self.assertEqual(ev.cause(now,old,False),'ticks')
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
