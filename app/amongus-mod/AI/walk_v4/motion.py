"""FR-32、D-13　觀察端保留重演依據，神經網路只看眼前合法方向和該段的記憶。"""
from collections import deque
from dataclasses import dataclass,replace
from functools import lru_cache
import math

import torch
from torch import nn
from walk_v2.motion import DIR,World as Grid
from . import scenes as s

CONTRACT=dict(version=4,ms=50,steps=112,directions=DIR,
              columns=['mask','teacher_only','dx','dy','previous','blocked','visited','dead','visible','control'])
RULES=dict(progress=.15,arrival=1.,wrong=-.12,stall=3,loop_min=2,loop_max=6)
ERRORS={'stall','loop','dead_end'}
SYSTEM,UNKNOWN,ERROR,WAIT,STYLE='系統問題','未知','可驗證失誤','合法等待','合理風格'


# 同一張圖在同一已知障礙下只反向搜尋一次。選邊仍照原本的鄰接順序解決同距離選項。
@lru_cache(maxsize=512)
def _routes(scene,known):
    grid=Grid(scene)
    grid.known=known
    edges={p:list(grid.edges(p)) for p in scene.cells if p!=known}
    back={p:[] for p in edges}
    for p,items in edges.items():
        for q,_,_ in items:
            back[q].append(p)
    distance={scene.goal:0}
    queue=deque([scene.goal])
    while queue:
        q=queue.popleft()
        for p in back.get(q,()):
            if p not in distance:
                distance[p]=distance[q]+1
                queue.append(p)
    return {p:next(e for e in edges[p] if distance.get(e[0])==n-1) for p,n in distance.items() if n}


class World(Grid):
    # 每次建構從起點重建局部記憶與事件，不攜帶上一個目標的狀態。
    def __init__(self,scene):
        super().__init__(scene)
        self.dead=set()
        self.visits={self.pos}
        self.event=False
        self.local=None
        self.endpoints={p for a,b,_ in scene.links for p in (a,b)}
        self.timeline=dict(scene.schedule)

    # 回傳固定導航的第一條合法邊，學習版不接收該欄。
    def next_edge(self):
        return _routes(self.s,self.known).get(self.pos)

    # 只在幀間處理外生事件，回傳同一時刻可重播的局部觀察及分離的離線教師欄。
    def observe_local(self):
        if self.local is not None:
            return self.local
        if self.tick in self.timeline:
            self.set_obstacle(self.timeline[self.tick])
        prior=self.known
        raw=self.observe()
        self.event=prior!=self.known
        if self.event:
            self.dead.clear()
        x,y=self.pos
        neighbors=[(x+dx,y+dy) for dx,dy in DIR]
        visited=sum(1<<i for i,p in enumerate(neighbors) if p in self.visits)
        dead=sum(1<<i for i,p in enumerate(neighbors) if p in self.dead)
        visible=sum(1<<i for i,p in enumerate(neighbors) if p==self.known)
        self.local=(*raw[:-1],visited,dead,visible,raw[-1])
        return self.local

    # 先取得移動前的事實，再由原操作器施行。回傳實採以及只含可見證據的片段。
    def advance(self,a):
        obs=self.observe_local()
        p=self.pos
        single=(self.control=='policy' and p not in self.endpoints and p not in (self.s.goal,self.s.start)
                and (obs[0]>>1).bit_count()==1)
        if single:
            self.dead.add(p)
        # 底層 seen 記整局抵達格。visits 只供本段觀察，代步清空時不能重領進展。
        seen_before=len(self.seen)
        r=self.step(a)
        self.local=None
        q=self.pos
        fresh=len(self.seen)>seen_before
        before=abs(obs[2])+abs(obs[3])
        closer=sum(abs(x-y) for x,y in zip(q,self.s.goal,strict=True))<before
        reward=RULES['progress'] if r.active and fresh and closer else 0.
        if r.success:
            reward+=RULES['arrival']
        alt=bool(r.active and obs[1] and obs[1]!=a and obs[0] & (1<<obs[1]))
        frame=dict(p=p,q=q,control=r.control,alt=alt,changed=self.event,mask=obs[0],
                   progress=reward>0,single=single,complete=True)
        if not r.active:
            self.dead.clear()
            self.visits.clear()
        self.visits.add(q)
        if not r.active:
            self.previous=0
        return replace(r,obs=obs,reward=reward),frame


# 把目前可見事實編成九列共用方向特徵，刻意略過教師欄。
def features(obs):
    mask,_,x,y,prev,blocked,visited,dead,visible,ctl=obs
    if (any(type(i) is not int for i in obs) or not mask&1 or max(abs(x),abs(y))>32 or
            not all(0<=v<512 for v in (mask,visited,dead,visible)) or not 0<=prev<9 or
            not 0<=blocked<=20 or not 0<=ctl<=4 or (ctl and mask!=1)):
        raise ValueError('局部觀察不合法')
    scale=max(abs(x),abs(y),1)
    return torch.tensor([[dx,dy,(x*dx+y*dy)/(2*scale),x/scale,y/scale,i==prev,
                          i==0,blocked/20,(visited>>i)&1,(dead>>i)&1,(visible>>i)&1,(mask>>i)&1]
                         for i,(dx,dy) in enumerate(DIR)],dtype=torch.float32)


class Policy(nn.Module):
    # 建立共享邊編碼、局部記憶與可學的探索偏好，不讀全圖。
    def __init__(self):
        super().__init__()
        self.edge=nn.Sequential(nn.Linear(12,24),nn.Tanh())
        self.memory=nn.GRUCell(24,24)
        self.actor=nn.Linear(24,1)
        self.critic=nn.Linear(24,1)
        self.local=nn.Parameter(torch.tensor([0.,0.,.8,0.,0.,0.,-.7,0.,-1.6,-2.,0.,0.]))

    # 回傳合法方向分數、單步價值與下一步記憶。
    def forward(self,x,h=None):
        z=self.edge(x)
        legal=x[...,11].bool()
        pooled=(z*legal.unsqueeze(-1)).sum(-2)/legal.sum(-1,keepdim=True)
        h=self.memory(pooled,h)
        logits=x@self.local+self.actor(z).squeeze(-1)+(z*h.unsqueeze(-2)).sum(-1)/math.sqrt(24)
        return logits.masked_fill(~legal,-1e9),self.critic(h).squeeze(-1),h


# 只有固定版直接使用路由。其餘從合法分布採樣或取首選，回傳方向、對數機率、價值和記憶。
@torch.no_grad()
def choose(net,obs,h=None,rng=None):
    if obs[-1]:
        return 0,0.,0.,None
    if net is None:
        return obs[1],0.,0.,None
    z,v,h=net(features(obs),h)
    if not all(torch.isfinite(t).all() for t in (z,v,h)):
        raise ValueError('非有限策略輸出')
    a=int(z.argmax() if rng is None else torch.multinomial(z.softmax(-1),1,generator=rng))
    if not obs[0] & (1<<a):
        raise ValueError('越權')
    return a,float(z.log_softmax(-1)[a]),float(v),h


# 逐步查找不重疊的證據，回傳每步標記。新資訊會重設死路和閉環，未知片段不扣分。
def diagnose(frames):
    tags=[]
    dead=set()
    start=0
    keys=[]
    for i,f in enumerate(frames):
        p,q=tuple(f['p']),tuple(f['q'])
        keys.append((p,q,f['mask']))
        if f['control']!='policy' or not f['complete'] or f['changed'] or i and p!=keys[i-1][1]:
            start=i+1
            dead.clear()
            tags.append(f['control'] if f['control']!='policy' else 'unknown')
            continue
        if f['single']:
            dead.add(p)
        tags.append('progress' if f['progress'] else 'pause' if p==q else 'unknown')
        end=i+1
        wrong=None
        if p!=q and q in dead and f['alt'] and not f['progress']:
            wrong=i
            tags[i]='dead_end'
        elif (p==q and end-start>=3 and f['alt'] and keys[i-2]==keys[i-1]==keys[i]
              and not any(x['progress'] for x in frames[i-2:end])):
            wrong=i
            tags[i-2:end]=['before_stall','before_stall','stall']
        else:
            for n in range(2,7):
                mid=end-n
                if mid-n<start:
                    break
                if (keys[mid][0]!=q or keys[mid-n:mid]!=keys[mid:end] or
                        any(x['progress'] for x in frames[mid:end])):
                    continue
                wrong=next((j for j in range(mid,end) if frames[j]['alt'] and keys[j][0]!=keys[j][1]),None)
                if wrong is not None:
                    tags[wrong]='loop'
                    break
        if wrong is not None:
            start=end
            dead.clear()
    return tuple(tags)


# 先查控制與證據完整性，再把可重演的動作片段對應至五類。
def classify(frames):
    if any(f['control'] in ('offline','conflict','timeout','missing') or f.get('age',0)>150 for f in frames):
        return SYSTEM
    if not frames or any(not f.get('complete') for f in frames):
        return UNKNOWN
    if all(f['control'] in ('wait','door','operator') for f in frames):
        return WAIT
    if any(t in ERRORS for t in diagnose(frames)):
        return ERROR
    if any(f['control']!='policy' for f in frames):
        return UNKNOWN
    return STYLE if any(f['changed'] or f['progress'] for f in frames) else UNKNOWN


@dataclass(frozen=True)
class Episode:
    origin: str
    rows: tuple
    tags: tuple
    obstructed: bool
    escaped: bool
    retreats: int

    # 回傳可校正的策略步索引，排除所有非策略控制和未明片段。
    @property
    def errors(self):
        return tuple(i for i,t in enumerate(self.tags) if t in ERRORS)


# 同一模擬器支援策略互動與純動作重演。回傳實際終局及失誤證據。
def play(c,net=None,rng=None,*,actions=None):
    if actions is not None and (net is not None or rng is not None):
        raise ValueError('重演不能混入推論')
    world=World(c)
    rows,frames=[],[]
    h=None
    obstructed=False
    retreats=0
    while not world.reason:
        obs=world.observe_local()
        if world.known is not None:
            obstructed=True
        i=len(rows)
        if actions is None:
            a,lp,v,h=choose(net,obs,h,rng)
        else:
            if i>=len(actions) or type(actions[i]) is not int or not 0<=actions[i]<=8:
                raise ValueError('動作截斷或超界')
            a=0 if obs[-1]==3 else actions[i]
            lp=v=0.
        row,f=world.advance(a)
        if actions is not None and row.action!=actions[i]:
            raise ValueError('回放不符')
        if not row.active:
            lp=v=0.
            h=None
        if f['single'] and f['q']!=f['p']:
            retreats+=1
        rows.append(replace(row,logp=lp,value=v))
        frames.append(f)
    if actions is not None and len(rows)!=len(actions):
        raise ValueError('終止後多餘動作')
    tags=diagnose(frames)
    for i,t in enumerate(tags):
        if t in ERRORS:
            rows[i]=replace(rows[i],reward=RULES['wrong'])
    return Episode(s.source(c),tuple(rows),tags,obstructed,obstructed and rows[-1].success,retreats)


# 建立同一批合成邊界片段供兩種語言核對，不接觸正式盲評題。
def boundaries():
    out=[]

    # 從可觀察的位置序列產生證據，回傳帶期望分類的自測題。
    def case(name,path,want,*,control='policy',changed=(),single=(),complete=True):
        frames=[dict(p=(p,0),q=(q,0),mask=35,alt=q<=p,progress=q>max(path[:i+1]),
                     changed=i in changed,single=i in single,control=control,complete=complete)
                for i,(p,q) in enumerate(zip(path,path[1:]))]
        out.append(dict(name=name,frames=frames,want=want))

    case('遇見他人',[0,0,0,0,1],STYLE,changed=(1,))
    case('猶豫',[0,0,1],STYLE)
    case('回看',[0,1,0,1,2],STYLE)
    case('改路',[0,1,0,1,0,1,2],STYLE,changed=(2,))
    case('等待',[0,0,0,0],WAIT,control='wait')
    case('視野不足',[0,0,0,0],UNKNOWN,complete=False)
    case('斷線',[0,0],SYSTEM,control='offline')
    case('連停',[0,0,0,0],ERROR)
    case('重入',[0,-1,0,-1],ERROR,single=(1,))
    case('新資訊後折返',[0,-1,0,-1,0,1],STYLE,single=(1,),changed=(2,))
    for n in range(2,7):
        path=list(range(n//2+1))+[n//2]*(n%2)+list(range(n//2-1,-1,-1))
        case('閉環'+str(n),path+path[1:],ERROR)
    case('抖動',[0,1,0,1,0,1,0],ERROR)
    return out
