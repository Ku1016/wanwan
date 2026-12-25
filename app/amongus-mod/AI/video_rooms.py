
# 用法（在 AI 資料夾裡）：
#   python video_rooms.py groups 輸出.png a.csv b.csv …   → 分群、每群挑一幀把那塊字裁下來排成一張圖（標群號、幀數），群的資料存 video_rooms.json
#                                                           （video_rooms.json 或輸出.png 已經有了就不做：重新分群會把人手寫的房間名全部清空；
#                                                             每份 .csv 旁邊要有同名的影片 .webm 或 .mp4，找不到或那一幀讀不到就停、什麼都不存）
#   python video_rooms.py name 群號=房間名 …               → 寫上每群是哪個房間（存回 video_rooms.json，先留一份 .before-<時間>；同一時間只讓一個程序改）
import json
import os
import sys

import cv2
import numpy as np

from safe_write import TIME_SLACK, fresh, new_file, only_me, rewriting, time_gap

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'video_rooms.json')
MAX_DIFF = 0.35


# 兩個字形差多少：有字的格子裡不重疊的比例（0＝一樣、1＝完全不同）；房間名只佔一小塊，不能拿全部格子比
def diff(a, b):
    union = (a | b).sum()
    return float((a ^ b).sum() / union) if union else 0.0


# 16 進位字串 → 一串 0／1（numpy bool）
def bits(sig):
    return np.unpackbits(np.frombuffer(bytes.fromhex(sig), np.uint8)).astype(bool)


# 把每部 .csv 的房間字形分群；回傳 [{ 'sig', 'count', 'where': [影片, 秒] }]（多的排前面）
def group(paths):
    import csv
    seen = {}
    for p in paths:
        vid = os.path.splitext(os.path.basename(p))[0]
        with open(p, encoding='utf-8') as f:
            for r in csv.DictReader(f):
                if r.get('room') and float(r['rep_n']) > 0.5:  # 只看走路中的幀（開會、載入、結算畫面的字不算）
                    e = seen.setdefault(r['room'], {'count': 0, 'where': [vid, float(r['t'])]})
                    e['count'] += 1
    groups = []
    for sig, e in sorted(seen.items(), key=lambda kv: -kv[1]['count']):
        b = bits(sig)
        for g in groups:
            if diff(g['bits'], b) < MAX_DIFF:
                g['count'] += e['count']
                break
        else:
            groups.append({'bits': b, 'sig': sig, 'count': e['count'], 'where': e['where']})
    return groups


# 每群挑一幀，裁下房間名那塊排成一張圖；回傳編好的圖（bytes，格式照 out 的副檔名）。那一幀從那份 .csv 旁邊同名的影片（.webm 或 .mp4）讀；
# 影片不在、跳不到那一秒、那一幀讀不到、圖編不出來都停下來（不拿全黑或別的時間的畫面頂替：人要看著圖認房間名）。不寫檔
def sheet(groups, out, paths):
    from video_scan import ROOM
    x0, y0, x1, y1 = ROOM
    beside = {os.path.splitext(os.path.basename(p))[0]: os.path.splitext(p)[0] for p in paths}  # 影片名 → 那份 .csv 去掉副檔名的路徑
    tiles = []
    for k, g in enumerate(groups):
        vid, t = g['where']
        found = [beside[vid] + ext for ext in ('.webm', '.mp4') if os.path.exists(beside[vid] + ext)]
        if len(found) != 1:
            why = '同名的影片有兩部（.webm 和 .mp4），分不出是哪一部' if found else '找不到同名的影片（.webm 或 .mp4）'
            raise SystemExit(f'{beside[vid]}.csv 旁邊{why}，第 {k} 群的圖裁不出來。什麼都沒有存。')
        video = found[0]
        cap = cv2.VideoCapture(video)
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, img = cap.read()
        if not ok or time_gap(cap, t) > TIME_SLACK:  # 跳不過去、跳到別的時間的畫面都不算
            raise SystemExit(f'{video} 第 {t} 秒那一幀讀不到（第 {k} 群）：影片壞了、沒有那麼長，或跳不到那一秒。什麼都沒有存。')
        tile = img[y0:y1, x0:x1].copy()
        cv2.putText(tile, f'{k}:{g["count"]}', (3, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 255, 255), 1)
        tiles.append(tile)
    cols = 3
    while len(tiles) % cols:
        tiles.append(np.zeros_like(tiles[0]))
    ok, image = cv2.imencode(os.path.splitext(out)[1] or '.png', np.vstack([np.hstack(tiles[i:i + cols]) for i in range(0, len(tiles), cols)]))
    if not ok:
        raise SystemExit(f'{out} 這張圖編不出來，什麼都沒有存')
    return image.tobytes()


def main():
    mode = sys.argv[1]
    if mode == 'groups':
        out, paths = fresh(sys.argv[2]), sys.argv[3:]
        names = [os.path.splitext(os.path.basename(p))[0].lower() for p in paths]  # 去掉副檔名；Windows 的檔名不分大小寫
        if len(set(names)) < len(names):  # 每群只記得影片的名字：同名的分不出是哪一部，會裁到別部的畫面
            raise SystemExit(f'有同名的影片：{"、".join(sorted({n for n in names if names.count(n) > 1}))}。同一部只能給一次，不同部要先改成不同的檔名。什麼都沒有存。')
        fresh(OUT)  # 房間名是人看圖手寫的，只存在這個檔裡；重新分群會全部清空，所以已經有檔就不做
        groups = [g for g in group(paths) if g['count'] >= 25]  # 少於 5 秒的多半是認錯的字
        image = sheet(groups, out, paths)
        with only_me(OUT):  # 圖和房間名檔是一套：佔著的時候別的程序不會寫同一個房間名檔，所以下面看到它在就一定是自己寫的
            fresh(OUT)      # 分群要跑一陣子，佔到之後再確認一次
            with new_file(out, binary=True) as f:  # 圖寫不成就不會寫房間名檔
                f.write(image)
            try:
                with new_file(OUT) as f:
                    json.dump([{'sig': g['sig'], 'count': g['count'], 'where': g['where'], 'name': ''} for g in groups], f, ensure_ascii=False, indent=1)
            except BaseException as e:
                # 房間名檔沒寫成：把剛寫的圖也拿掉，下次才重做得了。房間名檔已經換上去才被中斷的話兩個檔都在、是完整的一套，不收回
                if isinstance(e, FileExistsError) or not os.path.exists(OUT):
                    os.remove(out)
                raise
        print(len(groups), '群，存好', OUT, out)
    elif mode == 'name':
        with rewriting(OUT) as (f, backup):
            with open(OUT, encoding='utf-8') as src:  # 佔位之後才讀，讀到的一定是最新的
                groups = json.load(src)
            for pair in sys.argv[2:]:
                k, name = pair.split('=', 1)
                groups[int(k)]['name'] = name
            json.dump(groups, f, ensure_ascii=False, indent=1)
        print('寫好', sum(1 for g in groups if g['name']), '／', len(groups), '群；改之前的那份留在', backup)


# 一個字形是哪個房間（對照 video_rooms.json 認過名字的群）；認不出來回空字串
def room_of(sig, groups):
    if not sig:
        return ''
    b = bits(sig)
    best = min(groups, key=lambda g: diff(bits(g['sig']), b), default=None)
    return best['name'] if best and best['name'] and diff(bits(best['sig']), b) < MAX_DIFF else ''


if __name__ == '__main__':
    main()
