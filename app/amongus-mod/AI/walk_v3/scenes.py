"""FR-32　用實際端點距離與可走幾何區分示範、開發、回歸和未見地圖。"""
from functools import lru_cache
import random

from policy_v1.schema import digest
from walk_v2.motion import Scene

# 編號只用於保留互斥的幾何空間，不進模型。驗收種子不在表中。
PARTS={'demo':(0,12,1876),'dev':(12,18,2876),'regression':(30,18,3876),
       'smoke':(48,6,4876),'held':(54,96,None)}
FAMILIES=('turn','door','ladder','platform','detour','bend')


# 對平移、翻轉與九十度旋轉不變的端點位移。
def span(scene):
    return tuple(sorted(abs(a-b) for a,b in zip(scene.start,scene.goal,strict=True)))


# 固定起點、配置與外部事件，不依賴人為指定的切分名稱。
def source(scene):
    return digest([scene.geometry,scene.start,scene.goal,scene.seed,scene.family,
                   scene.obstacle,scene.manual,scene.supported])


# 每個編號對應唯一長寬。額外岔路不穿過需要互動的邊。
def _make(split,index,rng):
    slot=PARTS[split][0]+index
    w,h=12+slot%18,3+slot//18
    # 每批六種配置都有長短路，不讓一種操作永遠落在同一長度。
    kind=FAMILIES[(index+index//6)%6]
    held=split=='held'
    if held and kind=='bend':
        kind='transfer'
    cells={(x,0) for x in range(w+1)} | {(w,y) for y in range(h+1)}
    cells.update({(1,1),(2,1),(w-1,h-1),(w-1,h)})
    for x in rng.sample(range(7,w-1),2):
        side=rng.choice((-1,1))
        cells.update({(x,side),(x+1,side),(x,side*2)})
    links=()
    obstacle=None
    if kind=='door':
        links=(((4,0),(5,0),'door'),)
    elif kind in ('ladder','platform','transfer'):
        cells.remove((5,0))
        links=(((4,0),(6,0),'ladder' if kind=='ladder' else 'platform'),)
        if kind=='transfer':
            cells.remove((w,2))
            links+=(((w,1),(w,3),'ladder'),)
    elif kind=='detour':
        cells.update({(3,1),(4,1),(5,1),(6,1)})
        obstacle=(4,0)
    elif kind=='bend':
        cells.update({(w-1,0),(w-1,1),(w-1,2)})
    if held:
        # 未見路網另有垂直岔路。接管與不支援在各種子組各一局。
        y=rng.randrange(3,h)
        cells.update({(w-1,y),(w-2,y),(w-2,y+1),(w-1,y+1)})
    manual=2 if held and index%24==1 else -1
    if held and index%24==22:
        links+=(((w,h-1),(w,h),'unknown'),)
    # 同時變換所有座標。絕對位置、配置名稱與種子皆不進入觀察。
    sign=rng.choice((-1,1))
    flip=lambda p:(p[0],p[1]*sign)
    scene=Scene(split,kind,(slot+1)*2**40+rng.getrandbits(40),frozenset(map(flip,cells)),
                (0,0),flip((w,h)),tuple((flip(a),flip(b),k) for a,b,k in links),
                obstacle,manual,all(k!='unknown' for _,_,k in links))
    return scene.transform(rng.randrange(100),rng.randrange(100),rng.choice((-1,1)))


# 自測只走獨立切分。正式驗收須在凍結後提供四組獨立種子。
def batch(split,seeds=None):
    if split not in PARTS:
        raise ValueError('來源不明')
    _,n,seed=PARTS[split]
    if split=='held':
        if (not isinstance(seeds,(tuple,list)) or len(seeds)!=4 or
                any(type(x) is not int or not 0<=x<2**53 for x in seeds) or len(set(seeds))!=4):
            raise ValueError('驗收缺少四組新種子')
        streams=[random.Random(x) for x in seeds]
    else:
        if seeds is not None:
            raise ValueError('禁止改動固定切分')
        streams=[random.Random(seed)]
    return tuple(_make(split,i,streams[i//24]) for i in range(n))


# 僅快取本次程式可重建、不可變的固定題，不保存正式驗收題。
@lru_cache(maxsize=4)
def fixed(split):
    return batch(split)


# 每次回傳新的對照表，避免呼叫方污染原始切分。
def public():
    return {k:fixed(k) for k in PARTS if k!='held'}


# 只接受本期原版完整示範或開發題。改標、換種子與改動事件均無效。
def trainable(scene,split):
    if split not in ('demo','dev') or scene not in fixed(split):
        raise ValueError('非本次指定學習切分')
    return scene


# 同時核對來源、拓撲、位置上限與端點分組，包含未支援或中斷局。
def audit(groups,seeds=None):
    expected=public()
    if seeds is not None:
        expected['held']=batch('held',seeds)
    if groups!=expected:
        raise ValueError('批次、來源或內容不符')
    seen,shapes,spans=set(),set(),set()
    manifest={}
    for split,cases in groups.items():
        manifest[split]=[]
        for scene in cases:
            key,shape,size=source(scene),scene.geometry,span(scene)
            if (size[1]<12 or key in seen or shape in shapes or size in spans or
                    any(max(abs(x-g) for x,g in zip(p,scene.goal,strict=True))>32 for p in scene.cells)):
                raise ValueError('重複地圖或觀察超界')
            seen.add(key)
            spans.add(size)
            shapes.add(shape)
            manifest[split].append(key)
    return manifest
