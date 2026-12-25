"""FR-32、D-13　只從已走過的方向提供證據，學習層不得看到教師或事後診斷。"""
from collections import Counter, deque
from dataclasses import replace
import copy
from time import perf_counter_ns

import torch
from torch import nn
from walk_v4 import motion as m

WIDTH=3
WINDOW=12
RECOVERY=10


# 由目前到終點的相對位移扣掉一步，回傳下一格的相對座標。
def destination(p,a):
    dx,dy=m.DIR[a]
    return p[0]-dx,p[1]-dy


class History:
    # 建立只屬於一個控制段的局部計數與固定長度視窗。
    def __init__(self):
        self.visits=Counter()
        self.edges=Counter()
        self.tail=deque(maxlen=WINDOW)
        self.armed=0
        self.event=None

    # 只查決策前的歷史，回傳九個方向的回頭、重踏有向邊及多次造訪事實。
    def before(self,obs,changed):
        self.event=(obs[0],obs[2:]) if changed else None
        if changed or obs[-1]:
            self.visits.clear()
            self.edges.clear()
            self.tail.clear()
            self.armed=0
        if not self.armed or (obs[0]>>1).bit_count()<2:
            return None
        p=obs[2:4]
        rows=[[0.,0.,0.]]
        for a in range(1,9):
            q=destination(p,a)
            rows.append([q==self.tail[-1][0],self.edges[p,q]>0,self.visits[q]>1])
        return torch.tensor(rows,dtype=torch.float32)

    # 只在消費動作後更新。路況不變且連續兩圈的證據最早從下一步起有效。
    def advance(self,obs,action):
        # 與事後診斷一致，出現新資訊的那一幀也不納入下次兩圈的證據。
        event=self.event
        self.event=None
        if obs[-1] or event==(obs[0],obs[2:]):
            return
        p=obs[2:4]
        q=destination(p,action)
        if not self.visits:
            self.visits[p]=1
        if action==0:
            self.tail.clear()
            self.armed=0
            return
        self.armed=max(0,self.armed-1) if self.visits[q] else 0
        self.edges[p,q]+=1
        self.visits[q]+=1
        self.tail.append((p,q,obs[0]))
        tail=list(self.tail)
        for n in range(2,len(tail)//2+1):
            if tail[-n][0]==q and tail[-2*n:-n]==tail[-n:]:
                self.armed=RECOVERY
                break


# 在移動條件分布上調整相對分數，保留停留機率與所有禁行方向。
def correct(z,phi,weight):
    if phi is None:
        return z
    moves=z[...,1:]
    delta=(phi[...,1:,:]@weight).masked_fill(moves<=-1e8,0.)
    shift=(moves+delta).logsumexp(-1,keepdim=True)-moves.logsumexp(-1,keepdim=True)
    corrected=torch.where(moves<=-1e8,moves,moves+delta-shift)
    return torch.cat((z[...,:1],corrected),dim=-1)


class Adapter(nn.Module):
    # 複製並凍結同一父代。零向量不抽亂數，在有證據時仍有可學梯度。
    def __init__(self,parent):
        super().__init__()
        self.base=copy.deepcopy(parent).eval().requires_grad_(False)
        self.weight=nn.Parameter(torch.zeros(WIDTH))

    # 只接收局部特徵及事前證據，回傳修正分數、原價值與下一步記憶。
    def forward(self,x,h,phi):
        z,v,h=self.base(x,h)
        return correct(z,phi,self.weight),v,h


# 重演實採而不推論，每一格特徵先建好才取當步動作。回傳按步號排列的前綴。
def prefixes(scene,episode):
    world=m.World(scene)
    history=History()
    states=[]
    for r in episode.rows:
        obs=world.observe_local()
        if obs!=r.obs:
            raise ValueError('重建的局部觀察不符')
        states.append(history.before(obs,world.event))
        actual,_=world.advance(0 if obs[-1]==3 else r.action)
        if (actual.action,actual.control,actual.reason)!=(r.action,r.control,r.reason):
            raise ValueError('控制、動作或終局不符')
        history.advance(obs,actual.action)
    if not world.reason:
        raise ValueError('未走到終局')
    return states


# 使用當下網路回傳唯一合法首選、機率、價值與記憶，不以導航替代錯誤分數。
@torch.no_grad()
def choose(net,obs,h,phi):
    if obs[-1]:
        return 0,0.,0.,None
    z,v,h=net(m.features(obs),h,phi)
    if not all(t.isfinite().all() for t in (z,v,h)):
        raise ValueError('脫困策略非有限')
    a=int(z.argmax())
    if not obs[0]&(1<<a):
        raise ValueError('策略越權')
    return a,float(z.log_softmax(-1)[a]),float(v),h


# 從起點獨自決策，再交由第七期修正版的動作重演計分，回傳同格式的完整局。
@torch.no_grad()
def rollout(scene,net,latency=None):
    if not isinstance(net,Adapter):
        return m.play(scene,net)
    world=m.World(scene)
    history=History()
    h=None
    actions=[]
    predictions=[]
    while not world.reason:
        obs=world.observe_local()
        start=perf_counter_ns()
        phi=history.before(obs,world.event)
        a,lp,v,h=choose(net,obs,h,phi)
        row,_=world.advance(a)
        history.advance(obs,row.action)
        if latency is not None and phi is not None:
            latency.append((perf_counter_ns()-start)/1e6)
        actions.append(row.action)
        predictions.append((lp,v))
    result=m.play(scene,actions=actions)
    return replace(result,rows=tuple(replace(r,logp=p,value=v)
                                    for r,(p,v) in zip(result.rows,predictions,strict=True)))
