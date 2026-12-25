"""FR-32　固定 PPO 父代、相同互動批與等量教師校正，只比較抽樣分布。"""
from collections import Counter
import math
import random
import torch

from walk_v2 import motion as m, training as old
from . import scenes as s, diagnose as d

SET=dict(init=876,parent_seed=5876,branch_seed=6876,draw_seed=7876,draws=128,
         focus_weight=16,correction=.75,bc=6,bc_lr=.012,epochs=2,lr=.002,kl=.05,
         ppo={k:old.SET[k] for k in ('clip','gamma','gae','norm')})


class Drift(ValueError):
    """任何超限都立即停止整次試驗，不改參數或選擇另一輪。"""


# 新互動只接受可重建開發局；使用明確 CPU 抽樣器，不消耗保留種子。
def collect(net,seed):
    gen=torch.Generator().manual_seed(seed)
    return tuple(d.play(s.trainable(scene,'dev'),net,gen) for scene in s.fixed('dev'))


# 在真正更新前重新由固定來源驗證整批；不能靠替換來源標記把回歸或驗收帶進來。
def verify_batch(episodes,demo):
    expected=s.fixed('demo' if demo else 'dev')
    if len(episodes)!=len(expected):
        raise ValueError('學習批數量錯誤')
    for scene,e in zip(expected,episodes,strict=True):
        if e.origin!=s.source(scene):
            raise ValueError('學習來源錯誤')
        replay=d.play(scene) if demo else d.play(scene,actions=[r.action for r in e.rows])
        if (e.tags!=replay.tags or len(e.rows)!=len(replay.rows) or
                any((a.obs,a.control,a.reward,a.reason,a.action)!=(b.obs,b.control,b.reward,b.reason,b.action)
                    or not math.isfinite(a.logp) or not math.isfinite(a.value)
                    for a,b in zip(e.rows,replay.rows,strict=True))):
            raise ValueError('學習軌跡或診斷無法重演')


# 校正樣本用相同亂數與數量。一半保留原本分布，另一半只改變已核實失誤的相對抽中機率。
def draw(episodes,focus):
    indices=[]
    weights=[]
    for i,e in enumerate(episodes):
        errors=set(e.errors)
        for j,row in enumerate(e.rows):
            if row.active:
                indices.append((i,j))
                weights.append(SET['focus_weight'] if focus and j in errors else 1)
    if not indices:
        raise ValueError('沒有合法步')
    rng=random.Random(SET['draw_seed'])
    n=SET['draws']//2
    return rng.choices(indices,k=n)+rng.choices(indices,weights=weights,k=SET['draws']-n)


# 對採樣步重演同一策略段的前綴，教師只給當下合法鄰邊。非策略步兩側的記憶不相連。
def objective(net,episodes,indices):
    if len(indices)!=SET['draws']:
        raise ValueError('校正量不同')
    counts=Counter(indices)
    corrections=[]
    for i,e in enumerate(episodes):
        h=None
        for j,row in enumerate(e.rows):
            if not row.active:
                h=None
                continue
            logits,_,h=net(m.features(row.obs),h)
            n=counts.pop((i,j),0)
            if n:
                corrections.append(-logits.log_softmax(-1)[row.obs[1]]*n)
    if counts or not corrections:
        raise ValueError('校正樣本越界或非策略步')
    ppo=old.loss(net,[e.rows for e in episodes])
    return ppo+SET['correction']*torch.stack(corrections).sum()/len(indices)


# 每一筆合法分布都在相同可見歷史比較，不使單點過量變動被平均沖淡。
def kl(anchor,net,episodes):
    values=[old.shadow(e.rows,anchor,net) for e in episodes]
    if not any(v['decisions'] for v in values):
        raise ValueError('沒有可比對的合法分布')
    return max(v['kl'] for v in values)


# 每一步更新後立即檢查，超限前不進下一步。
def limited(count,step,measure):
    history=[]
    for _ in range(count):
        loss=step()
        drift=measure()
        if not math.isfinite(drift) or not 0<=drift<=SET['kl']:
            raise Drift('合法分布 KL 超限')
        history.append(dict(loss=loss,kl=drift))
    return history


# 單一教師或當前策略的梯度步。兩個子分支使用同一函式、優化器狀態及損失係數。
def update(net,opt,episodes,indices=None,*,demo=False):
    verify_batch(episodes,demo)
    if indices is None:
        return old.update(net,opt,[e.rows for e in episodes],imitation=demo)
    opt.zero_grad(set_to_none=True)
    loss=objective(net,episodes,indices)
    if not torch.isfinite(loss):
        raise ValueError('非有限校正損失')
    loss.backward()
    torch.nn.utils.clip_grad_norm_(net.parameters(),SET['ppo']['norm'],error_if_nonfinite=True)
    opt.step()
    if not all(p.isfinite().all() for p in net.parameters()):
        raise ValueError('更新後張量無效')
    return float(loss.detach())


# 保存完整合成輸入、實採、診斷、機率與價值，非策略控制即為分段邊界。
def trace(episodes,net,seed):
    result=old.traces(s.fixed('dev'),[e.rows for e in episodes],net,seed)
    for game,e,scene in zip(result['games'],episodes,s.fixed('dev'),strict=True):
        game['source']=s.source(scene)
        game['tags']=list(e.tags)
        game['errors']=list(e.errors)
    return result
