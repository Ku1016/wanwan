"""FR-32　核對兩版共同自主抵達的路線。直廊幾何只用於封存後診斷。"""
from walk_v4 import motion as m
from walk_v12.measures import account,cycles
from walk_v11.measures import efficiency as paired


# 只比較十八、十九期同一局皆無代步抵達的非零移動，逐局扣除固定導航。
def efficiency(details):
    return paired([dict(fixed=row['fixed'],v10_child=row['v15_child'],v11_child=row['v16_child'])
                   for row in details])


# 沿參考路線找原本可直行、實際必須轉向的三岔口，逐格驗證直廊終止於單一出口。
def dead_corridors(c,fixed):
    if c.family!='detour' or c.schedule or not fixed.rows[-1].success:
        raise ValueError('只查靜態必經旁路的已完成參考路線')
    world=m.World(c)
    found=[]
    for r in fixed.rows:
        mask,_,x,y,front,*_=r.obs
        if (not r.active or front not in (1,3,5,7) or not mask&(1<<front)
                or (mask>>1).bit_count()!=3 or (r.action-front)%8 not in (2,6)):
            continue
        dx,dy=m.DIR[front]
        p=c.goal[0]-x,c.goal[1]-y
        depth=0
        back=(front+3)%8+1
        while True:
            p=p[0]+dx,p[1]+dy
            depth+=1
            edges={a for _,a,_ in world.edges(p)}
            if edges=={back} and p!=c.goal:
                found.append(dict(origin=(x,y),front=front,side=r.action,depth=depth))
            if edges!={front,back}:
                break
    return found


# 記每一處路口實際第一次離開的動作，短停本身不算選錯。未達與代步另外列。
def first_choices(c,episode,targets=None):
    if targets is None:
        targets=dead_corridors(c,m.play(c))
    records=[]
    for target in targets:
        note=dict(target,step=None,action=None,outcome='unreached')
        for i,r in enumerate(episode.rows):
            if r.obs[2:4]!=target['origin']:
                continue
            note['outcome']='undecided'
            if not r.active:
                note.update(step=i,action=r.action,outcome='control')
                break
            if not r.action:
                continue
            kind={target['front']:'wrong',target['side']:'side'}.get(r.action,'back')
            note.update(step=i,action=r.action,outcome=kind)
            break
        records.append(note)
    return records
