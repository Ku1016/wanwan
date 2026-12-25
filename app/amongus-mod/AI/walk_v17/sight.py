"""FR-32　環境只回傳當幀兩條正交射線的方向、距離和停止原因。"""
from walk_v4.motion import DIR

RADIUS=5
AXES=(1,3,5,7)


# 沿一條合法出口走到第一個遮擋或側口。側牆只查開口，不查轉角後的格。
def ray(world,a):
    x,y=world.pos
    dx,dy=DIR[a]
    cells=world.s.cells
    for d in range(1,RADIUS+1):
        x,y=x+dx,y+dy
        p=x,y
        if p==world.s.goal or p in world.endpoints:
            return None
        if p not in cells or p==world.obstacle:
            if d==1:
                return None
            return a,d,'block' if p==world.obstacle else 'wall'
        if d==RADIUS:
            return a,d,'range'
        sides=((x-dy,y+dx),(x+dy,y-dx))
        if world.obstacle in sides:
            return None
        if sides[0] in cells or sides[1] in cells:
            return a,d,'turn'


# 只在三岔口看沒走過的兩路。入口、目標、互動端點或任一路不明就整次棄用。
def scan(world,obs):
    mask,_,_,_,incoming,blocked,visited,dead,visible,control=obs
    if (control or blocked or dead or visible or incoming not in AXES or not mask&1
            or (mask>>1).bit_count()!=3 or world.pos in world.endpoints or world.pos==world.s.goal):
        return None
    back=(incoming+3)%8+1
    if mask&visited&~1!=1<<back:
        return None
    new=[a for a in AXES if a!=back and mask&(1<<a)]
    if len(new)!=2:
        return None
    first=ray(world,new[0])
    if first is None:
        return None
    second=ray(world,new[1])
    return (first,second) if second else None


# 僅在一側看清盡頭、另一側確有開口或延伸到邊界時，回傳見底方向。
def closed(view):
    if not view or len(view)!=2:
        return 0
    (a,d,left),(b,e,right)=view
    if a==b or a not in AXES or b not in AXES:
        return 0
    for choice,n,stop,m,other in ((a,d,left,e,right),(b,e,right,d,left)):
        if (stop in ('wall','block') and 2<=n<=RADIUS
                and (other=='turn' and 1<=m<RADIUS or other=='range' and m==RADIUS)):
            return choice
    return 0
