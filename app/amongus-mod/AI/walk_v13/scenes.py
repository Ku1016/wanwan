"""FR-32　僅從未用過的端點位移建立全新六族路網。"""
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build as standard,source,span
from walk_v4.scenes import Scene
from walk_v8.scenes import coordinates
from walk_v10.scenes import NEW,reshape,novel

PARTS={'demo':(0,12,1889),'dev':(12,18,2889),'regression':(30,18,3889),
       'smoke':(48,6,4889),'held':(54,96,None)}


# 斜向門房與長路網用兩組互斥尺寸。每個舊版用過的無序位移都由測試排除。
def sizes():
    doors=[(h,w) for w in range(45,48) for h in range(25,34)][:25]
    pool=sorted(((a,b) for b in range(66,71) for a in range(25)),key=sum)
    bends=[p for p in pool if p[0]>=12][:25]
    rest=[p for p in pool if p not in bends]
    rng=random.Random(889)
    for part in (doors,bends,rest):
        rng.shuffle(part)
    return tuple({'door':doors,'bend':bends}.get(family,rest).pop() for family in FAMILIES*25)


SIZES=sizes()


# 先過單向門才容許斜行。每一步對角都補上兩邊的格子，沿用原本的穿角檢查。
def build(split,family,size,rng,*,manual=False,unsupported=False):
    if family!='door':
        return standard(split,family,size,rng,manual=manual,unsupported=unsupported)
    h,w=size
    if not (45<=w<=47 and 25<=h<=w-5):
        raise ValueError('非本期門房尺寸')
    cells={(x,0) for x in range(6)}|{(2,-1),(2,-2)}
    for i in range(h):
        x=5+i
        cells.update(((x+1,i),(x,i+1),(x+1,i+1)))
    cells.update((x,h) for x in range(5+h,w+1))
    links=[((4,0),(5,0),'door')]
    if unsupported:
        links.append(((w-1,h),(w,h),'unknown'))
    x,y=rng.randrange(100),rng.randrange(100)
    sx,sy=rng.choice((-1,1)),rng.choice((-1,1))
    swap=rng.choice((False,True))

    # 對起終點和所有出口同時做旋轉、鏡像與平移。
    def transform(p):
        i,j=p[::-1] if swap else p
        return x+sx*i,y+sy*j

    return Scene(split,family,rng.getrandbits(53),frozenset(map(transform,cells)),
                 transform((0,0)),transform((w,h)),tuple((transform(a),transform(b),k) for a,b,k in links),
                 manual=2 if manual else -1,supported=not unsupported)


# 只按預先登記的順序組局，正式題限四個凍結後取得的種子。
def generate(parts,sizes,split,seeds):
    if split not in parts:
        raise ValueError('未知批次')
    start,count,seed=parts[split]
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
        scene=build(split,family,sizes[start+i],streams[i//24],
                           manual=held and i%24==1,unsupported=held and i%24==22)
        cases.append(reshape(scene) if held and family in NEW else scene)
    return tuple(cases)


# 第一批只留原有的公開測試，不能再產生正式題。
def batch(split,seeds=None):
    if split=='held':
        raise ValueError('首輪已結束')
    return generate(PARTS,SIZES,split,seeds)


# 快取首批固定自測。

@lru_cache(maxsize=4)
def fixed(split):
    return batch(split)


# 回傳不含正式題的全部公開切分。
def public():
    return {k:fixed(k) for k in PARTS if k!='held'}


# 校驗批次、正規幾何、範圍與來源，並回傳按原始順序排列的指紋。
def check(groups,expected,sizes):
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
            if ((a,b) in spans or (a,b) not in sizes or c.geometry in geometry or key in origins
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>70 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            if novel(c)!=(split=='held' and c.family in NEW):
                raise ValueError('結構跨切分或不完整')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output


# 僅重建首批的固定切分，舊票據不能用來抽未見題。
def audit(groups,seeds=None):
    if seeds is not None:
        raise ValueError('首輪已結束')
    return check(groups,public(),SIZES)
