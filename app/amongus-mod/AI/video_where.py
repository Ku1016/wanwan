
# 地圖是模組自己畫的（MapDump.cs → D:\wanwan\amongus\maps\<地圖>.rgb／.json／.rooms，每格 30 px、沒有陰影和人）；
# 影片 720p 縮小 4 倍剛好也是每格 30 px。比的是邊緣（Sobel），亮度、紅色警報不影響；介面、畫面中間的他自己、視野外的暗處遮掉。
# 每段走路（按鈕不見 5 秒以上就換一段：開會、死了、換一局）先用前幾幀比五張地圖決定是哪張，之後在上一個位置附近找，分數太低再全圖找。
# 時間點跟 video_scan.py 一樣，存成影片旁邊的 <名字>.where.csv：t、map、x、y（遊戲裡的座標）、score（沒在走路的幀空著）。
# 用法（在 AI 資料夾裡）：python video_where.py 影片.webm          → 找位置
#                        python video_where.py check 影片1.csv …  → 用畫面上的房間名對答案（要先跑過 video_rooms.py 認名字）
import csv
import json
import os
import sys

import cv2
import numpy as np

from safe_write import TIME_SLACK, evenly, frame_rate, fresh, new_file, retrieve, time_gap

MAPS_DIR = r'D:\wanwan\amongus\maps'
MAPS = ('Skeld', 'Polus', 'MiraHq', 'Airship', 'Fungle')
SMALL = 4                     # 影片縮小幾倍（120 px／格 → 30 px／格）
W, H = 1280 // SMALL, 720 // SMALL
STILL = [(0, 0, 1280, 60), (1080, 0, 1280, 80), (860, 440, 1280, 720), (380, 630, 900, 720), (0, 0, 40, 720), (560, 200, 720, 420)]
NEAR = 60                     # 在上一個位置附近找的範圍（px，2 格；每秒 5 幀，走得再快一幀也不到 1 格）
LOST = 0.3                    # 分數低於這個就當作跟丟，下一幀全圖找
SURE = 0.45
PICK = 5                      # 每段先用幾幀決定是哪張地圖


# 灰階圖的邊緣（Sobel 大小）；回傳 float32
def edges(g):
    return cv2.magnitude(cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3))


# 讀一張地圖；回傳 dict（json 的內容＋'edges' 邊緣圖，列由上往下）
def load_map(name):
    j = json.load(open(os.path.join(MAPS_DIR, name + '.json'), encoding='utf-8'))
    rgb = np.fromfile(os.path.join(MAPS_DIR, name + '.rgb'), np.uint8).reshape(j['height'], j['width'], 3)[::-1]
    j['edges'] = edges(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32))
    j['roomsPx'] = np.fromfile(os.path.join(MAPS_DIR, name + '.rooms'), np.uint8).reshape(j['roomHeight'], j['roomWidth'])
    j['map'] = name
    return j


# 一幀縮小、算邊緣和遮罩（介面、中間的他自己、視野外的暗處）；回傳 (邊緣, 遮罩)
def frame_edges(img):
    g = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (W, H)).astype(np.float32)
    m = np.ones_like(g)
    for x0, y0, x1, y1 in STILL:
        m[y0 // SMALL:y1 // SMALL, x0 // SMALL:x1 // SMALL] = 0
    m[g < 35] = 0
    return edges(g), m


# 在地圖上找這一幀；near：(px, py) 只在這附近找（None 全圖找）；回傳 (世界 x, 世界 y, 分數, 畫面中心在地圖上的 px)
def locate(mp, e, m, near=None):
    src, ox, oy = mp['edges'], 0, 0
    if near is not None:
        px, py = near
        ox, oy = max(0, px - W // 2 - NEAR), max(0, py - H // 2 - NEAR)
        src = src[oy:oy + H + 2 * NEAR, ox:ox + W + 2 * NEAR]
        if src.shape[0] < H or src.shape[1] < W:
            return locate(mp, e, m)
    r = np.nan_to_num(cv2.matchTemplate(src, e, cv2.TM_CCORR_NORMED, mask=m), nan=0.0, posinf=0.0, neginf=0.0)
    _, score, _, (x, y) = cv2.minMaxLoc(r)
    px, py = ox + x + W // 2, oy + y + H // 2
    return mp['x0'] + px / mp['ppu'], mp['y0'] + (mp['height'] - py) / mp['ppu'], float(score), (px, py)


# 世界座標在哪個房間（模組畫的房間圖）；房間外回空字串
def room_at(mp, x, y):
    rx, ry = int((x - mp['x0']) * mp['roomPpu']), int((y - mp['y0']) * mp['roomPpu'])
    if not (0 <= rx < mp['roomWidth'] and 0 <= ry < mp['roomHeight']):
        return ''
    k = mp['roomsPx'][ry, rx]  # 房間圖是由下往上存的
    return mp['rooms'][k - 1] if k else ''


# 找一部影片每一幀的位置；存 .where.csv，回傳 (有找的幀數, 跟丟重找的次數)
def run(video, fps=5.0):
    base = os.path.splitext(video)[0]
    out = fresh(base + '.where.csv')  # 已經找過的不覆蓋：走路的訓練資料和數值訓練都讀它
    cv2.setNumThreads(1)
    maps = {n: load_map(n) for n in MAPS}
    with open(base + '.csv', encoding='utf-8') as f:
        scanned = list(csv.DictReader(f))
    evenly(base + '.csv', [float(r['t']) for r in scanned], fps)
    alive = [float(r['rep_n']) > 0.5 for r in scanned]
    cap = cv2.VideoCapture(video)
    src = frame_rate(cap, video)
    rows, i, k, nxt, off = [], 0, 0, 0.0, 0.0  # off：下面的 t 跟影片自己的時間最多差幾秒
    seg, gone, mp, last, found, relost = [], 99, None, None, 0, 0
    while cap.grab():
        t = i / src
        i += 1
        if t < nxt:
            continue
        nxt += 1 / fps
        off = max(off, time_gap(cap, t))
        if k >= len(alive):
            k += 1  # 影片還有畫面，主掃描那份卻沒有下一列了
            break
        if not alive[k]:
            gone += 1
            rows.append([round(t, 2), '', '', '', ''])
            k += 1
            continue
        if gone >= 5 * fps:  # 新的一段：重新決定地圖
            seg, mp, last = [], None, None
        gone = 0
        img = retrieve(cap, video)
        e, m = frame_edges(img)
        if mp is None:
            seg.append((e, m))
            if len(seg) < PICK:
                rows.append([round(t, 2), '', '', '', ''])
                k += 1
                continue
            mp = maps[max(MAPS, key=lambda n: np.mean([locate(maps[n], a, b)[2] for a, b in seg]))]
        x, y, score, at = locate(mp, e, m, last)
        if last is not None and score < LOST:
            x, y, score, at = locate(mp, e, m)
            relost += 1
        last = at if score >= LOST else None
        rows.append([round(t, 2), mp['map'], round(x, 2), round(y, 2), round(score, 3)])
        found += 1
        k += 1
    if len(rows) < len(alive) or off > TIME_SLACK:  # 影片比 .csv 短，或時間對不上（既有的 68 部兩邊列數都一樣）
        raise SystemExit(f'{video} 只讀到 {len(rows)}／{len(alive)} 幀，時間最多差 {off:.1f} 秒：影片打不開、壞了、中間掉了一段，或讀到一半停了。沒有存檔；確定影片沒問題再重跑。')
    if k > len(alive):
        raise SystemExit(f'{base}.csv 只有 {len(alive)} 列，影片還沒完：主掃描沒掃完。沒有存檔；把它移到別的資料夾、用 video_scan.py scan 重掃再跑。')
    with new_file(out, newline='') as f:
        w = csv.writer(f)
        w.writerow(['t', 'map', 'x', 'y', 'score'])
        w.writerows(rows)
    return found, relost


# 用畫面上的房間名對答案：兩邊都有房間名的幀，找到的位置在不在同一個房間；回傳 (對, 全部)
def check(paths):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from video_rooms import OUT as ROOMS_FILE, room_of
    groups = [g for g in json.load(open(ROOMS_FILE, encoding='utf-8')) if g['name']]
    maps = {n: load_map(n) for n in MAPS}
    ok = total = sure_ok = sure = 0
    for p in paths:
        with open(p, encoding='utf-8') as f:
            scan = list(csv.DictReader(f))
        with open(os.path.splitext(p)[0] + '.where.csv', encoding='utf-8') as f:
            where = list(csv.DictReader(f))
        a = b = c = d = 0
        for s, wv in zip(scan, where):
            said = room_of(s.get('room', ''), groups)
            if not said or not wv['map']:
                continue
            hit = room_at(maps[wv['map']], float(wv['x']), float(wv['y'])) == said
            a, b = a + hit, b + 1
            if float(wv['score']) >= SURE:
                c, d = c + hit, d + 1
        print(f'{os.path.basename(p)}：全部 {a}／{b}（{a / max(1, b):.0%}）；分數夠的 {c}／{d}（{c / max(1, d):.0%}）')
        ok, total, sure_ok, sure = ok + a, total + b, sure_ok + c, sure + d
    print(f'合計：全部 {ok}／{total}（{ok / max(1, total):.0%}）；分數夠的（留 {sure / max(1, total):.0%}）{sure_ok}／{sure}（{sure_ok / max(1, sure):.0%}）')
    return ok, total


if __name__ == '__main__':
    if sys.argv[1] == 'check':
        check(sys.argv[2:])
    else:
        print(sys.argv[1], '找了 %d 幀，跟丟重找 %d 次' % run(sys.argv[1]))
