"""FR-32　用歷次程式的尺寸約束分配 150 對新端點，不讀過往試題。"""
from functools import lru_cache
import random

from walk_v4.scenes import Scene, SIZES as PREVIOUS, source, span

PARTS={'demo':(0,12,1878),'dev':(12,18,2878),'regression':(30,18,3878),
       'smoke':(48,6,4878),'held':(54,96,None)}
FAMILIES=('detour','dead','moving','escape','door','bend')


# 固定分配每族 25 局。前三期都不會用到這些無序位移。
def sizes():
    rng=random.Random(878)
    large=[(a,b) for a in range(12,33) for b in range(a,33) if (a,b) not in PREVIOUS]
    narrow=[(a,b) for a in range(3) for b in range(12,33)]
    medium=[(a,b) for a in range(4,12) for b in range(30,33)]
    rng.shuffle(large)
    rng.shuffle(narrow)
    medium.append(large.pop())
    rng.shuffle(medium)
    pool={'moving':medium,'door':narrow,'dead':narrow}
    return tuple(pool.get(family,large).pop() for family in FAMILIES*25)


SIZES=sizes()


# 先建正向地圖，再一致地轉置、翻轉和平移所有端點、岔路及外生事件。
def build(split,family,size,rng,*,manual=False,unsupported=False):
    h,w=size
    cells={(x,0) for x in range(w+1)}|{(w,y) for y in range(h+1)}
    links=[]
    schedule=[]
    if family in ('dead','door'):
        # 窄圖的支路一律從水平主廊往外長，不依賴垂直主廊的高度。
        for x in ((2,6,9) if family=='dead' else (2,)):
            side=rng.choice((-1,1))
            cells.update((x,side*j) for j in range(1,rng.randrange(2,4)))
        if family=='door':
            links.append(((4,0),(5,0),'door'))
    if family in ('detour','escape','moving','transfer'):
        block=rng.randrange(7,10)
        depth=rng.choice((2,3))
        left=block-(1 if family=='moving' else rng.choice((4,5)))
        right=block+2
        cells.update((x,depth) for x in range(left,right+1))
        cells.update((x,y) for x in (left,right) for y in range(1,depth))
        if family=='detour':
            cells.remove((block,0))
        else:
            schedule=[(rng.randrange(1,4),(block,0)),(rng.randrange(22,30),None)]
    if family in ('bend','transfer'):
        y=rng.randrange(5,8)
        cells.remove((w,y))
        cells.update((w-2,j) for j in range(y-2,y+3))
        cells.update(((w-1,y-2),(w-1,y+2)))
        if family=='transfer':
            cells.remove((w,h-2))
            links.append(((w,h-3),(w,h-1),'ladder'))
    if unsupported:
        links.append(((w-1,0),(w,0),'unknown'))
    ox,oy=rng.randrange(100),rng.randrange(100)
    sx,sy=rng.choice((-1,1)),rng.choice((-1,1))
    swap=rng.choice((False,True))

    # 回傳本局共用座標系中的單一格點。
    def move(p):
        x,y=p[::-1] if swap else p
        return ox+sx*x,oy+sy*y

    return Scene(split,family,rng.getrandbits(53),frozenset(map(move,cells)),move((0,0)),move((w,h)),
                 tuple((move(a),move(b),k) for a,b,k in links),manual=2 if manual else -1,
                 supported=not unsupported,schedule=tuple((t,move(p) if p else None) for t,p in schedule))


# 只按預先登記的順序組局，正式題限四個凍結後取得的種子。
def batch(split,seeds=None):
    if split not in PARTS:
        raise ValueError('未知批次')
    start,count,seed=PARTS[split]
    held=split=='held'
    if held:
        if (type(seeds) not in (list,tuple) or len(seeds)!=4 or
                any(type(n) is not int or not 0<=n<2**53 for n in seeds) or len(set(seeds))!=4):
            raise ValueError('正式批種子無效')
        streams=[random.Random(n) for n in seeds]
    elif seeds is None:
        streams=[random.Random(seed)]
    else:
        raise ValueError('固定切分不可換種子')
    cases=[]
    for i in range(count):
        family=FAMILIES[i%6]
        if held and family=='bend':
            family='transfer'
        cases.append(build(split,family,SIZES[start+i],streams[i//24],
                           manual=held and i%24==1,unsupported=held and i%24==22))
    return tuple(cases)


# 快取可訓練或無更新檢查的四個固定切分，不允許取得正式題。
@lru_cache(maxsize=4)
def fixed(split):
    return batch(split)


# 回傳不含正式題的全部公開切分。
def public():
    return {k:fixed(k) for k in PARTS if k!='held'}


# 校驗批次、正規幾何、範圍與來源，並回傳按原始順序排列的指紋。
def audit(groups,seeds=None):
    expected=public()
    if seeds is not None:
        expected['held']=batch('held',seeds)
    if groups!=expected:
        raise ValueError('來源或順序不符')
    spans=set(PREVIOUS)
    geometry=set()
    origins=set()
    output={}
    for split,cases in groups.items():
        output[split]=[]
        for c in cases:
            a,b=span(c)
            key=source(c)
            if ((a,b) in spans or b<12 or (3<=a<=11 and b<30) or c.geometry in geometry or key in origins
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>32 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output
