"""FR-32　每張格圖依端點位移分組，動態事件早於最早可能碰撞的時間。"""
from dataclasses import dataclass
from functools import lru_cache
import random
from policy_v1.schema import digest

PARTS={'demo':(0,12,1877),'dev':(12,18,2877),'regression':(30,18,3877),
       'smoke':(48,6,4877),'held':(54,96,None)}
FAMILIES=('detour','dead','moving','escape','door','bend')


# 從互斥尺寸中分派六族，先把最短的 25 對保留給需要等 60 步的門。
def sizes():
    pool=sorted(((a,b) for b in range(12,33) for a in range(12,b+1)),key=sum)
    doors,others=pool[:25],pool[25:150]
    rng=random.Random(877)
    rng.shuffle(others)
    rng.shuffle(doors)
    return tuple((doors if i%6==4 else others).pop() for i in range(150))


SIZES=sizes()


@dataclass(frozen=True)
class Scene:
    split: str
    family: str
    seed: int
    cells: frozenset
    start: tuple
    goal: tuple
    links: tuple=()
    obstacle: tuple|None=None
    manual: int=-1
    supported: bool=True
    schedule: tuple=()

    # 去掉鏡像與平移，回傳可直接比較的靜態路網。
    @property
    def geometry(self):
        # 回傳相對起點的座標，兩軸依終點方向歸一。
        def relative(p):
            return tuple((x-a)*(1 if b>a else -1) for x,a,b in zip(p,self.start,self.goal,strict=True))
        return (tuple(sorted(map(relative,self.cells))),relative(self.goal),
                tuple((relative(a),relative(b),k) for a,b,k in self.links))


# 回傳不依賴人為切分名稱的完整局來源。
def source(c):
    return digest((c.geometry,c.start,c.goal,c.family,c.seed,c.manual,c.supported,c.obstacle,c.schedule))


# 回傳對旋轉、平移、翻轉皆不敏感的端點距離。
def span(c):
    return tuple(sorted(abs(x-y) for x,y in zip(c.start,c.goal,strict=True)))


# 各族共同路段只往內伸展。阻擋出現時有旁路，繞回族須先退數格才能繞行。
def _make(split,i,rng):
    slot=PARTS[split][0]+i
    h,w=SIZES[slot]
    kind=FAMILIES[slot%6]
    if kind=='bend' and split=='held':
        kind='transfer'
    cells={(x,0) for x in range(w+1)}|{(w,y) for y in range(h+1)}
    links=[]
    events=[]
    block=rng.randrange(6,9)
    depth=rng.choice((2,3))
    if kind in ('moving','escape','transfer','detour'):
        left=block-(1 if kind=='moving' else rng.randrange(3,5))
        right=block+2
        cells.update((x,depth) for x in range(left,right+1))
        cells.update((x,y) for x in (left,right) for y in range(1,depth))
        if kind=='detour':
            cells.remove((block,0))
        else:
            events=[(rng.randrange(1,4),(block,0)),(rng.randrange(18,27),None)]
    if kind=='door':
        links.append(((4,0),(5,0),'door'))
    if kind in ('bend','transfer'):
        # 未見組合把回退、彎道及跨區放在同一局。
        y=rng.randrange(4,7)
        cells.remove((w,y))
        cells.update((w-2,t) for t in range(y-2,y+3))
        cells.update(((w-1,y-2),(w-1,y+2)))
        if kind=='transfer':
            cells.remove((w,h-2))
            links.append(((w,h-3),(w,h-1),'ladder'))
    if kind=='dead':
        # 轉彎以前多條看似靠近目標的短岔路，進去後只能退回原格。
        for x in (2,5,8):
            cells.add((x,1))
        cells.update((w-1,y) for y in (3,6,9))
    y=h-1 if kind=='transfer' else rng.randrange(h-2,h)
    cells.add((w-1,y))
    manual=2 if split=='held' and i%24==1 else -1
    supported=not (split=='held' and i%24==22)
    if not supported:
        links.append(((w,h-1),(w,h),'unknown'))
    ox,oy=rng.randrange(100),rng.randrange(100)
    sx,sy=rng.choice((-1,1)),rng.choice((-1,1))
    swap=rng.choice((False,True))

    # 所有靜態點、跨區邊和事件共用同一座標變換。
    def move(p):
        x,y=p[::-1] if swap else p
        return ox+sx*x,oy+sy*y

    return Scene(split,kind,rng.getrandbits(53),frozenset(map(move,cells)),move((0,0)),move((w,h)),
                 tuple((move(a),move(b),k) for a,b,k in links),manual=manual,supported=supported,
                 schedule=tuple((t,move(p) if p else None) for t,p in events))


# 只接受固定切分或四組獨立的正式種子，回傳有序整局。
def batch(split,seeds=None):
    if split not in PARTS:
        raise ValueError('切分不存在')
    _,n,seed=PARTS[split]
    if split=='held':
        if (not isinstance(seeds,(list,tuple)) or len(seeds)!=4 or
                any(type(x) is not int or not 0<=x<2**53 for x in seeds) or len(set(seeds))!=4):
            raise ValueError('需要四組獨立封存種子')
        streams=list(map(random.Random,seeds))
    elif seeds is None:
        streams=[random.Random(seed)]
    else:
        raise ValueError('禁止更換固定題種子')
    return tuple(_make(split,i,streams[i//24]) for i in range(n))


# 僅快取不可變的固定題，回傳指定切分。
@lru_cache(maxsize=4)
def fixed(split):
    return batch(split)


# 回傳不含驗收題的資料集。
def public():
    return {key:fixed(key) for key in PARTS if key!='held'}


# 逐張確認來源、幾何及同一座標契約，回傳分批的來源指紋。
def audit(groups,seeds=None):
    expected=public()
    if seeds is not None:
        expected['held']=batch('held',seeds)
    if groups!=expected:
        raise ValueError('切分或來源變更')
    result={}
    seen,geometry,spans=set(),set(),set()
    for split,cases in groups.items():
        result[split]=[]
        for c in cases:
            key=source(c)
            size=span(c)
            if (key in seen or size in spans or c.geometry in geometry or size[0]<12 or
                    any(max(abs(x-g) for x,g in zip(p,c.goal,strict=True))>32 for p in c.cells)):
                raise ValueError('重用來源或格圖超界')
            seen.add(key)
            spans.add(size)
            geometry.add(c.geometry)
            result[split].append(key)
    return result
