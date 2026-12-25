"""FR-32　沿用六族造圖方式，起終點長軸與過去各批分離。"""
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build,source,span

PARTS={'demo':(0,12,1879),'dev':(12,18,2879),'regression':(30,18,3879),
       'smoke':(48,6,4879),'held':(54,96,None)}


# 門的起終點距離最多 44 步，複合圖保留完整彎道與梯子空間。
def sizes():
    pool=sorted(((a,b) for a in range(5,30) for b in range(33,39)),key=sum)
    doors,pool=pool[:25],pool[25:]
    rng=random.Random(879)
    rng.shuffle(pool)
    rng.shuffle(doors)
    turns=[pair for pair in pool if pair[0]>=12][:25]
    rest=[pair for pair in pool if pair not in turns]
    return tuple({'door':doors,'bend':turns}.get(kind,rest).pop() for kind in FAMILIES*25)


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
    spans=set()
    geometry=set()
    origins=set()
    output={}
    for split,cases in groups.items():
        output[split]=[]
        for c in cases:
            a,b=span(c)
            key=source(c)
            if ((a,b) in spans or not 33<=b<=38 or not 5<=a<=29 or c.geometry in geometry or key in origins
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>38 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output
