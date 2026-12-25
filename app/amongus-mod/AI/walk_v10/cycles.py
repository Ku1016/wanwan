"""FR-32　僅以連續實採辨認多格週期。已知死巷重入獨立累計，兩者互不截斷。"""
from walk_v4 import motion as m
from walk_v5.escape import destination


# 只列出有其他合法非死路可走時，眼前已確認的死路方向。
def avoidable(obs):
    moves=obs[0]&~1
    return moves&obs[7] if moves&~obs[7] else 0


class Trail:
    # 每局只保留同一目標的連續動作，長度不超過整局步數。
    def __init__(self):
        self.clear()
        self.skip=False

    # 丟棄上一個控制段的週期與計數位置，保留外部已完成的統計。
    def clear(self):
        self.steps=[]
        self.masks={}
        self.period=0
        self.counted=0

    # 在作決策之前核對位置和出口。新事件與非策略幀本身也不計入下一段。
    def before(self,obs,changed):
        p=obs[2:4]
        self.skip=bool(changed or obs[-1])
        if (self.skip or self.steps and self.steps[-1][1]!=p or self.masks.get(p,obs[0])!=obs[0]):
            self.clear()

    # 回傳剛完成兩輪的最短週期長度，忽略兩格折返及無其他合法選擇的路段。
    def repeat(self):
        steps=self.steps
        q=steps[-1][1]
        for n in range(2,len(steps)//2+1):
            if steps[-n][0]!=q or steps[-2*n][0]!=q or steps[-2*n:-n]!=steps[-n:]:
                continue
            cycle=steps[-n:]
            if len({p for p,_,_ in cycle})>=3 and any((mask>>1).bit_count()>1 for _,_,mask in cycle):
                return n
        return 0

    # 只記已消費的動作。旋轉後的相同視窗必須再走完整一輪才可累計。
    def advance(self,obs,action):
        if self.skip or not action:
            self.clear()
            return 0
        p=obs[2:4]
        self.masks[p]=obs[0]
        self.steps.append((p,destination(p,action),obs[0]))
        self.period=self.repeat()
        if self.period and len(self.steps)-self.counted>=self.period:
            self.counted=len(self.steps)
            return 1
        return 0


# 事後逐步核算，不把死路當成週期切點，也不把停步或被迫返回當成重入。
def counts(rows):
    trail=Trail()
    multi=reentry=0
    for obs,action,changed in rows:
        trail.before(obs,changed)
        if not trail.skip and action:
            if not obs[0]&(1<<action):
                raise ValueError('實採方向不合法')
            reentry+=int(bool(avoidable(obs)&(1<<action)))
        multi+=trail.advance(obs,action)
    return dict(multi=multi,multi_games=int(multi>0),reentry=reentry,reentry_games=int(reentry>0))


# 由起點還原每步行動之前的已知事件，避免用下一幀才發現的死路評分。
def replay(c,episode):
    world=m.World(c)
    for row in episode.rows:
        obs=world.observe_local()
        changed=world.event
        actual,_=world.advance(0 if obs[-1]==3 else row.action)
        if obs!=row.obs or (actual.control,actual.action)!=(row.control,row.action):
            raise ValueError('週期重演不符')
        yield obs,row.action,changed
    if not world.reason:
        raise ValueError('週期重演未到終局')
