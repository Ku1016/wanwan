"""FR-32　新位移、兩種未見的中段結構和原始來源檢查。"""
from dataclasses import replace
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build,source,span

PARTS={'demo':(0,12,1881),'dev':(12,18,2881),'regression':(30,18,3881),
       'smoke':(48,6,4881),'held':(54,96,None)}
NEW=('detour','transfer')


# 從八至十期沒用過的無序位移取最短 150 組，預留等門與複合岔路的步數。
def sizes():
    pool=sorted(((a,b) for b in range(33,45) for a in range(b+1)
                 if (a<=4 or a>=30) and b<=38 or b>=39 and a>=28),key=sum)[:150]
    groups=dict(door=pool[:25],bend=pool[30:55],detour=pool[55:80],escape=pool[80:105],
                dead=pool[25:30]+pool[105:125],moving=pool[125:])
    rng=random.Random(881)
    for group in groups.values():
        rng.shuffle(group)
    return tuple(groups[name].pop() for name in FAMILIES*25)


SIZES=sizes()


# 由起點唯一相鄰格與終點解出旋轉、鏡像後的本地座標函式。
def coordinates(c):
    x,y=c.start
    (axis,)=[(a,b) for a,b in ((1,0),(-1,0),(0,1),(0,-1)) if (x+a,y+b) in c.cells]
    dx,dy=axis
    gx,gy=c.goal[0]-x,c.goal[1]-y
    sign=1 if dx*gy-dy*gx>0 else -1

    # 轉換本地的前進與側向距離，回傳此張地圖中的格點。
    def point(i,j):
        return x+i*dx-j*dy*sign,y+i*dy+j*dx*sign

    return point


# 以長廊中段為界，定義兩次反向偏移或兩條長度不同的可通行旁路。
def channel(kind):
    if kind=='detour':
        return ({(16,y) for y in range(3)}|{(x,2) for x in range(16,21)}
                |{(20,y) for y in range(-2,3)}|{(x,-2) for x in range(20,25)}
                |{(24,y) for y in range(-2,1)})
    if kind=='transfer':
        return ({(x,y) for x in (16,22) for y in range(-3,3)}
                |{(x,y) for x in range(16,23) for y in (-3,2)}
                |{(23,0),(24,0)})
    raise ValueError('不支援的結構')


# 比對完整中段，不以族名、尺寸或隨機種子替代結構證據。
def section(c):
    point=coordinates(c)
    return {(i,j) for i in range(16,25) for j in range(-3,4) if point(i,j) in c.cells}


# 只替換原本的直線格，保留前端退回、動態事件、末端彎道及有向操作。
def reshape(c):
    if section(c)!={(i,0) for i in range(16,25)}:
        raise ValueError('中段不是完整直線')
    point=coordinates(c)
    cells=c.cells-{point(i,0) for i in range(16,25)}
    return replace(c,cells=cells|{point(i,j) for i,j in channel(c.family)})


# 判斷必經區域的實際通道是否符合完整的新結構。
def novel(c):
    return c.family in NEW and section(c)==channel(c.family)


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
        scene=build(split,family,SIZES[start+i],streams[i//24],
                           manual=held and i%24==1,unsupported=held and i%24==22)
        cases.append(reshape(scene) if held and family in NEW else scene)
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
    spans=set()
    geometry=set()
    origins=set()
    output={}
    for split,cases in groups.items():
        output[split]=[]
        for c in cases:
            a,b=span(c)
            key=source(c)
            if ((a,b) in spans or (a,b) not in SIZES or c.geometry in geometry or key in origins
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>44 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            if novel(c)!=(split=='held' and c.family in NEW):
                raise ValueError('結構跨切分或不完整')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output
