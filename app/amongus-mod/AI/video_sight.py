

# 主掃描（video_scan.py）每幀存了名字標籤在畫面上的位置，但沒存那是誰。這裡每秒抽一幀，把名字標籤裁下來放大，
# 用 Windows 內建的文字辨識（winocr.ps1）讀，跟這一輪結束時那場會議的名牌名字（video_chat.py 的 <影片>.chat.jsonl）比，對得上才算看到那個人。
# 位置＝他自己在地圖上的位置（video_where.py）＋那個名字標籤離他自己名字的偏移；他自己的位置不確定時只記離他幾格。
# 一輪＝會議開始前連著在走路的那一段（報告鍵在畫面上；中間斷 GAP 秒內接起來——做任務、開地圖；斷更久＝上一場會議、上一局結束）。
# 存成 <影片>.sight.jsonl：每場會議一行 {start, from（這一輪從幾秒開始）, secs（這一輪他在走路幾秒）,
#   seen: {名牌: [[秒, x, y, 房間, 在他右邊幾格, 在他上面幾格]…]}（x、y、房間不知道時是 null；同一秒兩個人差幾格用後兩個數字算）}
# 用法（在 AI 資料夾裡）：python video_sight.py 影片.webm    python video_sight.py selftest
import csv
import json
import os
import shutil
import sys
import tempfile

import cv2
import numpy as np

from safe_write import TIME_SLACK, evenly, fresh, moment, new_file, retrieve, time_gap
from video_chat import TMP, ocr, save_crop, speaker
from video_scan import ME, parse_names
from video_where import SURE, load_map, room_at

HZ = 5            # video_scan.py 每秒取幾幀
EVERY = 5         # 每幾幀看一次（1 秒一次）
GAP = 20          # 走路中間斷多久以內算同一輪（秒）
PX_PER_UNIT = 120  # 720p 畫面上遊戲裡 1 格是幾 px
PAD = 16          # 名字標籤左右多裁幾 px（主掃描量的寬度常少頭尾一個字母）


# 名字標籤那一小塊變成給文字辨識讀的圖：亮又不彩色的（白字；背景的地板、人都比較暗或有顏色）變黑字白底，放大 4 倍

def label_image(crop):
    hi, lo = crop.max(axis=2).astype(np.float32), crop.min(axis=2).astype(np.float32)
    ink = np.clip((hi - 150) / 80, 0, 1) * np.clip(1 - (hi - lo - 60) / 80, 0, 1)
    return cv2.resize((255 - ink * 255).astype(np.uint8), None, fx=4, fy=4, interpolation=cv2.INTER_CUBIC)


# 每場會議前那一輪是哪幾列：walking＝每列是不是在走路（報告鍵在畫面上），t＝每列的秒數，starts＝每場會議開始的秒數。
# 回傳 [(起列, 迄列（不含）)]；那場會議前沒有在走路（他已經死了）是 (i, i)
def rounds(walking, t, starts):
    out = []
    for start in starts:
        end = int(np.searchsorted(t, start))
        i = end - 1
        while i >= 0 and not walking[i] and start - t[i] < GAP:
            i -= 1
        if i < 0 or not walking[i]:
            out.append((end, end))
            continue
        first = last = i
        while i >= 0 and t[last] - t[i] < GAP:
            if walking[i]:
                last = first = i
            i -= 1
        out.append((first, end))
    return out


# 讀一部影片，存 <影片>.sight.jsonl；回傳 (場數, 讀了幾個名字標籤, 對得上名牌的幾個)
def scan(video):
    cv2.setNumThreads(1)
    base = os.path.splitext(video)[0]
    out = fresh(base + '.sight.jsonl')  # 已經讀過的不覆蓋
    with open(base + '.csv', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    with open(base + '.where.csv', encoding='utf-8') as f:
        where = list(csv.DictReader(f))
    with open(base + '.chat.jsonl', encoding='utf-8') as f:
        chats = [json.loads(line) for line in f]
    with open(base + '.meetings.csv', encoding='utf-8') as f:
        my_slots = {round(float(r['start']), 1): int(r['my_slot']) for r in csv.DictReader(f) if r.get('my_slot', '').isdigit()}
    t = np.array([float(r['t']) for r in rows])
    evenly(base + '.csv', t, HZ)
    walking = np.array([float(r['rep_n']) > 0.5 for r in rows])
    spans = rounds(walking, t, [c['start'] for c in chats])
    want = {}      # 列 → 第幾場會議
    for m, (a, b) in enumerate(spans):
        for i in range(a, b, EVERY):
            if walking[i] and rows[i]['names']:
                want[i] = m
    os.makedirs(TMP, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='sight_', dir=TMP)
    try:  # 不管怎麼離開（看完、沒看完、辨識出錯、被按掉），裁下來的小圖都清掉
        cap = cv2.VideoCapture(video)
        order = sorted(want)
        k, crops, now = 0, {}, None  # crops：檔名 → (列, x, y)；now：剛抓到的那一幀是第幾秒
        while k < len(order):
            if not cap.grab():
                break
            now = moment(cap, video, now)
            if now + 0.02 < t[order[k]]:
                continue
            i = order[k]
            k += 1
            img = retrieve(cap, video)
            if time_gap(cap, t[i]) > TIME_SLACK:  # 影片中間掉了一段、沒寫時間：這一幀不是那一列的畫面
                raise SystemExit(f'{video} 讀不到第 {t[i]:.1f} 秒的畫面：影片壞了、中間掉了一段，或沒寫時間。沒有存檔；確定影片沒問題再重跑。')
            for j, p in enumerate(parse_names(rows[i]['names'])):
                x, y, w = int(p[0]), int(p[1]), int(p[2])
                x0, x1, y0, y1 = max(0, x - w // 2 - PAD), min(1280, x + w // 2 + PAD), max(0, y - 14), min(720, y + 14)
                name = f'{i:06d}_{j:02d}.png'
                save_crop(os.path.join(tmp, name), label_image(img[y0:y1, x0:x1]))
                crops[name] = (i, x, y)
        if k < len(order):  # 該看的幀沒看完：影片打不開、壞了，或讀到一半停了，不存半份
            raise SystemExit(f'{video} 只看了 {k}／{len(order)} 幀：影片打不開、壞了，或讀到一半停了。沒有存檔；確定影片沒問題再重跑。')
        text = ocr(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    maps, matched = {}, 0
    seen = [{} for _ in chats]
    by_row = {}
    for name, (i, x, y) in crops.items():
        by_row.setdefault(i, []).append((speaker(' '.join(text.get(name, [])), chats[want[i]]['plates']), x, y))
    for i, labels in by_row.items():
        m = want[i]
        me_slot = my_slots.get(round(chats[m]['start'], 1))  # 會議畫面認到的他自己的名牌；沒認到就看名字
        if me_slot is None:
            me_slot = next((k for k, p in enumerate(chats[m]['plates']) if p and any(v.endswith('ausser') for v in p[0])), None)
        ref = next(((x, y) for s, x, y in labels if s is not None and s == me_slot), ME)
        w = where[i]
        pos = (float(w['x']), float(w['y'])) if w['map'] and float(w['score']) >= SURE else None
        mp = maps.setdefault(w['map'], load_map(w['map'])) if pos else None
        for s, x, y in labels:
            if s is None or s == me_slot:
                continue
            matched += 1
            dx, dy = (x - ref[0]) / PX_PER_UNIT, -(y - ref[1]) / PX_PER_UNIT
            at = (round(pos[0] + dx, 1), round(pos[1] + dy, 1)) if pos else (None, None)
            seen[m].setdefault(s, []).append([round(float(t[i]), 1), at[0], at[1], room_at(mp, *at) if pos else None, round(dx, 1), round(dy, 1)])
    with new_file(out) as f:
        for m, c in enumerate(chats):
            a, b = spans[m]
            f.write(json.dumps({'start': c['start'], 'from': round(float(t[a]), 1) if a < b else None, 'secs': round(float(walking[a:b].sum()) / HZ, 1),
                                'seen': {str(s): v for s, v in sorted(seen[m].items())}}, ensure_ascii=False) + '\n')
    return len(chats), len(crops), matched


# 自我檢查：一輪從哪裡算起（斷 20 秒以上＝上一場會議或上一局）；回傳 None（錯了丟 AssertionError）
def selftest():
    t = np.arange(0, 200, 0.2)
    walking = np.zeros(len(t), bool)
    walking[(t >= 10) & (t < 40)] = True     # 上一輪
    walking[(t >= 100) & (t < 130)] = True   # 這一輪，中間做任務 8 秒
    walking[(t >= 138) & (t < 160)] = True
    (a, b), (c, d), (e, f) = rounds(walking, t, [40.0, 160.0, 190.0])
    assert (round(t[a]), round(t[b])) == (10, 40), (t[a], t[b])
    assert (round(t[c]), round(t[d])) == (100, 160), (t[c], t[d])
    assert e == f, '會議前 20 秒內沒在走路（他死了）：沒有這一輪'
    print('selftest ok')


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    if sys.argv[1:2] == ['selftest']:
        selftest()
    else:
        for v in sys.argv[1:]:
            print(os.path.basename(v), '%d 場，讀了 %d 個名字標籤，對得上名牌 %d 個' % scan(v), flush=True)
