
# 用法（在 AI 資料夾裡）：
#   python video_rooms.py groups 輸出.png a.csv b.csv …   → 分群、每群挑一幀把那塊字裁下來排成一張圖（標群號、幀數），群的資料存 video_rooms.json
#   python video_rooms.py name 群號=房間名 …               → 寫上每群是哪個房間（存回 video_rooms.json）
import json
import os
import sys

import cv2
import numpy as np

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


# 每群挑一幀，裁下房間名那塊排成一張圖
def sheet(groups, out, video_dir):
    from video_scan import ROOM
    x0, y0, x1, y1 = ROOM
    tiles = []
    for k, g in enumerate(groups):
        cap = cv2.VideoCapture(os.path.join(video_dir, g['where'][0] + '.webm'))
        cap.set(cv2.CAP_PROP_POS_MSEC, g['where'][1] * 1000)
        ok, img = cap.read()
        tile = img[y0:y1, x0:x1].copy() if ok else np.zeros((y1 - y0, x1 - x0, 3), np.uint8)
        cv2.putText(tile, f'{k}:{g["count"]}', (3, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 255, 255), 1)
        tiles.append(tile)
    cols = 3
    while len(tiles) % cols:
        tiles.append(np.zeros_like(tiles[0]))
    cv2.imwrite(out, np.vstack([np.hstack(tiles[i:i + cols]) for i in range(0, len(tiles), cols)]))


def main():
    mode = sys.argv[1]
    if mode == 'groups':
        out, paths = sys.argv[2], sys.argv[3:]
        groups = [g for g in group(paths) if g['count'] >= 25]  # 少於 5 秒的多半是認錯的字
        sheet(groups, out, os.path.dirname(paths[0]))
        with open(OUT, 'w', encoding='utf-8') as f:
            json.dump([{'sig': g['sig'], 'count': g['count'], 'where': g['where'], 'name': ''} for g in groups], f, ensure_ascii=False, indent=1)
        print(len(groups), '群，存好', OUT, out)
    elif mode == 'name':
        groups = json.load(open(OUT, encoding='utf-8'))
        for pair in sys.argv[2:]:
            k, name = pair.split('=', 1)
            groups[int(k)]['name'] = name
        with open(OUT, 'w', encoding='utf-8') as f:
            json.dump(groups, f, ensure_ascii=False, indent=1)
        print('寫好', sum(1 for g in groups if g['name']), '／', len(groups), '群')


# 一個字形是哪個房間（對照 video_rooms.json 認過名字的群）；認不出來回空字串
def room_of(sig, groups):
    if not sig:
        return ''
    b = bits(sig)
    best = min(groups, key=lambda g: diff(bits(g['sig']), b), default=None)
    return best['name'] if best and best['name'] and diff(bits(best['sig']), b) < MAX_DIFF else ''


if __name__ == '__main__':
    main()
