"""FR-32　僅從未用過的端點位移建立全新六族路網。"""
from functools import lru_cache
import random

from walk_v5.scenes import FAMILIES,build as standard,source,span
from walk_v4.scenes import Scene
from walk_v8.scenes import coordinates
from walk_v10.scenes import NEW,reshape,novel

PARTS={'demo':(0,12,1886),'dev':(12,18,2886),'regression':(30,18,3886),
       'smoke':(48,6,4886),'held':(54,96,None)}


# 等門保留六十步，自測額外保留三步插停。跨區圖的梯子在末端折彎之後。
def sizes():
    doors=[(4,11),(11,11)]+[(11,w) for w in range(18,30)]
    doors+=[(a,b) for b in range(2,5) for a in range(b+1) if (a,b)!=(0,2)]
    pool=sorted(((a,b) for b in range(61,66) for a in range(25)),key=sum)
    bends=[p for p in pool if p[0]>=12][:25]
    rest=[p for p in pool if p not in bends]
    rng=random.Random(886)
    for part in (doors,bends,rest):
        rng.shuffle(part)
    # 自測第九張門圖預留第一步、三次插停和下一步，不與鎖門重疊。
    idx=doors.index((4,11))
    doors[idx],doors[-9]=doors[-9],doors[idx]
    if len(doors)!=25 or max(map(sum,doors))+63>=112:
        raise ValueError('等門路線的長度或數量不符')
    return tuple({'door':doors,'bend':bends}.get(family,rest).pop() for family in FAMILIES*25)


SIZES=sizes()


# 短房間的門在水平走廊末端。側支往終點的反方向，不能從旁邊跨過門。
def build(split,family,size,rng,*,manual=False,unsupported=False):
    h,w=size
    if family!='door' or w>=5:
        return standard(split,family,size,rng,manual=manual,unsupported=unsupported)
    if not 2<=w<=4 or not 0<=h<=w or size==(0,2):
        raise ValueError('非本期短門尺寸')
    cells={(x,0) for x in range(w+1)}|{(w,j) for j in range(h+1)}|{(1,-1)}
    links=[((w-1,0),(w,0),'door')]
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
                    or any(max(abs(x-y) for x,y in zip(p,c.goal))>65 for p in c.cells)):
                raise ValueError('地圖重用或超出觀察範圍')
            if novel(c)!=(split=='held' and c.family in NEW):
                raise ValueError('結構跨切分或不完整')
            spans.add((a,b))
            geometry.add(c.geometry)
            origins.add(key)
            output[split].append(key)
    return output
