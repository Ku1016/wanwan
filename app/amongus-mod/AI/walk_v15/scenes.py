"""FR-32　僅從未用過的端點位移建立全新六族路網。"""
from dataclasses import replace
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build as standard,source,span
from walk_v4.scenes import Scene
from walk_v13.scenes import check
from walk_v8.scenes import coordinates
from walk_v10.scenes import NEW,reshape,novel

PARTS={'demo':(0,12,1893),'dev':(12,18,2893),'regression':(30,18,3893),
       'smoke':(48,6,4893),'held':(54,96,None)}


# 斜向門房與長路網用兩組互斥尺寸。每個舊版用過的無序位移都由測試排除。
def sizes():
    doors=[(h,w) for w in range(63,68) for h in range(39,44)]
    pool=sorted(((h,w) for w in range(50,71) for h in range(25,w+1)
                 if 96<=h+w<=101),key=sum)[:125]
    bends,rest=pool[:25],pool[25:]
    rng=random.Random(893)
    for part in (doors,bends,rest):
        rng.shuffle(part)
    return tuple({'door':doors,'bend':bends}.get(family,rest).pop() for family in FAMILIES*25)


SIZES=sizes()


# 按原地圖的軸向平移後段。斜線兩旁的正交格須同時保留，不能穿角或改到障礙時序。
def slope(c,k):
    point=coordinates(c)
    x,y=c.start
    u,v=point(1,0)
    a,b=point(0,1)

    # 以本地長軸的投影取得累積側移格數，再還原成世界座標。
    def shift(p):
        i,j=p
        n=min(k,max(0,(i-x)*(u-x)+(j-y)*(v-y)-32))
        return i+n*(a-x),j+n*(b-y)

    cells=set(map(shift,c.cells))
    for i in range(k):
        cells.update((point(32+i,i+1),point(33+i,i)))
    return replace(c,cells=frozenset(cells),goal=shift(c.goal),
                   links=tuple((shift(p),shift(q),kind) for p,q,kind in c.links),
                   schedule=tuple((t,shift(p) if p else None) for t,p in c.schedule))


# 門前四步，跨區後四十三步。只有門能接通兩區，未支援邊另放在入口。
def build(split,family,size,rng,*,manual=False,unsupported=False):
    h,w=size
    if family!='door':
        k=10 if family in ('bend','transfer') else 7
        c=standard(split,family,(h-k,w),rng,manual=manual,unsupported=unsupported)
        return slope(c,k)
    if not (63<=w<=67 and 39<=h<=43):
        raise ValueError('非本期門房尺寸')
    landing=w-43
    cells={(i,0) for i in range(5)}|{(2,-1),(2,-2)}
    for j in range(h):
        cells.update((landing+j+x,j+y) for x in (0,1) for y in (0,1))
    cells.update((i,h) for i in range(landing+h,w+1))
    links=[((4,0),(landing,0),'door')]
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
