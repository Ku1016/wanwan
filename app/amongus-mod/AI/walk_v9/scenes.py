"""FR-32　長軸 45 至 50 格，同側兩次迂迴和中間可換邊的雙環。"""
from dataclasses import replace
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build,source,span
from walk_v8.scenes import coordinates

PARTS={'demo':(0,12,1882),'dev':(12,18,2882),'regression':(30,18,3882),
       'smoke':(48,6,4882),'held':(54,96,None)}
NEW=('detour','transfer')


# 等門保留六十步，自測額外保留三步插停。跨區圖的梯子在末端折彎之後。
def sizes():
    pool=sorted(((a,b) for b in range(45,51) for a in range(25)),key=sum)
    doors,pool=pool[:25],pool[25:]
    bends=[p for p in pool if p[0]>=12][:25]
    rest=[p for p in pool if p not in bends]
    rng=random.Random(882)
    for part in (doors,bends,rest):
        rng.shuffle(part)
    # 第九組固定為自測，給它最短的等門路線。
    i=doors.index((0,45))
    doors[i],doors[-9]=doors[-9],doors[i]
    return tuple({'door':doors,'bend':bends}.get(family,rest).pop() for family in FAMILIES*25)


SIZES=sizes()


# 兩次同側繞行必須在中間回主廊，雙環則能在三條直向通路間轉換上下臂。
def channel(kind):
    if kind=='detour':
        return ({(x,y) for x in (16,20,24,28) for y in range(3)}
                |{(i+j,2) for i in (16,24) for j in range(5)}
                |{(x,0) for x in range(20,25)})
    if kind=='transfer':
        return ({(x,y) for x in (16,22,28) for y in range(-2,3)}
                |{(x,y) for x in range(16,29) for y in (-2,2)})
    raise ValueError('不支援的結構')


# 比對完整中段，不以族名、尺寸或隨機種子替代結構證據。
def section(c):
    point=coordinates(c)
    return {(i,j) for i in range(16,29) for j in range(-3,4) if point(i,j) in c.cells}


# 只替換原本的直線格，保留前端退回、動態事件、末端彎道及有向操作。
def reshape(c):
    if section(c)!={(i,0) for i in range(16,29)}:
        raise ValueError('中段不是完整直線')
    point=coordinates(c)
    cells=c.cells-{point(i,0) for i in range(16,29)}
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
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>50 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            if novel(c)!=(split=='held' and c.family in NEW):
                raise ValueError('結構跨切分或不完整')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output
