"""FR-32　僅從未用過的端點位移建立全新六族路網。"""
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build,source,span
from walk_v8.scenes import coordinates
from walk_v10.scenes import SIZES as USED,NEW,reshape,novel

PARTS={'demo':(0,12,1884),'dev':(12,18,2884),'regression':(30,18,3884),
       'smoke':(48,6,4884),'held':(54,96,None)}


# 等門保留六十步，自測額外保留三步插停。跨區圖的梯子在末端折彎之後。
def sizes():
    doors=[(a,b) for a in range(2) for b in range(5,12)]
    doors+=[(2,11),(3,11),(3,30),(3,31),(3,32)]
    doors+=[(a,b) for a in range(3) for b in range(39,45) if (a,b) not in USED]
    pool=sorted(((a,b) for b in range(56,61) for a in range(25)),key=sum)
    bends=[p for p in pool if p[0]>=12][:25]
    rest=[p for p in pool if p not in bends]
    rng=random.Random(884)
    for part in (doors,bends,rest):
        rng.shuffle(part)
    if len(doors)!=25 or max(map(sum,doors))+63>=112:
        raise ValueError('等門路線的長度或數量不符')
    return tuple({'door':doors,'bend':bends}.get(family,rest).pop() for family in FAMILIES*25)


SIZES=sizes()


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
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>60 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            if novel(c)!=(split=='held' and c.family in NEW):
                raise ValueError('結構跨切分或不完整')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output
