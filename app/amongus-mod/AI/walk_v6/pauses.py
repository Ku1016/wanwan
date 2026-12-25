"""FR-32　停步的後驗診斷，不參與選方向、獎勵或校正。"""
from walk_v4 import motion as m

WINDOW=12
KINDS=('style','stuck','unknown')


# 只有同一控制段內、資料完整且沒有新事件的觀察才可連接。
def valid(f):
    return (f['control']=='policy' and f['complete'] is True and not f['changed']
            and f.get('age',0)<=150)


# 從短停兩側各取連續十二幀以內的片段，遇進展就截斷繞圈證據。
def around(frames,index,step,position):
    rows=[]
    while 0<=index<len(frames) and len(rows)<WINDOW:
        f=frames[index]
        if not valid(f) or f['p' if step>0 else 'q']!=position:
            break
        if f['progress']:
            return rows,True
        rows.append((f['p'],f['q'],f['mask'],f['alt']))
        position=f['q' if step>0 else 'p']
        index+=step
    return rows,False


# 只認兩圈相同的實際移動，至少一處有其他走法，單次回看不算。
def repeated(rows):
    for n in range(2,min(6,len(rows)//2)+1):
        for i in range(len(rows)-2*n+1):
            a,b=rows[i:i+n],rows[i+n:i+2*n]
            if (all(p!=q for p,q,_,_ in a) and any(r[3] for r in b)
                    and all(u[:3]==v[:3] for u,v in zip(a,b,strict=True))):
                return True
    return False


# 只看本段及鄰近路徑。代步必須直接承接停步，不因同局其他代步而改判。
def verdict(frames,start,end):
    pos=frames[start]['p']
    length=end-start
    if end<len(frames):
        f=frames[end]
        if (f['control']=='navigation' and f['p']==pos and f['complete'] is True
                and not f['changed'] and f.get('age',0)<=150):
            return 'stuck'
    left,_=around(frames,start-1,-1,pos)
    right,progress=around(frames,end,1,pos)
    if (length>=3 and any(f['alt'] for f in frames[start:end])) or repeated(left) or repeated(right):
        return 'stuck'
    return 'style' if length<=2 and progress else 'unknown'


# 回傳連續停步段的起點、幀數與判別。等待和非策略動作不計。
def detect(frames):
    out=[]
    i=0
    while i<len(frames):
        f=frames[i]
        i+=1
        if not valid(f) or f['p']!=f['q']:
            continue
        start=i-1
        while (i<len(frames) and valid(frames[i]) and frames[i]['mask']==f['mask']
               and frames[i]['p']==frames[i]['q']==f['p']):
            i+=1
        out.append(dict(start=start,frames=i-start,kind=verdict(frames,start,i)))
    return out


# 逐局取回同一世界中的真實進展及事件，不讀最終抵達與否。
def episodes(c,e):
    if not any(r.active and r.action==0 for r in e.rows):
        return []
    w=m.World(c)
    frames=[]
    for r in e.rows:
        obs=w.observe_local()
        actual,frame=w.advance(0 if obs[-1]==3 else r.action)
        if obs!=r.obs or actual.control!=r.control or actual.action!=r.action:
            raise ValueError('停頓重演有差異')
        frames.append(frame)
    return detect(frames)


# 留下各類段數與幀數，供整體、圖族和結局交叉統計。
def counts(events):
    out={}
    for kind in KINDS:
        rows=[r for r in events if r['kind']==kind]
        out[kind+'_runs']=len(rows)
        out[kind+'_frames']=sum(r['frames'] for r in rows)
    return out
