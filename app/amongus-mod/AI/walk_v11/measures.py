"""FR-32　從消費後的動作逐幀核對移動、短停和路徑長度，不使用舊停步標記。"""
from walk_v5.escape import destination
from walk_v6.pauses import KINDS
from walk_v8.escape import LIMITS


# 復核已分類的停步段與因可見事件而排除的實採。另算移除停步後仍存在的往返。
def account(rows,runs):
    stops=set()
    events=set()
    moves=policy_moves=through_long=revisits=0
    previous=None
    span=0
    seen=set()
    masks={}
    for i,(obs,a,changed) in enumerate(rows):
        p=obs[2:4]
        ctl=obs[-1]
        if not ctl and not a:
            (events if changed else stops).add(i)
        if a:
            if ctl not in (0,3) or not ctl and not obs[0]&(1<<a):
                raise ValueError('實採和控制權不符')
            moves+=1
            policy_moves+=int(not ctl)
        if changed or ctl or previous and (previous[1]!=p or masks.get(p,obs[0])!=obs[0]):
            span=0
            previous=None
            masks.clear()
            seen.clear()
        if ctl or changed or not a:
            continue
        q=destination(p,a)
        seen.add(p)
        revisits+=int(q in seen)
        seen.add(q)
        masks[p]=obs[0]
        span=span+1 if previous==(q,p) else 1
        through_long+=int(span>=LIMITS['long'])
        previous=(p,q)
    covered=set()
    for r in runs:
        start,n=r['start'],r['frames']
        if r['kind'] not in KINDS or n<1 or n>len(stops):
            raise ValueError('短停段長或分類異常')
        part=set(range(start,start+n))
        if not part<=stops or covered&part:
            raise ValueError('重疊或跨事件的停步段')
        covered.update(part)
    if covered!=stops:
        raise ValueError('未分類的策略停步')
    return dict(moves=moves,policy_moves=policy_moves,policy_stops=len(stops)+len(events),
                event_stops=len(events),through_long=through_long,revisits=revisits)


# 在兩版均全程自主抵達的路線上成對累計，不用某一版獨有的成功局沖銷差值。
def efficiency(details):
    common=prior_only=child_only=prior_moves=child_moves=prior_extra=child_extra=better=worse=0
    for row in details:
        prior,child=row['v10_child'],row['v11_child']
        if not (prior['direct'] and child['direct']):
            prior_only+=prior['direct']
            child_only+=child['direct']
            continue
        baseline=row['fixed']['moves']
        common+=1
        prior_moves+=prior['moves']
        child_moves+=child['moves']
        a=max(0,prior['moves']-baseline)
        b=max(0,child['moves']-baseline)
        prior_extra+=a
        child_extra+=b
        better+=int(b<a)
        worse+=int(b>a)
    return dict(common=common,prior_only=prior_only,child_only=child_only,prior_moves=prior_moves,
                child_moves=child_moves,prior_extra=prior_extra,child_extra=child_extra,
                better=better,worse=worse,equal=common-better-worse)
