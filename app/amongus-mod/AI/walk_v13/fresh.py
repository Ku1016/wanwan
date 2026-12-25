"""FR-32　以與首批及歷期互斥的位移建立修正批，不讀舊模型或原始軌跡。"""
from functools import lru_cache
import random

from .scenes import FAMILIES,NEW,SIZES as FIRST,build,source,novel,generate,check

PARTS={'demo':(0,12,1890),'dev':(12,18,2890),'regression':(30,18,3890),
       'smoke':(48,6,4890),'held':(54,96,None)}


# 斜道門房走完橫廊才開始轉角。其他五族依端點總距離保留期限餘裕。
def sizes():
    doors=[(h,w) for w in range(45,48) for h in range(32 if w==47 else 34,w-4)][:25]
    rest=sorted(((h,w) for w in range(48,63) for h in range(25,34)),key=sum)[:125]
    rng=random.Random(890)
    rng.shuffle(doors)
    rng.shuffle(rest)
    pairs=tuple((doors if f=='door' else rest).pop() for f in FAMILIES*25)
    if len(set(pairs))!=150 or set(pairs).intersection(FIRST):
        raise ValueError('修正批位移重複')
    return pairs


SIZES=sizes()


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
