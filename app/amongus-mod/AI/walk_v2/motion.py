"""FR-32、D-13　局部合成路網、共用觀察契約及單步時序策略。"""
from collections import deque
from dataclasses import dataclass, replace
import math
import random

import torch
from torch import nn

# 停留、東、東北、北、西北、西、西南、南、東南。門梯只能正交對準。
DIR = ((0,0),(1,0),(1,1),(0,1),(-1,1),(-1,0),(-1,-1),(0,-1),(1,-1))
CONTRACT = dict(version=2, columns=['mask','hint','dx','dy','previous','blocked','control'],
                directions=DIR, step_ms=50, horizon=112, max_distance=32, max_blocked=20,
                control=['policy','wait','operator','navigation','manual'])
TICKS = CONTRACT['horizon']


@dataclass(frozen=True)
class Scene:
    split: str
    family: str
    seed: int
    cells: frozenset
    start: tuple
    goal: tuple
    links: tuple
    obstacle: tuple | None = None
    manual: int = -1
    supported: bool = True

    # 用平移及水平鏡像不變的公開結構分組，不以亂數或局號假造地圖差異。
    @property
    def geometry(self):
        x,y = self.start
        sign = 1 if self.goal[0] >= x else -1
        local = lambda p: ((p[0]-x)*sign, p[1]-y)
        return (tuple(sorted(map(local,self.cells))), local(self.goal),
                tuple((local(a),local(b),kind) for a,b,kind in self.links))

    # 同步移動所有端點及動態障礙，回傳同一關卡的座標轉換。
    def transform(self, x, y, sign=1):
        move = lambda p: (x+p[0]*sign,y+p[1])
        return replace(self, cells=frozenset(map(move,self.cells)), start=move(self.start), goal=move(self.goal),
                       links=tuple((move(a),move(b),k) for a,b,k in self.links),
                       obstacle=None if self.obstacle is None else move(self.obstacle))


# 每張圖的長寬配對只屬於一個切分。留出族另有跨區捷徑及未知互動。
def batch(split, seed):
    base = {'demo':2,'dev':4,'regression':6,'held':8}[split]
    rng = random.Random(seed)
    out = []
    for i in range(24 if split=='held' else 12):
        w,h = 5+i%6, base+i//6
        kind = ('open','door','ladder','platform','detour','transfer' if split=='held' else 'bend')[i%6]
        cells = {(x,0) for x in range(w+1)} | {(w,y) for y in range(h+1)}
        cells.update({(0,1),(1,1),(w-1,h),(w-1,h-1)})
        links = ()
        obstacle = None
        if kind=='door':
            links = (((2,0),(3,0),'door'),)
        elif kind in ('ladder','platform','transfer'):
            cells.remove((3,0))
            links = (((2,0),(4,0),'ladder' if kind=='ladder' else 'platform'),)
            if kind=='transfer':
                cells.remove((w,2))
                links += (((w,1),(w,3),'platform'), ((0,1),(1,1),'platform'))
        elif kind=='detour':
            cells.update({(2,1),(3,1)})
            obstacle=(2,0)
        elif kind=='bend':
            cells.update({(w-1,0),(w-1,1),(w-1,2)})
        if rng.getrandbits(1):
            cells.add((0,2))
        if split=='held':
            # 留出題會改變可走岔路，保留每局獨有的起終點相對距離及跨區斷點。
            fork=rng.randrange(4,h-1)
            cells.update({(w-1,fork),(w-2,fork),(w-2,fork+1),(w-1,fork+1)})
            if rng.getrandbits(1):
                cells.add((w-1,fork+2))
        if split=='held' and i==23:
            links += (((w,3),(w,4),'unknown'),)
        s = Scene(split,kind,rng.randrange(1<<30),frozenset(cells),(0,0),(w,h),links,obstacle,
                  2 if split=='held' and i==12 else -1,not any(k=='unknown' for _,_,k in links))
        out.append(s.transform(rng.randrange(100),rng.randrange(100),rng.choice([-1,1])))
    if len(set(s.geometry for s in out))!=len(out):
        raise ValueError('地圖模板重複')
    return out


@dataclass(frozen=True)
class Row:
    obs: tuple
    action: int
    control: str
    reward: float
    reason: str
    win: bool
    logp: float = 0.
    value: float = 0.

    # 只有由策略實際決定的時步參與學習。
    @property
    def active(self):
        return self.control=='policy'

    # 僅終點事件代表真正抵達。
    @property
    def success(self):
        return self.reason=='arrived'


# 只投影當下合法的相鄰邊。方向指示與鄰接遮罩在模擬及推論共用。
def features(obs):
    if len(obs)!=7 or any(type(x) is not int for x in obs):
        raise ValueError('走位欄位不完整')
    mask,hint,x,y,prev,blocked,ctl = obs
    if not (1<=mask<=511 and mask&1 and 0<=hint<=8 and mask&(1<<hint)
            and max(abs(x),abs(y))<=32 and 0<=prev<=8 and 0<=blocked<=20 and 0<=ctl<=4
            and ((ctl==0 and hint>0) or (ctl!=0 and mask==1 and hint==0))):
        raise ValueError('走位遮罩或權限無效')
    scale=max(abs(x),abs(y),1)
    return torch.tensor([[dx,dy,int(i==hint),int(i==prev),int(i==0),x/scale,y/scale,
                          (dx*x+dy*y)/(2*scale),blocked/20, int(bool(mask & (1<<i)))]
                         for i,(dx,dy) in enumerate(DIR)],dtype=torch.float32)


class Policy(nn.Module):
    # 每條鄰邊共用編碼，依當下可見邊聚合再更新單一路徑的短期記憶。
    def __init__(self):
        super().__init__()
        self.edge = nn.Sequential(nn.Linear(10,24),nn.Tanh())
        self.gru = nn.GRUCell(24,24)
        self.actor = nn.Linear(24,1)
        self.critic = nn.Linear(24,1)

    # 輸入一幀或一批獨立串流，回傳合法方向分數、狀態價值及記憶。
    def forward(self, x, h=None):
        z = self.edge(x)
        legal = x[...,9].bool()
        pooled = (z*legal.unsqueeze(-1)).sum(-2)/legal.sum(-1,keepdim=True)
        state = self.gru(pooled,h)
        logits = self.actor(z).squeeze(-1) + (z*state.unsqueeze(-2)).sum(-1)/math.sqrt(24)
        return logits.masked_fill(~legal,-1e9), self.critic(state).squeeze(-1), state


# 單步推論不建梯度。接管或非策略時清除記憶，不替操作器選動作。
@torch.no_grad()
def choose(net, obs, h=None, rng=None):
    x=features(obs)
    if obs[-1]:
        return 0,0.,0.,None
    if net is None:
        return obs[1],0.,0.,None
    scores,val,h=net(x,h)
    if not all(torch.isfinite(v).all() for v in (scores,val,h)):
        raise ValueError('非有限推論')
    a=int(scores.argmax() if rng is None else torch.multinomial(scores.softmax(-1),1,generator=rng))
    if not (obs[0] & 1<<a):
        raise ValueError('超出走位遮罩')
    return a,float(scores.log_softmax(-1)[a]),float(val),h


class World:
    # 每局重建可見歷史，組合有向端點，不把分離區域當成可直接穿越。
    def __init__(self, s):
        self.s=s
        self.pos=s.start
        self.seen={s.start}
        self.tick=self.blocked=self.previous=self.wait=0
        self.opened=set()
        self.reason=''
        self.known=None
        self.obstacle=s.obstacle
        self.route=None
        self.last=None
        self.supported=s.supported and len({a for a,_,_ in s.links})==len(s.links) and all(
            a in s.cells and b in s.cells and a!=b and (a[0]==b[0] or a[1]==b[1]) and
            k in ('door','ladder','platform') for a,b,k in s.links)
        if s.start not in s.cells or s.goal not in s.cells or s.start==s.goal:
            raise ValueError('無效起點或終點')

    # 靜態格與有向互動邊先分開。不可穿過已知障礙或斜切牆角。
    def edges(self,p):
        x,y=p
        free=lambda q:q in self.s.cells and q!=self.known
        for i,(dx,dy) in enumerate(DIR[1:],1):
            q=x+dx,y+dy
            if not free(q) or (dx and dy and not (free((x+dx,y)) and free((x,y+dy)))):
                continue
            if any((p,q)==(a,b) or (q,p)==(a,b) for a,b,_ in self.s.links):
                continue
            yield q,i,'policy'
        for a,b,k in self.s.links:
            if a==p and free(b):
                yield b,0,k

    # 用公開拓撲加已實際看見的動態障礙找下一條可達邊，無路時回傳空值。
    def next_edge(self):
        pending=deque([(self.pos,None)])
        seen={self.pos}
        while pending:
            p,first=pending.popleft()
            for edge in self.edges(p):
                q=edge[0]
                if q in seen:
                    continue
                if q==self.s.goal:
                    return first or edge
                seen.add(q)
                pending.append((q,first or edge))
        return None

    # 合成宿主只能在兩步之間移動阻擋，不能在同一觀察內改變合法遮罩。
    def set_obstacle(self, cell):
        if self.last is not None or self.reason or (cell is not None and (cell not in self.s.cells or cell==self.pos)):
            raise ValueError('無效的動態阻擋或更新時點')
        self.obstacle=cell

    # 只有相鄰可見障礙會改變路由。等待、倒數與門梯均先鎖走位。
    def observe(self):
        if self.reason:
            raise ValueError('終止後仍要求觀察')
        if self.last is not None:
            return self.last
        x,y=self.pos
        visible=lambda p:p is not None and max(abs(x-p[0]),abs(y-p[1]))<=1
        if visible(self.known) and self.known!=self.obstacle:
            self.known=None
            # 眼前阻擋已移走，不能把舊路況下的停滯算到重開的通路。
            self.blocked=0
        if visible(self.obstacle):
            self.known=self.obstacle
        edge=self.next_edge() if self.supported else None
        self.route=edge
        if not self.supported:
            control='unsupported'
        elif self.tick==self.s.manual:
            control='manual'
        elif edge is None:
            control='no_route'
        elif edge[2]=='door' and self.wait<60:
            control='wait'
        elif edge[2]=='policy' and self.blocked>=3:
            control='navigation'
        else:
            control=edge[2]
        self.control=control
        mask,hint,blocked=1,0,0
        if control=='policy':
            for _,i,k in self.edges(self.pos):
                if k=='policy':
                    mask |= 1<<i
            hint=edge[1]
            blocked=self.blocked
        code={'policy':0,'wait':1,'manual':4,'navigation':3}.get(control,2)
        self.last=(mask,hint,self.s.goal[0]-x,self.s.goal[1]-y,self.previous,blocked,code)
        return self.last

    # 只有實際移動才能取得去重進展，合法等待不計卡住。重複停滯後切給一次導航恢復。
    def step(self, action):
        obs=self.observe()
        if type(action) is not int or not 0<=action<=8 or not obs[0] & (1<<action):
            raise ValueError('越權方向')
        self.last=None
        control=self.control
        old=self.pos
        reward=0.
        if control in ('manual','unsupported','no_route'):
            self.reason=control
        elif control=='wait':
            self.wait+=1
        elif control in ('policy','navigation'):
            if control=='navigation':
                action=self.route[1]
            dx,dy=DIR[action]
            self.pos=old[0]+dx,old[1]+dy
            if control=='policy':
                reward=.15 if self.pos not in self.seen and action==obs[1] else (-.12 if action!=obs[1] else 0.)
        elif self.route[0]==self.obstacle:
            # 跨區前看不到遠端碰撞。執行器在落地前檢查，失敗時原地等待，不把出口資訊寫回觀察。
            control='blocked_exit'
        else:
            self.pos=self.route[0]
            self.opened.add((old,self.pos))
            if control=='door':
                self.wait=0
        self.previous=action
        self.blocked=min(20,self.blocked+1) if control=='policy' and self.pos==old else 0
        self.seen.add(self.pos)
        self.tick+=1
        if self.pos==self.s.goal:
            self.reason='arrived'
            reward+=1.
        elif not self.reason and self.tick>=TICKS:
            self.reason='timeout'
        return Row(obs,action,control,reward,self.reason,bool(self.s.seed%2))


# 只用本版網路新互動，不把固定導航或接管時的建議當成策略實採。
def rollout(scene, net, rng=None):
    world=World(scene)
    rows=[]
    h=None
    while not world.reason:
        obs=world.observe()
        a,lp,val,h=choose(net,obs,h,rng)
        row=world.step(a)
        if not row.active:
            lp=val=0.
            h=None
        rows.append(replace(row,logp=lp,value=val))
    return rows
