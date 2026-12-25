# 從 YouTube 真人實況影片一幀一幀讀出：右下角按鈕亮不亮、畫面裡看得到幾個人（數名字標籤）、

# 只認 1280x720 的電腦版畫面（按鈕位置寫死），影片用 yt-dlp 抓 720p。
# 用法（在 AI 資料夾裡）：
#   python video_scan.py scan 影片.webm [每秒幾幀=5]        → 影片旁邊存同名 .csv，每幀一列
#   python video_scan.py show 影片.webm 輸出.png 秒1 秒2 …   → 把這些時間點認到的東西畫出來（對答案用）
#   python video_scan.py make 影片.webm 名字 秒 x y 半寬 半高 [band] → 做樣板（band：開會開場的字，會左右滑動，整條找）
import csv
import os
import sys

import cv2
import numpy as np

from safe_write import frame_rate, fresh, new_file, only_me, retrieve, time_gap, whole

HERE = os.path.dirname(os.path.abspath(__file__))
TPL_DIR = os.path.join(HERE, 'video_tpl')
COLS = [945, 1065, 1185]  # 右下角按鈕 2 排 x 3 格，每格字的中心
ROWS = [563, 683]
PAD = 4                   # 按鈕字對位置時上下左右各找幾格
BAND = (170, 310)         # 開會開場那條白帶的上下界
# 要量的東西：欄名 → (樣板, 字的中心；None 表示整條白帶找)
CHECKS = {
    'rep': ('report', (COLS[1], ROWS[1])),
    'kill': ('kill', (COLS[2], ROWS[0])),
    'acid': ('acid', (COLS[2], ROWS[0])),
    'vent0': ('vent', (COLS[0], ROWS[0])),
    'vent1': ('vent', (COLS[1], ROWS[0])),
    'sab': ('sabotage', (COLS[0], ROWS[1])),
    'body': ('body', None),
    'emerg': ('emergency', None),
    # 內鬼職業的能力（上排中間）：變形者 SHIFT→UNSHIFT（變身中）、魅影 VANISH→APPEAR（隱形中）
    'shift': ('shift', (COLS[1], ROWS[0])),
    'unshift': ('unshift', (COLS[1], ROWS[0])),
    'vanish': ('vanish', (COLS[1], ROWS[0])),
    'appear': ('appear', (COLS[1], ROWS[0])),
    # 船員職業的能力（下排左邊，內鬼是破壞鍵那格）：工程師 VENT、科學家 VITALS、追蹤者 TRACK
    'event': ('vent', (COLS[0], ROWS[1])),
    'vitals': ('vitals', (COLS[0], ROWS[1])),
    'track': ('track', (COLS[0], ROWS[1])),
}
# 後來加的、只掃需要的影片的（python video_scan.py extra 影片 組名 → 存成 <影片>.<組名>.csv，時間點跟主掃描一樣，每個樣板一欄 <樣板>_n）：
# 位置固定的給 (x, y)；不固定的給 (上界, 下界, 'band') 整條橫著找
#   vpanel：科學家打開的生命徵象面板（面板下緣的 SIMSONG 字樣；Skeld 沒有生命徵象室，看到就是科學家自己開的）
#   tasks：緊急按鈕的面板（下面黃黑條紋的底座）、小遊戲左上角的圓形 X 關閉鈕（任務、生命徵象、緊急按鈕面板都有，位置隨面板大小不同）

#     偵探的筆記（NOTES 面板右上的 SUSPECTS 字樣）。管理室的地圖 30 部影片裡沒看他開過（管理室開的面板都是刷卡、輸入密碼的任務）
EXTRA = {'vpanel': [('vpanel', (633, 655))],
         'tasks': [('epanel', (640, 467)), ('xbtn', (0, 200, 'band'))],
         'tools': [('cams', (568, 600)), ('notes', (913, 216))]}


# 量一個額外的樣板：where 是 (x, y) 或 (上界, 下界, 'band')；回傳相似度
def measure_extra(gray, t, where):
    return measure(gray, t, None, where[:2]) if len(where) == 3 else measure(gray, t, where)
# 名字標籤不找的區域（x0, y0, x1, y1）：上面的任務條和圖示、右下按鈕、下面中間的房間名和延遲、左下的通知（某某離開了）、最左邊的任務分頁
NO_NAMES = [(0, 0, 1280, 48), (1080, 0, 1280, 70), (860, 440, 1280, 720), (380, 650, 900, 720), (0, 560, 420, 720), (0, 0, 32, 720)]
ME = (640, 283)
ME_BOX = (130, 110)       # 離這裡這麼近的才算他自己（鏡頭跟得慢，走動時左右會偏到 100px 左右）
NAME_TO_BODY = 70         # 名字中心到人身體中心的距離（px）
COOL = (1135, 470, 1235, 550)  # 殺人鍵圖示那塊（冷卻數字疊在這裡）
COOL10 = (1015, 470, 1115, 550)  # 上排中間（內鬼的能力鍵）的圖示那塊
COOL01 = (895, 590, 995, 670)    # 下排左邊（船員的能力鍵）的圖示那塊
SABMAP = (200, 100, 1080, 620)
ROOM = (400, 640, 880, 680)      # 畫面下方正中間的房間名（走廊上沒有）
ROOM_DOWN = 6                    # 房間名的字形縮小幾倍存（80x6 格）


# 讀一個樣板；回傳 dict（tpl、mask、cx、cy、band）
def load_tpl(name):
    d = np.load(os.path.join(TPL_DIR, name + '.npz'))
    return {k: d[k] for k in d.files}


# 做一個樣板：亮的字往外擴 3 格當遮罩（只比字和黑邊，不比背景）；band 的整塊比。這個樣板的 .npz 或 .png 已經有了就不做（回 False）：
# 既有的影片衍生檔都是照舊樣板算的，蓋掉以後對不回去
def make_tpl(img, name, cx, cy, hw, hh, band):
    npz, picture = os.path.join(TPL_DIR, name + '.npz'), os.path.join(TPL_DIR, name + '.png')
    os.makedirs(TPL_DIR, exist_ok=True)
    with only_me(npz):  # 兩個檔是一套：佔著的時候別的程序不會寫同一個樣板，所以下面看到圖在就一定是自己寫的
        if os.path.exists(npz) or os.path.exists(picture):
            print('樣板', name, '已經有了，沒有動（要重做請先把舊檔移到別的資料夾）')
            return False
        g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
        tpl = g[cy - hh:cy + hh, cx - hw:cx + hw].copy()
        if band:
            mask = np.ones_like(tpl)
        else:
            fill = (tpl > 150 / 255).astype(np.uint8)
            mask = cv2.dilate(fill, np.ones((7, 7), np.uint8)).astype(np.float32)
        ok, png = cv2.imencode('.png', (np.hstack([tpl, mask]) * 255).astype(np.uint8))
        if not ok:
            raise SystemExit(f'樣板 {name} 的圖編不出來，沒有存')
        with new_file(npz, binary=True) as f:
            np.savez(f, tpl=tpl, mask=mask, cx=cx, cy=cy, band=band)
        try:
            with new_file(picture, binary=True) as f:
                f.write(png.tobytes())
        except BaseException as e:
            # 圖沒寫成就把剛寫的 .npz 也拿掉，下次才重做得了。圖已經換上去才被中斷的話兩個檔都在、是完整的一套，不收回
            if isinstance(e, FileExistsError) or not os.path.exists(picture):
                os.remove(npz)
            raise
    return True


# 在灰階圖上找樣板；回傳 (相似度 ncc, 倍率 alpha)。alpha：這一塊是樣板的幾倍深淺——亮的按鈕約 1（紅色警報時約 0.6），
# 暗的（半透明）約 0.3，跟背景花紋無關
def measure(gray, t, center, band=BAND):
    th, tw = t['tpl'].shape
    if center is None:  # 位置不固定：在 band 這條（上下界）整條橫著找
        area = gray[band[0]:band[1], :]
    else:
        cx, cy = center
        area = gray[cy - th // 2 - PAD:cy + th // 2 + PAD, cx - tw // 2 - PAD:cx + tw // 2 + PAD]
    r = np.nan_to_num(cv2.matchTemplate(area, t['tpl'], cv2.TM_CCOEFF_NORMED, mask=t['mask']), nan=0.0, posinf=0.0, neginf=0.0)
    _, ncc, _, (x, y) = cv2.minMaxLoc(r)
    m = t['mask'] > 0
    c, tp = area[y:y + th, x:x + tw][m], t['tpl'][m]
    tz = tp - tp.mean()
    alpha = float(((c - c.mean()) * tz).sum() / ((tz * tz).sum() + 1e-6))
    return float(ncc), alpha


# 畫面是不是蓋著紅色警報（反應爐、氧氣被破壞時一閃一閃）：整張的紅比綠藍多很多
def red_alert(img):
    b, g, r = (img[::8, ::8, k].astype(int) for k in range(3))
    return float((r - (g + b) / 2).mean()) > 45


# 一張圖裡像字母的小塊：亮的填色（白或紅）、筆畫細、外面一圈深色邊；回傳 [(x, y, w, h, 是不是紅字)]
def letters(img):
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    b, g, r = img[:, :, 0].astype(int), img[:, :, 1].astype(int), img[:, :, 2].astype(int)
    if red_alert(img):  # 紅色蓋上去後白字變粉紅、紅字和背景分不出來：只找白字，用綠藍兩色判斷
        white, red = (g > 125) & (b > 125) & (np.abs(g - b) < 40), np.zeros(g.shape, bool)
    else:
        white, red = (hsv[:, :, 2] > 150) & (hsv[:, :, 1] < 60), (r > 170) & (g < 80) & (b < 80)
    fill = (white | red).astype(np.uint8)
    for x0, y0, x1, y1 in NO_NAMES:
        fill[y0:y1, x0:x1] = 0
    bright = np.maximum(g, r * red)  # 白字看綠色（紅色警報時也準），紅字看紅色
    n, lab, stats, _ = cv2.connectedComponentsWithStats(fill, connectivity=8)
    dist = cv2.distanceTransform(fill, cv2.DIST_L2, 3)
    out = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if not (7 <= h <= 20 and 2 <= w <= 22 and area >= 8):
            continue
        y0, x0, y1, x1 = max(0, y - 3), max(0, x - 3), y + h + 3, x + w + 3
        sub = lab[y0:y1, x0:x1] == i
        if dist[y0:y1, x0:x1][sub].max() > 2.6:  # 筆畫太粗：螢幕、盤子、白色角色身上的色塊
            continue
        ring = cv2.dilate(sub.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool) & ~sub
        edge, inner = g[y0:y1, x0:x1][ring], bright[y0:y1, x0:x1][sub]
        if not (np.median(edge) < 120 and inner.mean() - np.median(edge) > 70):  # 字外面要有一圈深色邊
            continue
        out.append((x, y, w, h, bool(red[y0:y1, x0:x1][sub].mean() > 0.5)))
    return out


# 找名字標籤：橫著排、高度差不多、間隔小的三個以上字母算一個名字；回傳 [(中心 x, 中心 y, 寬, 高)]
def find_names(img):
    ls = sorted(letters(img), key=lambda q: q[0])
    used, out = set(), []
    for i, a in enumerate(ls):
        if i in used:
            continue
        group, last = [a], a
        for j in range(i + 1, len(ls)):
            b = ls[j]
            if j in used or b[0] - (last[0] + last[2]) > 9:
                continue
            if abs((b[1] + b[3] / 2) - (a[1] + a[3] / 2)) <= 5 and b[0] > last[0]:
                group.append(b)
                used.add(j)
                last = b
        if len(group) >= 3:
            x0, y0 = min(q[0] for q in group), min(q[1] for q in group)
            x1, y1 = max(q[0] + q[2] for q in group), max(q[1] + q[3] for q in group)
            red = sum(q[4] for q in group) * 2 > len(group)
            # 同一行、跟前一個名字只隔一點點（中間有字沒認到、或名字有空格）：併成同一個名字
            prev = next((k for k, p in enumerate(out) if abs(p[1] - (y0 + y1) / 2) <= 5 and 0 <= x0 - (p[0] + p[2] / 2) <= 22), None)
            if prev is not None:
                p = out.pop(prev)
                x0, y0 = min(x0, p[0] - p[2] / 2), min(y0, p[1] - p[3] / 2)
                x1, y1 = max(x1, p[0] + p[2] / 2), max(y1, p[1] + p[3] / 2)
                red = red or p[4]
            out.append(((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, red))
    # 任務清單開著（左上有字從最左邊開始）：清單那幾行以上、畫面左半邊都不找
    # shortcut: 清單開著時左上那塊的人會漏算；要準就改成量清單實際的寬度
    lines = [p for p in out if p[0] - p[2] / 2 < 40 and p[1] < 400]
    if lines:
        bottom = max(p[1] for p in lines) + 20
        out = [p for p in out if not (p[1] < bottom and p[0] < 560)]  # 560：留下畫面中間自己的名字
    return out


# 按鈕圖示上有沒有冷卻／倒數數字（白色粗字、外面一圈深色邊）；box 預設殺人鍵；回傳 True／False

def cooldown_shown(img, box=COOL):
    x0, y0, x1, y1 = box
    crop = img[y0:y1, x0:x1]
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    g, b = crop[:, :, 1].astype(int), crop[:, :, 0].astype(int)
    if red_alert(img):  # 紅色蓋上去後數字是粉紅的
        fill = (g > 110) & (b > 110) & (np.abs(g - b) < 40)
    else:
        fill = (hsv[:, :, 2] > 215) & (hsv[:, :, 1] < 50)
    fill = fill.astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(fill, connectivity=8)
    dist = cv2.distanceTransform(fill, cv2.DIST_L2, 3)
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if not (24 <= h <= 46 and 5 <= w <= 38 and area >= 60):  # 數字約 30px 高；滑鼠游標約 20px，不算
            continue
        sub = lab[max(0, y - 3):y + h + 3, max(0, x - 3):x + w + 3] == i
        ring = cv2.dilate(sub.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool) & ~sub
        thick = dist[max(0, y - 3):y + h + 3, max(0, x - 3):x + w + 3][sub].max()
        if 1.5 <= thick <= 7 and np.median(g[max(0, y - 3):y + h + 3, max(0, x - 3):x + w + 3][ring]) < 90:
            return True
    return False


# 畫面中間有幾成是破壞地圖那種紅（房間塗紅）；回傳 0～1（打開破壞地圖時約 0.4）
def sabotage_map(img):
    x0, y0, x1, y1 = SABMAP
    b, g, r = (img[y0:y1:4, x0:x1:4, k].astype(int) for k in range(3))
    return float(((r > 170) & (g < 80) & (b < 80)).mean())


# 房間名的字形：白字（紅色警報時是粉紅）縮小存成 16 進位字串，沒有字回空字串（之後分類成房間名用，不用重掃）
def room_sig(img):
    x0, y0, x1, y1 = ROOM
    crop = img[y0:y1, x0:x1].astype(int)
    b, g, r = crop[:, :, 0], crop[:, :, 1], crop[:, :, 2]
    white = (g > 120) & (b > 120) & (np.abs(g - b) < 40) & (r > 150) if red_alert(img) else (r > 200) & (g > 200) & (b > 200)
    white &= cv2.dilate((g < 80).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0  # 字外圈有深色邊；淺色地板沒有
    if white.sum() < 40:
        return ''
    small = cv2.resize(white.astype(np.uint8) * 255, ((x1 - x0) // ROOM_DOWN, (y1 - y0) // ROOM_DOWN), interpolation=cv2.INTER_AREA) > 60
    return np.packbits(small.flatten()).tobytes().hex()



# 回傳 (自己 (x, y) 或 None, [別人 (x, y)])
def split_me(names, impostor):
    near = [p for p in names if abs(p[0] - ME[0]) < ME_BOX[0] and abs(p[1] - ME[1]) < ME_BOX[1]]
    if impostor:  # 內鬼自己的名字一定是紅的：附近沒有紅字就當作沒認到，不拿別人的白名字頂
        near = [p for p in near if p[4]]
    me = min(near, key=lambda p: abs(p[0] - ME[0]) + abs(p[1] - ME[1])) if near else None
    others = [p for p in names if p is not me and not (me and abs(p[0] - me[0]) < 75 and abs(p[1] - me[1]) < 12)]  # 自己名字的碎片不算別人
    return (me[:2] if me else None), [p[:2] for p in others]


# 讀一幀；回傳一列 dict
def read_frame(img, tpls):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    row = {}
    for col, (name, center) in CHECKS.items():
        ncc, alpha = measure(gray, tpls[name], center)
        row[col + '_n'], row[col + '_a'] = round(ncc, 2), round(alpha, 2)
    row['alert'] = int(red_alert(img))
    row['cd'] = int(row['kill_n'] > 0.6 or row['acid_n'] > 0.6) and int(cooldown_shown(img))
    row['cd10'] = int(max(row[k + '_n'] for k in ('shift', 'unshift', 'vanish', 'appear')) > 0.6) and int(cooldown_shown(img, COOL10))
    row['cd01'] = int(max(row[k + '_n'] for k in ('event', 'vitals', 'track')) > 0.6) and int(cooldown_shown(img, COOL01))
    row['sabmap'] = round(sabotage_map(img), 3)
    row['room'] = room_sig(img)

    names = find_names(img) if row['rep_n'] > 0.5 else []  # 有報告鍵＝活著、在走路或做任務（開會、開場、結算畫面沒有）
    row['names'] = ';'.join(f'{p[0]:.0f},{p[1]:.0f},{p[2]:.0f},{int(p[4])}' for p in names)
    return row


# 把 .csv 裡存的名字讀回來；回傳 [(x, y, 寬, 0, 是不是紅字)]（跟 find_names 一樣的樣子）
def parse_names(text):
    out = []
    for p in filter(None, text.split(';')):
        x, y, w, red = p.split(',')
        out.append((float(x), float(y), float(w), 0.0, red == '1'))
    return out


# 掃整部影片，每秒取 fps 幀；存成影片旁邊的 .csv，回傳列數
def scan(video, fps=5.0, extra=None):
    out = fresh(os.path.splitext(video)[0] + ('.csv' if extra is None else f'.{extra}.csv'))  # 已經掃過的不覆蓋：訓練和後面每一步都讀它
    cv2.setNumThreads(1)  # 比對的區域很小，多執行緒沒好處；好幾部同時掃時不互搶
    tpls = {name: load_tpl(name) for name, _ in CHECKS.values()} if extra is None else {n: load_tpl(n) for n, _ in EXTRA[extra]}
    cap = cv2.VideoCapture(video)
    src = frame_rate(cap, video)
    if int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)) != 1280 or int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)) != 720:
        raise SystemExit('只認 1280x720 的影片（按鈕位置寫死）')
    # extra：只量那一組的幾欄（相似度）
    read = read_frame if extra is None else (lambda img, t: (lambda g: {n + '_n': round(measure_extra(g, t[n], w)[0], 2) for n, w in EXTRA[extra]})(
        cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255))
    rows, i, nxt, off = 0, 0, 0.0, 0.0  # off：下面的 t 跟影片自己的時間最多差幾秒
    with new_file(out, newline='') as f:  # 整部掃完才出現；掃到一半停掉不留半份 .csv
        w = None
        while cap.grab():
            t = i / src
            i += 1
            if t < nxt:
                continue
            nxt += 1 / fps
            img = retrieve(cap, video)
            off = max(off, time_gap(cap, t))
            row = {'t': round(t, 2), **read(img, tpls)}
            if w is None:
                w = csv.DictWriter(f, fieldnames=list(row))
                w.writeheader()
            w.writerow(row)
            rows += 1
            if rows % 3000 == 0:
                print(f'  {t / 60:.1f} 分鐘', flush=True)
        whole(video, i, src, cap.get(cv2.CAP_PROP_FRAME_COUNT), off)  # 沒讀完、時間對不上就停在這裡，不交付
        if rows < 2:  # 只取到第一幀時沒有別的時間可以比，上面看不出來：檔頭的每秒幾幀多寫很多倍、旁邊又沒有 .info.json 就會這樣
            raise SystemExit(f'{video} 整部只取到 {rows} 幀：檔頭的每秒幾幀寫錯了。沒有存檔；把影片重新封裝或重新下載再重跑。')
    return rows


# 把幾個時間點認到的東西畫出來存成一張圖（對答案用）
def show(video, out, times):
    tpls = {name: load_tpl(name) for name, _ in CHECKS.values()}
    cap = cv2.VideoCapture(video)
    tiles = []
    for t in times:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, img = cap.read()
        if not ok:
            continue
        row = read_frame(img, tpls)
        me, others = split_me(parse_names(row['names']), row['sab_n'] > 0.6)
        vis = img.copy()
        for x0, y0, x1, y1 in NO_NAMES:
            cv2.rectangle(vis, (x0, y0), (x1 - 1, y1 - 1), (90, 90, 90), 1)
        if me:
            cv2.circle(vis, (int(me[0]), int(me[1])), 22, (0, 255, 255), 2)
        for x, y in others:
            cv2.circle(vis, (int(x), int(y)), 22, (0, 255, 0), 2)
            cv2.line(vis, (int(x), int(y)), (int(x), int(y) + NAME_TO_BODY), (0, 255, 0), 1)
        x0, y0, x1, y1 = COOL
        cv2.rectangle(vis, (x0, y0), (x1, y1), (255, 0, 255) if row['cd'] else (120, 120, 120), 2)
        lines = [f"t={t:.1f} cd={row['cd']} alert={row['alert']}", *(f"{k}: n{row[k + '_n']:.2f} a{row[k + '_a']:.2f}" for k in CHECKS)]
        for j, s in enumerate(lines):
            cv2.putText(vis, s, (40, 80 + 22 * j), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 4)
            cv2.putText(vis, s, (40, 80 + 22 * j), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1)
        tiles.append(cv2.resize(vis, (640, 360)))
    cols = 2
    while len(tiles) % cols:
        tiles.append(np.zeros_like(tiles[0]))
    cv2.imwrite(out, np.vstack([np.hstack(tiles[k:k + cols]) for k in range(0, len(tiles), cols)]))


def main():
    mode, video = sys.argv[1], sys.argv[2]
    if mode == 'scan':
        print(video, scan(video, float(sys.argv[3]) if len(sys.argv) > 3 else 5.0), '列')
    elif mode == 'extra':
        print(video, sys.argv[3], scan(video, extra=sys.argv[3]), '列')
    elif mode == 'show':
        show(video, sys.argv[3], [float(t) for t in sys.argv[4:]])
    elif mode == 'make':
        name, t = sys.argv[3], float(sys.argv[4])
        cx, cy, hw, hh = map(int, sys.argv[5:9])
        cap = cv2.VideoCapture(video)
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        _, img = cap.read()
        if make_tpl(img, name, cx, cy, hw, hh, len(sys.argv) > 9 and sys.argv[9] == 'band'):
            print('樣板', name)


if __name__ == '__main__':
    main()
