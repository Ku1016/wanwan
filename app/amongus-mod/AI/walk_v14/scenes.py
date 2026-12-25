"""FR-32　僅從未用過的端點位移建立全新六族路網。"""
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build as standard,source,span
from walk_v4.scenes import Scene
from walk_v13.scenes import check
from walk_v8.scenes import coordinates
from walk_v10.scenes import NEW,reshape,novel

PARTS={'demo':(0,12,1891),'dev':(12,18,2891),'regression':(30,18,3891),
       'smoke':(48,6,4891),'held':(54,96,None)}


# 斜向門房與長路網用兩組互斥尺寸。每個舊版用過的無序位移都由測試排除。
def sizes():
    doors=[(h,w) for w,low in zip(range(44,49),(41,41,42,42,34)) for h in range(low,w-1)]
    pool=sorted(((h,w) for w in range(48,71) for h in range(25 if w>=63 else 34,w+1)
                 if (h,w) not in doors),key=sum)[:125]
    bends,rest=pool[:25],pool[25:]
    rng=random.Random(891)
    for part in (doors,bends,rest):
        rng.shuffle(part)
    # 第九個門房是自測，保留足夠直廊容納插停。
    if doors[-9][1]-doors[-9][0]<4:
        i=next(i for i,(h,w) in enumerate(doors) if w-h>=4)
        doors[-9],doors[i]=doors[i],doors[-9]
    return tuple({'door':doors,'bend':bends}.get(family,rest).pop() for family in FAMILIES*25)


SIZES=sizes()


# 先過單向門才容許斜行。每一步對角都補上兩邊的格子，沿用原本的穿角檢查。
def build(split,family,size,rng,*,manual=False,unsupported=False):
    if family!='door':
        return standard(split,family,size,rng,manual=manual,unsupported=unsupported)
    h,w=size
    if not (44<=w<=48 and 34<=h<=w-2):
        raise ValueError('非本期門房尺寸')
    length=min(5,w-h)
    side=1 if length==3 else 2
    cells={(x,0) for x in range(length+1)}|{(side,-1),(side,-2)}
    for i in range(h):
        x=length+i
        cells.update(((x+1,i),(x,i+1),(x+1,i+1)))
    cells.update((x,h) for x in range(length+h,w+1))
    links=[((length-1,0),(length,0),'door')]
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
    return check(groups,expected,SIZES)
