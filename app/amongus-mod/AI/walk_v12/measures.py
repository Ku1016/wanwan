"""FR-32　在舊多格口徑內細分三格四步。停步和額外路程比較維持同一算法。"""
from walk_v10 import cycles as prior
from walk_v11.measures import account,efficiency as paired


# 使用原計數器的完整週期及去重結果。只在實際新增的一輪上判定三格四步。
def cycles(rows):
    rows=tuple(rows)
    trail=prior.Trail()
    trio=0
    for obs,a,changed in rows:
        trail.before(obs,changed)
        if trail.advance(obs,a) and trail.period==4 and len({p for p,_,_ in trail.steps[-4:]})==3:
            trio+=1
    result=prior.counts(rows)
    if trio>result['multi']:
        raise ValueError('三格計數超過多格總數')
    other=result['multi']-trio
    return dict(**result,trio=trio,trio_games=int(trio>0),other_multi=other,other_games=int(other>0))


# 把共同局的前版與候選交給原配對公式，所有非共同局仍記錄獨有成功數。
def efficiency(details):
    return paired([dict(fixed=row['fixed'],v10_child=row['v11_child'],v11_child=row['v12_child'])
                   for row in details])
