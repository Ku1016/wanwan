"""FR-32　僅從未用過的端點位移建立全新六族路網。"""
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build as standard,source,span
from walk_v4.scenes import Scene

from walk_v15.scenes import NEW,reshape,novel,slope

PARTS={'demo':(0,12,1900),'dev':(12,18,2900),'regression':(30,18,3900),
       'smoke':(48,6,4900),'held':(54,96,None)}


# 每族各有二十五個新位移。彎路與未見雙臂共用短軸範圍，端點互斥。
def sizes():
    rng=random.Random(900)
    doors=[(h,w) for w in range(76,81) for h in range(31,36)]
    bends=[(h,w) for w in (76,77) for h in range(36,49)][:25]
    rest=[(h,w) for w in range(76,81) for h in range(36,61) if (h,w) not in bends]
    pools=(doors,bends,rest)
    for pool in pools:
        rng.shuffle(pool)
    return tuple(pools[{'door':0,'bend':1}.get(family,2)].pop() for family in FAMILIES*25)


SIZES=sizes()


# 門前四步，跨區後四十三步。只有門能接通兩區，未支援邊另放在入口。
def build(split,family,size,rng,*,manual=False,unsupported=False):
    h,w=size
    if family!='door':
        k=max(1,h+w-(89 if family in ('bend','transfer') else 94))
        c=standard(split,family,(h-k,w),rng,manual=manual,unsupported=unsupported)
        return slope(c,k)
    if not (76<=w<=80 and 31<=h<=35):
        raise ValueError('非本期門房尺寸')
    sx,sy=4,0
    landing=w-43
    cells={(i,0) for i in range(5)}
    cells.update({(2,-1),(2,-2)})
    for j in range(h-sy):
        cells.update((landing+j+x,sy+j+y) for x in (0,1) for y in (0,1))
    cells.update((i,h) for i in range(landing+h-sy,w+1))
    links=[((sx,sy),(landing,sy),'door')]
    if unsupported:
        links.append(((0,0),(1,0),'unknown'))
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


# 正式種子由本次封存流程提供，沒有種子時一律不建正式題。
def batch(split,seeds=None):
    return generate(PARTS,SIZES,split,seeds)


# 僅快取公開範例，正式題不共用。
@lru_cache(maxsize=4)
def fixed(split):
    return batch(split)


# 回傳訓練、開發、固定回歸和控制自測的全部已登記案例。
def public():
    return {k:fixed(k) for k in PARTS if k!='held'}


# 重建本批的切分、順序及來源，逐張核對幾何並取得指紋。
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
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>80 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            if novel(c)!=(split=='held' and c.family in NEW):
                raise ValueError('結構跨切分或不完整')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output
