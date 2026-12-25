"""FR-32、D-13　以連續、可重播的合成控制段找出有替代步的停滯和重複閉環。"""
from dataclasses import dataclass,replace
from walk_v2 import motion as m
from .scenes import source

RULES=dict(stalls=3,loop_min=2,loop_max=6,progress=.15,arrival=1.,penalty=-.12)


@dataclass(frozen=True)
class Episode:
    rows: tuple
    tags: tuple
    origin: str

    # 只回傳已確認且不重疊的策略錯誤索引。
    @property
    def errors(self):
        return tuple(i for i,t in enumerate(self.tags) if t in ('stall','loop'))


# 相同位置、可走集合、路點和已知阻擋才可比較。上次動作及累積停滯是結果，不能用來區分場景。
def _diagnose(rows,facts,alternatives,origin):
    tags=[]
    start=0
    for i,row in enumerate(rows):
        if not row.active:
            tags.append(row.control)
            start=i+1
            continue
        tags.append('progress' if row.reward>0 else 'pause' if row.action==0 else 'unknown')
        end=i+1
        wrong=None
        if (end-start>=RULES['stalls'] and alternatives[i] and
                all(rows[j].action==0 and facts[j]==facts[i] for j in range(end-RULES['stalls'],end))):
            wrong=i
            tags[end-RULES['stalls']:i]=['before_stall']*(RULES['stalls']-1)
            tags[i]='stall'
        else:
            for length in range(RULES['loop_min'],RULES['loop_max']+1):
                mid=end-length
                first=mid-length
                if first<start:
                    break
                # 第二圈的可見狀態與動作要完整重複，實際終點回到原處，途中不能新發現障礙。
                if (facts[first:mid]!=facts[mid:end] or
                        any(rows[j].action!=rows[j-length].action or rows[j].reward>0 for j in range(mid,end)) or
                        any(facts[j][-1]!=facts[first][-1] for j in range(first,end))):
                    continue
                dx,dy=m.DIR[row.action]
                if (row.obs[2]-dx,row.obs[3]-dy)!=rows[mid].obs[2:4]:
                    continue
                wrong=next((j for j in range(mid,end) if alternatives[j] and rows[j].action!=0),None)
                if wrong is not None:
                    tags[wrong]='loop'
                    break
        if wrong is not None:
            rows[wrong]=replace(rows[wrong],reward=RULES['penalty'])
            start=end
    return Episode(tuple(rows),tuple(tags),origin)


# 從起點互動或重播完整實採，完全覆寫舊走位獎勵。替代步只用當幀 BFS 已核實的可走第一條邊。
def play(scene,net=None,rng=None,*,actions=None):
    if actions is not None and (net is not None or rng is not None):
        raise ValueError('回放不可混入推論')
    world=m.World(scene)
    rows,facts,alternatives=[],[],[]
    h=None
    while not world.reason:
        obs=world.observe()
        if actions is None:
            a,lp,val,h=m.choose(net,obs,h,rng)
        else:
            if len(rows)>=len(actions):
                raise ValueError('回放在終止前截斷')
            original=actions[len(rows)]
            if type(original) is not int or not 0<=original<=8:
                raise ValueError('方向欄錯誤')
            a=0 if obs[-1]==3 else original
            lp=val=0.
        facts.append((obs[:4],world.known))
        x,y=world.pos
        dx,dy=m.DIR[obs[1]]
        alternative=(x+dx,y+dy)
        alternatives.append(obs[-1]==0 and a!=obs[1] and obs[1]!=0 and bool(obs[0] & (1<<obs[1]))
                            and world.route==(alternative,obs[1],'policy') and alternative!=world.known)
        dx,dy=m.DIR[a]
        fresh=(x+dx,y+dy) not in world.seen
        row=world.step(a)
        if actions is not None and row.action!=original:
            raise ValueError('實採與操作器不符')
        if not row.active:
            h=None
            lp=val=0.
        reward=RULES['progress'] if row.active and fresh and a==obs[1] else 0.
        if row.success:
            reward+=RULES['arrival']
        rows.append(replace(row,logp=lp,value=val,reward=reward))
    if actions is not None and len(rows)!=len(actions):
        raise ValueError('終止後仍有動作')
    return _diagnose(rows,facts,alternatives,source(scene))
