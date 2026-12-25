
# 每場會議的結果——最後被投出去的畫面正中間打的那一句：




# 字在畫面正中間一個字母一個字母打出來（Skeld 的太空、Fungle 的海都同一個位置）。投出內鬼那場常常整局直接結束，按鈕回來時已經是下一局，
# 所以每場會議從開場到按鈕回來整段每 0.4 秒取一幀找這幾句，各句留最高分。

# （綠字，比綠色程度才不會跟他自己發話時的黑字名字搞混；聊天室關著時看不到，打開時才第一次看到，常比真的投晚很多）。


# 倒讚的顏色跟著他的顏色變，比邊緣（Sobel）不比亮度。標題（Who Is The Impostor? 或 Voting Results）看得到＝名牌沒被聊天室蓋住。

# 只算同一場投票畫面上原本沒有的（名牌花紋本來就有青色的不算），結算的幾幀取最多的（小人一個一個跳出來、最後會淡出）。

# 樣板放大 1～1.5 倍比，只比圓圈裡面）；他自己是哪個名牌看名字 Mausser（白字，當內鬼時是紅字，兩個樣板比邊緣）。開場是報屍體還是緊急按鈕看主掃描。
# 存成 <影片>.meetings.csv：開始秒、結束秒、結果、各句的分數、投票開始、聊天室看到他投了、他投給誰（名牌編號 0～14 或 skip，看不到空著）、
# 他投了（SKIP VOTE 鍵不見，離開場幾秒）、結算的票數（15 個名牌＋跳過，空白隔開，沒看到結算空著）、倒讚最高分和比投前高多少（對答案用）、
# 開場（body 報屍體、button 緊急按鈕）、開會的人（有擴音器的名牌）、他自己的名牌。
# 用法（在 AI 資料夾裡）：python video_meetings.py make             → 從 DJHLl8N_--M 的五個時刻切樣板（做一次就好）
#                        python video_meetings.py 影片1.webm …    → 找每場會議的結果
#                        python video_meetings.py selftest
import csv
import os
import sys

import cv2
import numpy as np

from safe_write import TIME_SLACK, evenly, fresh, moment, new_file, retrieve
from video_scan import TPL_DIR, load_tpl, make_tpl, measure

HZ = 5               # video_scan.py 的 .csv 每秒幾幀
STEP = 0.4           # 會議裡每幾秒看一幀（字打完會停 2～3 秒）
BAND = (330, 392)    # 那一句在畫面上的上下界
SURE = 0.6           # 樣板相似度到這個才算看到那一句
MIN_MEETING = 20     # 報告鍵不見這麼多秒以上才算一場會議（開場前 10 秒內有報屍體或緊急按鈕的開場）
# 樣板：名字、從 DJHLl8N_--M 哪一秒切、中心 x、y、半寬、半高（字的左右邊界用亮的像素量過）
TEMPLATES = [('ej_imp', 135.5, 726, 361, 138, 23),     # was An Impostor.
             ('ej_not', 1727.0, 734, 361, 168, 23),    # was not An Impostor.
             ('ej_none', 2142.0, 599, 361, 163, 23),   # No one was ejected.
             ('ej_skip', 525.5, 809, 361, 77, 23),     # (Skipped)
             ('ej_tie', 2142.0, 809, 361, 37, 23),     # (Tie)
             ('vote_ends', 3145.0, 993, 628, 90, 13),  # Voting Ends In:（討論時是 Voting Begins In，只有 0.78 像）
             ('who_is', 100.0, 669, 97, 240, 22),      # 投票畫面的標題 Who Is The Impostor?
             ('vote_res', 124.4, 670, 98, 156, 22),    # 結算畫面的標題 Voting Results
             ('skip_vote', 74.3, 193, 625, 63, 12)]    # 左下角 SKIP VOTE 鍵（他還沒投才有）
EJ_OUT = ('ej_out', '9RiTOmb8TbU', 1907.5, 722, 361, 97, 23)
NAMES = [t[0] for t in TEMPLATES[:5]] + [EJ_OUT[0]]
NONE_SURE = 0.85
PLATE_X = [136, 484, 832]               # 會議畫面名牌的左緣（3 欄）
PLATE_Y = [142, 233, 325, 416, 507]     # 名牌的上緣（5 列）；名牌編號＝列×3＋欄
# 名牌上要找的東西在名牌哪裡（離名牌左上角的左、上、右、下）、上下左右多找幾格
PLATE_BOXES = {'thumb': ((274, -12, 318, 46), 8),   # 倒讚
               'mega': ((306, -9, 332, 17), 17),    # 擴音器（大的那個中心偏左上 5、6 格，放大 1.5 倍也要找得到）
               'name': ((155, 22, 250, 46), 6),     # 名字 Mausser（名字置中，字一樣長位置就一樣）
               'dead': ((8, 2, 92, 70), 6)}         # 死掉的人頭像上的暗紅色叉叉（比紅色程度的形狀，紅色的活人是一整塊）
# 名牌上的樣板：名字、哪一種、從哪部影片哪一秒切、第幾號名牌上的
PLATE_CUTS = [('thumb', 'thumb', 'DJHLl8N_--M', 108.0, 3),         # 白色倒讚
              ('thumb_dark', 'thumb', 'DJHLl8N_--M', 3058.6, 2),   # 深灰色倒讚（只用白色樣板時深色倒讚只有 0.40～0.55，跟沒倒讚的 0.39 太近）
              ('mega', 'mega', 'DJHLl8N_--M', 1379.2, 2),          # 擴音器（小的那個）
              ('name', 'name', 'DJHLl8N_--M', 108.0, 0),           # 白字 Mausser
              ('name_red', 'name', '9RiTOmb8TbU', 119.0, 6),       # 他當內鬼時自己的紅字 Mausser（淺色名牌）
              ('name_red2', 'name', 'UHzrOQcaQh0', 447.6, 6),      # 紅字放在青綠色名牌上（跟淺色名牌上的邊緣不像，只有 0.6～0.7）
              ('dead_x', 'dead', 'FosOSASfgNU', 243.0, 10)]        # 死掉的人的紅叉叉
DEAD_SURE = 0.5
EMPTY_SPREAD = 8                        # 沒人的格子只有面板底色（亮度標準差 0～1），有名牌的 17 以上
MEGA_SCALES = (1.0, 1.25, 1.5)          # 擴音器會一大一小（直徑 26 和 39 像素左右）
MEGA_SURE = 0.65
NAME_SURE = 0.8                         # 他的名字 0.83～1.0，別人的名牌最高 0.67
THUMB_SURE = 0.45
THUMB_RISE = 0.15                       # 而且要比他投之前高這麼多：有些名牌花紋整場都有 0.51～0.54（深色樣板），倒讚是他投了才冒出來的
SHOWN = {'who_is': 0.9, 'vote_res': 0.9,  # 相似度到這個才算看得到：標題看得到 0.95～1.0，被蓋住 0.2 以下；
         'skip_vote': 0.7}
SKIP_AREA = (250, 550, 608, 642)        # 結算畫面跳過的小人那條（左、右、上、下）
VOTE_BAND, VOTE_SURE = (605, 655), 0.9
ME_GREEN = (3145.0, 279, 307, 369, 485)
ME_BAND, ME_SURE = (20, 620), 0.85       # 聊天室的範圍；別人的綠字名字最多 0.70 像


# 一幀的綠色程度（綠減紅藍的平均，0～1）：系統訊息的綠字亮，一般的黑字、白底都暗；回傳 float32
def green(img):
    b, g, r = (img[:, :, k].astype(np.float32) for k in range(3))
    return np.clip((g - (r + b) / 2) / 128, 0, 1)


# 紅色程度（紅減綠、藍裡大的那個，0～1）：死掉的人頭像上蓋著暗紅色的叉叉；回傳 float32
def redness(img):
    b, g, r = (img[:, :, k].astype(np.float32) for k in range(3))
    return np.clip(r - np.maximum(g, b), 0, 255) / 255


# 15 格名牌那一塊的亮度標準差（沒人的格子只有面板底色）；回傳 15 個數字
def plate_spread(gray):
    return [float(gray[y + 6:y + 66, x + 6:x + 315].std() * 255) for y in PLATE_Y for x in PLATE_X]


# 這場會議活著幾個人（有名牌、頭像沒有紅叉叉的格子，含他自己）；dead、spread 是整場各格叉叉的最高分、標準差的最大值。回傳 int
def alive_count(dead, spread):
    return int(sum(1 for d, s in zip(dead, spread) if s >= EMPTY_SPREAD and d < DEAD_SURE))



def edges(gray):
    g = cv2.GaussianBlur(gray, (3, 3), 0)
    return cv2.magnitude(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))


# 15 個名牌上 kind 那一塊像不像樣板（幾個樣板取最像的）；img 是邊緣圖或灰階圖，tpls 是 [(樣板, 遮罩或 None)]；回傳 15 個相似度
def plate_scores(img, tpls, kind):
    (x0, y0, x1, y1), pad = PLATE_BOXES[kind]
    out = []
    for y in PLATE_Y:
        for x in PLATE_X:
            area = img[y + y0 - pad:y + y1 + pad, x + x0 - pad:x + x1 + pad]
            out.append(max(float(np.nan_to_num(cv2.matchTemplate(area, t, cv2.TM_CCOEFF_NORMED, mask=m), nan=0, posinf=0, neginf=0).max())
                           for t, m in tpls))
    return out


# 讀名牌上的樣板；擴音器只比圓圈裡面、放大幾種大小；回傳 {種類: [(樣板, 遮罩或 None)]}
def load_plate_tpls():
    out = {}
    for name, kind, _, _, _ in PLATE_CUTS:
        t = np.load(os.path.join(TPL_DIR, name + '.npy'))
        if kind == 'mega':
            r = t.shape[0] / 2
            yy, xx = np.mgrid[:t.shape[0], :t.shape[1]]
            ring = ((xx + 0.5 - r) ** 2 + (yy + 0.5 - r) ** 2 <= (r - 1) ** 2).astype(np.float32)
            out[kind] = [(cv2.resize(t, None, fx=s, fy=s), (cv2.resize(ring, None, fx=s, fy=s) > 0.5).astype(np.float32)) for s in MEGA_SCALES]
        else:
            out.setdefault(kind, []).append((t, None))
    return out


# 投票小人臉上的淡藍色面罩（匿名房間的灰小人也是）；回傳布林陣列。跟青色小人的身體分開（不然會黏成一大塊、陰影又被多數）：
# 面罩藍不比綠少（身體綠比藍多）、紅有藍的七成以上（面罩 0.71～0.81，身體下緣的陰影 0.44～0.57）
def visor(img):
    b, g, r = (img[:, :, k].astype(np.int16) for k in range(3))
    return (g - r > 20) & (b - r > 20) & (g > 100) & (b > 100) & (b + 4 >= g) & (r * 100 >= b * 65)


# 結算畫面每個名牌下緣和跳過那條各有幾個小人；回傳 16 個數字（15 個名牌，最後一個是跳過）。
# 一個面罩算一個小人：青色、大小像面罩、外面一圈至少三成是黑邊（白色小人的身體會佔掉一些），而且跟 base（同一場的投票畫面）比真的變了

def ballots(img, base):
    areas = [(x + 85, x + 325, y + 44, y + 70) for y in PLATE_Y for x in PLATE_X] + [SKIP_AREA]
    ring_k = np.ones((3, 3), np.uint8)
    out = []
    for x0, x1, y0, y1 in areas:
        a = img[y0:y1, x0:x1]
        n, lab, st, _ = cv2.connectedComponentsWithStats(visor(a).astype(np.uint8))
        dark = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY) < 100
        changed = np.abs(a.astype(np.int16) - base[y0:y1, x0:x1].astype(np.int16)).max(axis=2)
        count = 0
        for k in range(1, n):
            _, _, w, h, area = st[k]
            if not (6 <= w <= 20 and 4 <= h <= 12 and area >= 12):
                continue
            blob = lab == k
            ring = (cv2.dilate(blob.astype(np.uint8), ring_k, iterations=2) > 0) & ~blob
            count += dark[ring].mean() >= 0.3 and changed[blob | ring].mean() >= 40
        out.append(int(count))
    return out



def lit(img):
    return float(img[140:600, 130:1160].mean())


# 從整場的紀錄判斷他投給誰：他投了以後哪個名牌冒出倒讚就是那個人（best＝投了以後各名牌倒讚的最高分，pre＝投之前的，
# 名牌花紋本來就像倒讚的不算）；SKIP VOTE 鍵出現過、不見以後名牌沒被蓋住看了 2 幀以上都沒有倒讚＝跳過
# （時間到了還沒投也回 skip，那場 voted_at 空著，train_values.py 分開算）；他死了（沒有 SKIP VOTE 鍵）或一直被聊天室蓋住回傳 ''
def my_vote(best, pre, seen_skip, clear_after):
    rise = best - pre
    k = int(np.argmax(np.where(best >= THUMB_SURE, rise, -1)))
    if best[k] >= THUMB_SURE and rise[k] >= THUMB_RISE:
        return k
    return 'skip' if seen_skip and clear_after >= 2 else ''


# 存一個 .npy 樣板；已經有就不做（既有的會議檔是照舊樣板算的）。回傳有沒有存
def save_npy(name, data):
    path = os.path.join(TPL_DIR, name + '.npy')
    if os.path.exists(path):
        print('樣板', name, '已經有了，沒有動（要重做請先把舊檔移到別的資料夾）')
        return False
    with new_file(path, binary=True) as f:
        np.save(f, data)
    return True


# 切樣板（已經有的不重切、不覆蓋）；回傳 None
def make():
    cap = cv2.VideoCapture(r'D:\wanwan\amongus\videos\DJHLl8N_--M.webm')
    for name, t, cx, cy, hw, hh in TEMPLATES:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        _, img = cap.read()
        if make_tpl(img, name, cx, cy, hw, hh, False):
            print('樣板', name)
    t, y0, y1, x0, x1 = ME_GREEN
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
    _, img = cap.read()
    if save_npy('me_voted', green(img)[y0:y1, x0:x1]):
        print('樣板 me_voted（綠色程度）')
    name, vid, t, cx, cy, hw, hh = EJ_OUT
    other = cv2.VideoCapture(os.path.join(r'D:\wanwan\amongus\videos', vid + '.webm'))
    other.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
    if make_tpl(other.read()[1], name, cx, cy, hw, hh, False):
        print('樣板', name)
    for name, kind, vid, t, slot in PLATE_CUTS:  # 擴音器比灰階（圖示不透明、顏色固定）、叉叉比紅色程度，倒讚和名字比邊緣（顏色會變）
        src = cv2.VideoCapture(os.path.join(r'D:\wanwan\amongus\videos', vid + '.webm'))
        src.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        img = src.read()[1]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
        feature = {'mega': gray, 'dead': redness(img)}.get(kind)
        (x0, y0, x1, y1), _ = PLATE_BOXES[kind]
        x, y = PLATE_X[slot % 3], PLATE_Y[slot // 3]
        if save_npy(name, (edges(gray) if feature is None else feature)[y + y0:y + y1, x + x0:x + x1]):
            print('樣板', name)


# 一部影片 .csv 裡的會議：報告鍵不見 MIN_MEETING 秒以上、開頭 10 秒內有開場（報屍體或緊急按鈕）；
# 回傳 [(開始秒, 結束秒, 'body' 報屍體或 'button' 緊急按鈕)]
def meetings(path):
    with open(path, encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    t = np.array([float(r['t']) for r in rows])
    evenly(path, t, HZ)
    gone = np.array([float(r['rep_n']) <= 0.5 for r in rows])
    body, button = (np.array([float(r[k]) for r in rows]) for k in ('body_n', 'emerg_n'))
    out, i = [], 0
    while i < len(rows):
        if not gone[i]:
            i += 1
            continue
        j = i
        while j < len(rows) and gone[j]:
            j += 1
        a, b = max(0, i - 2 * HZ), i + 10 * HZ
        if (j - i) / HZ >= MIN_MEETING and max(body[a:b].max(), button[a:b].max()) > 0.8:
            out.append((float(t[a]), float(t[j - 1]), 'body' if body[a:b].max() >= button[a:b].max() else 'button'))
        i = j
    return out


# 從各句的最高分判斷結果；回傳 'impostor'（投出內鬼）、'innocent'（投出不是內鬼的人）、'ejected'（投出了人、房間沒公布身分）、

def outcome(score):
    if score['ej_none'] >= NONE_SURE:
        return 'tie' if score['ej_tie'] > score['ej_skip'] else 'skipped'
    if max(score['ej_not'], score['ej_imp']) >= SURE:
        return 'innocent' if score['ej_not'] > score['ej_imp'] else 'impostor'
    return 'ejected' if score['ej_out'] >= SURE else ''


# 一場會議的畫面沒讀完就停（不存半份結果）：frames 是看了幾幀、skip 是從開場到讀完為止相鄰兩幀最久隔了幾秒、last 是最後讀到第幾秒、ok 是最後一次還讀不讀得到。
# 一幀都沒看到、中間（含開頭、結尾）一次跳過超過 TIME_SLACK 秒，或影片讀不下去的地方離這場結束還超過 TIME_SLACK 秒，就是沒讀完
# （只讀得出每幾秒一張的關鍵幀也算。既有的 849 場都在影片最後一幀之前結束）
def unread(video, start, end, frames, skip, last, ok):
    if frames and skip <= TIME_SLACK and (ok or last >= end - TIME_SLACK):
        return False
    raise SystemExit(f'{video} 的會議（{start:.0f}～{end:.0f} 秒）沒讀完：看了 {frames} 幀、讀到 {last:.0f} 秒、中間最久跳過 {skip:.1f} 秒。影片打不開、壞了，或讀到一半停了。'
                     '沒有存檔；確定影片沒問題再重跑。')


# 找一部影片每場會議的結果，存 <影片>.meetings.csv；回傳 [(開始, 結束, 結果)]
def scan(video):
    base = os.path.splitext(video)[0]
    out = fresh(base + '.meetings.csv')  # 已經讀過的不覆蓋：聊天、看到誰和數值訓練都接在它後面
    cv2.setNumThreads(1)
    tpls = {n: load_tpl(n) for n in NAMES + ['vote_ends', 'who_is', 'vote_res', 'skip_vote']}
    me_tpl = np.load(os.path.join(TPL_DIR, 'me_voted.npy'))
    plate_tpls = load_plate_tpls()
    cap = cv2.VideoCapture(video)
    rows = []
    for start, end, kind in meetings(base + '.csv'):
        score = dict.fromkeys(NAMES, 0.0)
        vote = me = ''
        best, pre, seen_skip, gone, clear_after, plain, count = np.zeros(15), np.zeros(15), False, None, 0, None, None
        mega, mine = np.zeros(15), np.zeros(15)  # 各名牌擴音器、他名字的最高分
        dead, spread = np.zeros(15), np.zeros(15)  # 各格紅叉叉的最高分、名牌那塊亮度標準差的最大值
        cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
        nxt, frames, skip, last, t = start, 0, 0.0, start, None
        while True:
            ok = cap.grab()
            t = moment(cap, video, t) if ok else last
            skip = max(skip, t - last)
            if not ok or t > end + 1:
                break
            last = t
            if t < nxt:
                continue
            nxt, frames = t + STEP, frames + 1
            img = retrieve(cap, video)
            gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
            for n in NAMES:
                score[n] = max(score[n], measure(gray, tpls[n], None, BAND)[0])
            if vote == '' and measure(gray, tpls['vote_ends'], None, VOTE_BAND)[0] >= VOTE_SURE:
                vote = round(t - start, 1)
            if me == '' and vote != '':
                g = green(img[ME_BAND[0]:ME_BAND[1]])
                if float(np.nan_to_num(cv2.matchTemplate(g, me_tpl, cv2.TM_CCOEFF_NORMED)).max()) >= ME_SURE:
                    me = round(t - start, 1)
            shown = {n: measure(gray, tpls[n], (int(tpls[n]['cx']), int(tpls[n]['cy'])))[0] >= sure for n, sure in SHOWN.items()}
            if shown['skip_vote']:
                seen_skip, gone, clear_after = True, None, 0
            elif seen_skip and gone is None:
                gone = '' if shown['vote_res'] else round(t - start, 1)  # 鍵不見的第一幀已經是結算＝時間到了還沒投
            if shown['who_is'] or shown['vote_res']:
                e = edges(gray)
                th = plate_scores(e, plate_tpls['thumb'], 'thumb')
                mega = np.maximum(mega, plate_scores(gray, plate_tpls['mega'], 'mega'))
                mine = np.maximum(mine, plate_scores(e, plate_tpls['name'], 'name'))
                dead = np.maximum(dead, plate_scores(redness(img), plate_tpls['dead'], 'dead'))
                spread = np.maximum(spread, plate_spread(gray))
                if seen_skip and not shown['skip_vote']:  # 他投了以後
                    best = np.maximum(best, th)
                    clear_after += 1
                else:
                    pre = np.maximum(pre, th)
            if shown['who_is']:
                plain = img
            elif shown['vote_res'] and plain is not None and lit(img) >= 0.95 * lit(plain):  # 結算最後淡出變暗的幀不數（整片都跟投票畫面不一樣）
                b = ballots(img, plain)
                count = b if count is None else np.maximum(count, b)
        unread(video, start, end, frames, skip, last, ok)
        rows.append([round(start, 1), round(end, 1), outcome(score), *(round(score[n], 2) for n in NAMES), vote, me,
                     my_vote(best, pre, seen_skip, clear_after), gone or '', '' if count is None else ' '.join(map(str, count)),
                     round(float(best.max()), 2), round(float((best - pre)[best.argmax()]), 2),
                     kind, int(mega.argmax()) if mega.max() >= MEGA_SURE else '', int(mine.argmax()) if mine.max() >= NAME_SURE else '',
                     alive_count(dead, spread) if spread.max() > 0 else ''])
    with new_file(out, newline='') as f:
        w = csv.writer(f)
        w.writerow(['start', 'end', 'outcome', *NAMES, 'vote_start', 'me_voted', 'my_vote', 'voted_at', 'ballots', 'thumb', 'thumb_rise',
                    'kind', 'caller', 'my_slot', 'alive'])
        w.writerows(rows)
    return [r[:3] for r in rows]


# 自己檢查結果的判斷；回傳 None（錯了丟 AssertionError）
def selftest():
    z = dict.fromkeys(NAMES, 0.1)
    assert outcome(dict(z, ej_none=0.9, ej_skip=0.8)) == 'skipped'
    assert outcome(dict(z, ej_none=0.9, ej_tie=0.85, ej_skip=0.5)) == 'tie'
    assert outcome(dict(z, ej_none=0.9)) == 'skipped'                    # 括號沒看清楚：大多是跳過
    assert outcome(dict(z, ej_not=1.0, ej_imp=0.73)) == 'innocent'
    assert outcome(dict(z, ej_imp=1.0, ej_not=0.62)) == 'impostor'        # 反過來也是
    assert outcome(dict(z, ej_imp=0.8)) == 'impostor'
    assert outcome(z) == ''
    assert outcome(dict(z, ej_none=0.72, ej_out=0.97)) == 'ejected'
    assert outcome(dict(z, ej_none=1.0, ej_out=1.0, ej_skip=1.0)) == 'skipped'
    best, pre = np.full(15, 0.2), np.full(15, 0.2)
    assert my_vote(best, pre, True, 5) == 'skip'               # 投了、名牌看得到、都沒有倒讚
    assert my_vote(best, pre, True, 1) == ''                    # 投了以後只看到一幀：不夠
    assert my_vote(best, pre, False, 5) == ''                   # 沒看過 SKIP VOTE 鍵（死了或一直被蓋住）
    best[13] = pre[13] = 0.52                                   # 名牌花紋整場都像倒讚：不算
    assert my_vote(best, pre, True, 5) == 'skip'
    best[7] = 0.8
    assert my_vote(best, pre, True, 0) == 7                     # 投了以後冒出倒讚就是投那個人
    plain = np.full((720, 1280, 3), 160, np.uint8)
    img = plain.copy()

    def mask_at(im, x, y):  # 畫一個面罩：黑邊裡面青色
        im[y - 2:y + 10, x - 2:x + 14] = (30, 30, 30)
        im[y:y + 8, x:x + 12] = (220, 210, 150)
    mask_at(img, 484 + 95, 142 + 52)          # 第 1 號名牌下緣一個
    mask_at(img, 484 + 125, 142 + 52)         # 第 1 號名牌第二個
    mask_at(img, 280, 620)                    # 跳過那條一個
    mask_at(plain, 136 + 95, 233 + 52)        # 第 3 號名牌花紋本來就有的：不算
    mask_at(img, 136 + 95, 233 + 52)
    img[325 + 52:325 + 60, 832 + 95:832 + 107] = (220, 210, 150)  # 第 8 號名牌新出現的青色但沒有黑邊：不算
    assert ballots(img, plain) == [0, 2] + [0] * 13 + [1], ballots(img, plain)
    # 活著幾個人：13 格有名牌（最後 2 格空的），其中 3 格有紅叉叉
    assert alive_count([0.9] * 3 + [0.1] * 12, [30] * 13 + [0.5] * 2) == 10
    print('selftest ok')


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    if sys.argv[1:2] == ['make']:
        make()
    elif sys.argv[1:2] == ['selftest']:
        selftest()
    else:
        for v in sys.argv[1:]:
            res = scan(v)
            print(os.path.basename(v), len(res), '場：', '、'.join(f'{r[0]:.0f}s {r[2] or "?"}' for r in res), flush=True)
