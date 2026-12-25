# guard_test.py 用的假影片：62 秒，有走路、兩場會議、名字、房間名、聊天泡泡、投票，全部自己畫。
# 從切樣板、掃影片，一路跑到走路輸入和數值，每一步交出來的檔都要跟 SAME 記的雜湊一樣——那是加保護之前的程式（v2.867）跑同一部片算的，
# 所以讀影片、認圖、寫檔、訓練資料的內容不一樣多半看得出來（花紋只有深淺兩種，認圖的門檻改一點點看不出來）。
# 真的要改算法時，先確認差在哪，再重算 SAME。
# 文字辨識換成假的（照圖的內容挑字），遊戲的模組換成假的（照送來的點算），地圖也是自己畫的小圖；不讀真的影片、樣板、地圖。
import glob
import hashlib
import json
import os
import socket
import sys
import types
import zlib
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

FPS, TOTAL, VID = 30, 1872, 'film'  # 假影片每秒幾幀、共幾幀、檔名
WALKS = ((0, 30, 'Polus'), (135, 165, 'Skeld'), (270, 312, 'Skeld'))  # 在走路的那幾段：主掃描的第幾列到第幾列（每秒 5 列）、在哪張地圖
MEETINGS = ((6.0, 'body'), (33.0, 'emergency'))  # 兩場會議從第幾秒開始、開場是報屍體還是緊急按鈕；各 21 秒
MADE_WITH, TORCH = ('4.13.0', '2.4.6'), '2.10.0+cpu'  # 下面這些數字是用哪一版 OpenCV、NumPy、PyTorch 算的：版本不同會差一點點，沒辦法比
SAME = {
    '樣板': 'd9fd33833083bec9', '.csv': '0a1c121fd2d379b9', '.vpanel.csv': '990fd8a18fa771ac', '.tasks.csv': '177280547fd1cf01',
    '.tools.csv': '9f0def274a2e19c1', '.motion.csv': 'c7b590c8678c9aa3', '.meetings.csv': '57d5eda692111b70', '.where.csv': 'ba992451a2f5bf46',
    '.chat.jsonl': 'e53b08cb70debdb7', '.sight.jsonl': 'ebafa85c6e53ccf5', '房間名 groups': '9d5cd110411bf172', '房間名 name': 'd31121b4f43b7ac3',
    '房間名的圖': 'ce6345ea3b67deeb', '走路輸入': 'f8334f5be9fa91ec', '數值': '1487755ad69ec82f',
}
WALK, HUMAN, VALUES = (11, 0.13088496), (3, 0.23431586), '2bfa5a1b36b430c5'
COLORS = ['red', 'blue', 'green', 'pink', 'orange', 'yellow', 'black', 'white', 'purple', 'brown', 'cyan', 'lime', 'maroon']  # 第 0～12 號名牌的背包顏色
NAMES = ['Mausser', 'Phoebe', 'Coco', 'Sim', 'Jess', 'Baddie', 'Taxi', 'Sara', 'Mike', 'Humm']
SAID = ['blue sus', 'its lime', 'Phoebe is safe', 'red did it', 'where pink', 'i was in admin', 'im eng', 'vote coco', 'yellow scan', 'no brown']


# 這台的 OpenCV、NumPy 是不是算那些數字的版本；回傳布林
def same_version():
    return (cv2.__version__, np.__version__) == MADE_WITH


# 一份 values-v1.json 的雜湊（練的時間每次不同，不算進去）；回傳字串
def values_digest(path):
    with open(path, encoding='utf-8') as f:
        text = f.read()
    return hashlib.sha256(text.replace(json.loads(text)['trained'], '').encode()).hexdigest()[:16]


# 一塊固定的黑白花紋（名字一樣就一樣）；回傳灰階圖
def patch(name, h, w):
    cells = np.random.default_rng(zlib.crc32(name.encode())).integers(0, 2, (h // 4 + 1, w // 4 + 1)) * 200 + 30
    return np.kron(cells, np.ones((4, 4), int))[:h, :w].astype(np.uint8)


# 把花紋貼到畫面上，(cx, cy) 是中心
def stick(img, name, cx, cy, h, w):
    img[cy - h // 2:cy - h // 2 + h, cx - w // 2:cx - w // 2 + w] = patch(name, h, w)[:, :, None]


# 有深色外框的字（名字標籤、房間名、冷卻數字都是這種）
def write(img, text, x, y, size, color=(255, 255, 255), thick=1):
    cv2.putText(img, text, (x, y), cv2.FONT_HERSHEY_SIMPLEX, size, (0, 0, 0), thick + 5)
    cv2.putText(img, text, (x, y), cv2.FONT_HERSHEY_SIMPLEX, size, color, thick)


# 一張假地圖（由上往下的 RGB）：每 6 px 一格的亂數顏色
def world(name):
    return np.kron(np.random.default_rng(zlib.crc32(name.encode())).integers(40, 250, (100, 150, 3)), np.ones((6, 6, 1), int)).astype(np.uint8)


# 把五張假地圖存成模組畫的那種格式（.rgb 由下往上、.json、.rooms）
def put_maps(folder, names):
    os.makedirs(folder)
    for k, name in enumerate(names):
        world(name)[::-1].tofile(os.path.join(folder, name + '.rgb'))
        rooms = np.kron(np.arange(6).reshape(2, 3), np.ones((10, 10), int)).astype(np.uint8)  # 六塊，0 是走廊
        rooms.tofile(os.path.join(folder, name + '.rooms'))
        with open(os.path.join(folder, name + '.json'), 'w', encoding='utf-8') as f:
            json.dump({'width': 900, 'height': 600, 'x0': -10.0 - k, 'y0': -7.0 + k, 'ppu': 30, 'roomPpu': 1, 'roomWidth': 30, 'roomHeight': 20,
                       'rooms': ['Cafeteria', 'MedBay', 'Admin', 'Storage', 'Reactor']}, f)


# 走路時的一格畫面：k 是第幾列（主掃描每秒 5 列）。前兩段往右上走、第三段往左下走，每段最後 7 列站著不動
def walking(vs, k):
    a, b, place = next(w for w in WALKS if w[0] <= k < w[1])
    step = min(k - a, b - a - 7)
    x, y = (180 + 12 * step, 400 - 4 * step) if k < 200 else (700 - 8 * step, 120 + 8 * step)
    img = cv2.resize(world(place)[y - 90:y + 90, x - 160:x + 160, ::-1], (1280, 720), interpolation=cv2.INTER_NEAREST)
    stick(img, 'report', *vs.CHECKS['rep'][1], 32, 112)
    for j, (_, (name, center)) in enumerate(vs.CHECKS.items()):  # 其他按鈕輪流亮
        if center and name != 'report' and (k + j) % 5 == 0:
            stick(img, name, *center, 32, 112)
    write(img, 'MAUSSER', 600 + k % 3 * 8, 290, 0.5, (40, 40, 240) if k % 2 else (255, 255, 255))
    write(img, 'PHOEBE', 200 + k * 3, 340 - k % 200, 0.5)
    if k % 3:
        write(img, 'COCO', 820, 130 + k % 7 * 10, 0.5, (40, 40, 240))
    write(img, 'ADMIN' if k < 100 else 'REACTOR', 560, 668, 0.9, thick=2)
    if k % 5 == 0:
        write(img, '12', 1165, 525, 1.2, thick=3)
        write(img, '7', 1050, 525, 1.2, thick=3)
        write(img, '3', 935, 645, 1.2, thick=3)
    if k % 10 == 6:   # 額外量的那三組
        stick(img, 'vpanel', 633, 655, 36, 160)
        stick(img, 'epanel', 640, 467, 54, 440)
        stick(img, 'xbtn', 200 + k, 100, 52, 52)
        stick(img, 'cams', 568, 600, 80, 260)
        stick(img, 'notes', 913, 216, 32, 160)
    if k % 10 == 8:   # 破壞地圖打開
        img[100:620, 200:1080:2] = (0, 0, 200)
    if k % 10 == 9:   # 紅色警報
        img[:, :, 2] = np.minimum(img[:, :, 2].astype(int) + 140, 255)
    return img


# 開會時的一格畫面：which 是第幾場，r 是開場後幾秒
def meeting(vm, vc, which, r):
    img = np.full((720, 1280, 3), 40, np.uint8)
    if r < 2:
        stick(img, MEETINGS[which][1], 500 + int(r * 20), 238, 72, 320 if which == 0 else 244)
        return img
    if r >= 19.5:   # 最後那一句
        for name in (('ej_none', 'ej_skip') if which == 0 else ('ej_not',)):
            _, _, cx, cy, hw, hh = next(t for t in vm.TEMPLATES if t[0] == name)
            stick(img, name, cx, cy, 2 * hh, 2 * hw)
        return img
    over, voted = r >= 17, r >= 9 + which
    fixed = [('vote_res' if over else 'who_is', 0), ('vote_ends', 5 + which), *([] if voted else [('skip_vote', 3)])]
    for name, since in fixed:
        _, _, cx, cy, hw, hh = next(t for t in vm.TEMPLATES if t[0] == name)
        if r >= since:
            stick(img, name, cx, cy, 2 * hh, 2 * hw)
    for k in range(13 - which):
        x, y = vm.PLATE_X[k % 3], vm.PLATE_Y[k // 3]
        cv2.rectangle(img, (x, y), (x + 320, y + 72), (120, 130, 125), -1)
        img[y + 48:y + 68, x + 14:x + 26] = np.round(vc.SHOWN_COLORS[COLORS[k]][::-1]).astype(np.uint8)
        plate(img, vm, f'plate{k}', 'name', k)
        if k in (5 + which, 11):
            plate(img, vm, 'dead_x', 'dead', k)
    plate(img, vm, 'name', 'name', 7)                 # 他自己是第 7 號
    plate(img, vm, 'mega', 'mega', 2 + 4 * which)     # 誰開的會
    if voted and which == 0:
        plate(img, vm, 'thumb', 'thumb', 4)           # 第一場投第 4 號，第二場跳過
    if over:                                          # 結算：名牌下緣、跳過那條的小人
        for x, y in ((231, 194), (261, 194), (579, 285), (280, 620)):
            img[y - 2:y + 10, x - 2:x + 14] = (30, 30, 30)
            img[y:y + 8, x:x + 12] = (220, 210, 150)
    elif 6 <= r < 8 or 12 <= r < 16:                  # 聊天室打開：泡泡一則一則多出來，第一則兩場都有
        if r >= 12:
            y0, y1, x0, x1 = vm.ME_GREEN[1:]
            img[300:300 + y1 - y0, 700:700 + x1 - x0] = 0
            img[300:300 + y1 - y0, 700:700 + x1 - x0, 1] = patch('me_voted', y1 - y0, x1 - x0) // 2
        for j in range(int(r) - 5 if r < 12 else int(r) - 9):
            y = 140 + 66 * j
            img[y:y + (52 if j % 2 else 40), 250:660] = 250
            cv2.putText(img, f'line {j}' + ('' if j == 0 else f' of {which}'), (270, y + 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 2)
    return img


# 在第 slot 號名牌的 kind 那一格貼花紋：叉叉是紅色的，其他灰階
def plate(img, vm, name, kind, slot):
    (x0, y0, x1, y1), _ = vm.PLATE_BOXES[kind]
    x, y = vm.PLATE_X[slot % 3], vm.PLATE_Y[slot // 3]
    p = patch(name, y1 - y0, x1 - x0)
    img[y + y0:y + y1, x + x0:x + x1] = np.dstack([p * 0, p * 0, p]) if kind == 'dead' else p[:, :, None]


# 切樣板的那幾部影片，第 t 秒的畫面：要在那一秒切的花紋都貼在該在的地方
def poster(vm, vid, t):
    img = np.full((720, 1280, 3), 40, np.uint8)
    here = lambda other, at: other == vid and abs(at - t) < 0.02  # noqa: E731
    for name, at, cx, cy, hw, hh in vm.TEMPLATES:
        if here('DJHLl8N_--M', at):
            stick(img, name, cx, cy, 2 * hh, 2 * hw)
    name, other, at, cx, cy, hw, hh = vm.EJ_OUT
    if here(other, at):
        stick(img, name, cx, cy, 2 * hh, 2 * hw)
    at, y0, y1, x0, x1 = vm.ME_GREEN
    if here('DJHLl8N_--M', at):
        img[y0:y1, x0:x1] = 0
        img[y0:y1, x0:x1, 1] = patch('me_voted', y1 - y0, x1 - x0) // 2
    for name, kind, other, at, slot in vm.PLATE_CUTS:
        if here(other, at):
            plate(img, vm, name, kind, slot)
    return img


# 從切樣板跑到底，每一步的產物算雜湊；回傳 {產物: 雜湊}。ai 是各支腳本（vs、vmo、vwh、vm、vc、vsi、vr、vw、tv），folder 是暫存資料夾（數值那一輪要存在它底下的 runs）
def chain(ai, folder):
    class Film:  # 換掉 cv2.VideoCapture：照檔名決定演假影片，還是切樣板的那幾部
        def __init__(self, path):
            self.vid, self.i = os.path.splitext(os.path.basename(path))[0], 0

        def get(self, prop):
            return {cv2.CAP_PROP_FPS: float(FPS), cv2.CAP_PROP_FRAME_COUNT: float(TOTAL), cv2.CAP_PROP_POS_MSEC: (self.i - 1) * 1000 / FPS,
                    cv2.CAP_PROP_FRAME_WIDTH: 1280.0, cv2.CAP_PROP_FRAME_HEIGHT: 720.0}[prop]

        def set(self, prop, value):
            self.i = int(round(value / 1000 * FPS))
            return True

        def grab(self):
            self.i += 1
            return self.vid != VID or self.i <= TOTAL

        def retrieve(self):
            n = self.i - 1
            if self.vid in stills:
                return True, stills[self.vid]
            if self.vid != VID:
                return True, poster(ai.vm, self.vid, n / FPS)
            for which, (start, _) in enumerate(MEETINGS):
                if start <= n / FPS < start + 21:
                    return True, meeting(ai.vm, ai.vc, which, n / FPS - start)
            return True, walking(ai.vs, n // 6)

        def read(self):
            return self.retrieve() if self.grab() else (False, None)

    # 假的文字辨識：照圖的內容挑字，圖差一點點挑到的就不一樣。回傳 {檔名: [行]}
    def ocr(crops):
        out = {}
        for n in sorted(os.listdir(crops)):
            pick = zlib.crc32(cv2.imread(os.path.join(crops, n)).tobytes())
            out[n] = [NAMES[pick % 10]] + ([SAID[pick // 10 % 10]] if '_b' in n else [])
        return out

    # 假的模組：照送來的每一點算一列（路長、方向、下一點、牆、前方路線）；有幾點走不到，路長回 -1（那幾幀不能當答案）
    class Mod:
        def sendall(self, data):
            rows = []
            for x, y, gx, gy in json.loads(data)['points']:
                far = abs(gx - x) + abs(gy - y) if round((x + y) * 10) % 5 else -1.0
                rows.append([round(far, 3), 1.0 if gx > x else 0.0, 0.7 if gy > y else -0.7, x + 0.5, y + 0.2, *(round(x + j, 3) for j in range(8)), *(round(y - j / 4, 3) for j in range(20))])
            self.reply = json.dumps({'id': 1, 'ok': True, 'rows': rows, 'offset': [0.1, -0.3], 'camera': [0.0, 0.2]})

        def makefile(self, *a, **k):
            return types.SimpleNamespace(readline=lambda: self.reply)

        def close(self):
            pass

    def digest(value):  # 檔案照位元組算；陣列照型別、形狀和內容算
        if isinstance(value, str):
            with open(value, 'rb') as f:
                return hashlib.sha256(f.read()).hexdigest()[:16]
        h = hashlib.sha256()
        for k in sorted(value):
            v = np.asarray(value[k])
            h.update(f'{k}{v.dtype}{v.shape}'.encode() + v.tobytes())
        return h.hexdigest()[:16]

    out, stills, argv = {}, {}, sys.argv  # stills：切按鈕樣板用的靜止畫面
    tpl, maps, base = os.path.join(folder, 'tpl'), os.path.join(folder, 'maps'), os.path.join(folder, 'videos', VID)
    os.makedirs(tpl)
    os.makedirs(os.path.dirname(base))
    put_maps(maps, ai.vwh.MAPS)
    for ext, text in (('.webm', ''), ('.info.json', json.dumps({'duration': TOTAL / FPS, 'title': 'Impostor game'}))):
        with open(base + ext, 'w', encoding='utf-8') as f:
            f.write(text)
    real = cv2.VideoCapture, socket.create_connection
    ai.vs.TPL_DIR = ai.vm.TPL_DIR = tpl
    ai.vwh.MAPS_DIR, ai.vw.VIDEOS, ai.vw.CACHE = maps, os.path.dirname(base), os.path.join(folder, 'walk-human')
    ai.vc.TMP = ai.vsi.TMP = os.path.join(folder, 'ocr-tmp')
    ai.vc.ocr = ai.vsi.ocr = ocr
    ai.vw.body_running = lambda: False
    cv2.VideoCapture, socket.create_connection = Film, lambda *a, **k: Mod()
    try:
        where = {**{name: center for name, center in ai.vs.CHECKS.values()}, **{name: at[:2] for group in ai.vs.EXTRA.values() for name, at in group}}
        size = {'body': (72, 320), 'emergency': (72, 244), 'vpanel': (36, 160), 'epanel': (54, 440), 'xbtn': (52, 52), 'cams': (80, 260), 'notes': (32, 160)}
        for name, center in where.items():
            (h, w), (cx, cy), img = size.get(name, (32, 112)), center if center and name != 'xbtn' else (725, 238), np.full((720, 1280, 3), 40, np.uint8)
            stick(img, name, cx, cy, h, w)
            stills[name] = img
            sys.argv = ['video_scan.py', 'make', name + '.webm', name, '0', *map(str, (cx, cy, w // 2, h // 2)), *(['band'] if center is None or name in ('vpanel', 'epanel') else [])]
            ai.vs.main()
        ai.vm.make()
        for name in sorted(os.listdir(tpl)):
            if name.endswith('.npz'):
                with np.load(os.path.join(tpl, name)) as d:
                    out[name] = digest(d)
            elif name.endswith('.npy'):
                out[name] = digest({'': np.load(os.path.join(tpl, name))})
            else:
                out[name] = digest({'': cv2.imread(os.path.join(tpl, name))})
        out['樣板'] = hashlib.sha256(json.dumps([[k, out.pop(k)] for k in sorted(out)]).encode()).hexdigest()[:16]
        scans = {'.csv': ai.vs.scan, '.motion.csv': ai.vmo.scan, '.where.csv': ai.vwh.run, '.meetings.csv': ai.vm.scan, '.chat.jsonl': ai.vc.scan, '.sight.jsonl': ai.vsi.scan,
                 **{f'.{group}.csv': lambda video, group=group: ai.vs.scan(video, extra=group) for group in ai.vs.EXTRA}}
        with ThreadPoolExecutor() as pool:  # 同一組的互不相依，一起跑
            for step in (('.csv', '.vpanel.csv', '.tasks.csv', '.tools.csv'), ('.motion.csv', '.meetings.csv'), ('.where.csv', '.chat.jsonl'), ('.sight.jsonl',)):
                for suffix, _ in zip(step, pool.map(lambda suffix: scans[suffix](base + '.webm'), step), strict=True):
                    out[suffix] = digest(base + suffix)

        # 重新算點名：把算出來的那幾欄清空再算一次，要跟掃的時候算的一個位元組都不差
        with open(base + '.chat.jsonl', 'rb') as f:
            scanned = f.read()
        with open(base + '.chat.jsonl', 'w', encoding='utf-8') as f:
            for line in scanned.decode('utf-8').splitlines():
                f.write(json.dumps({**json.loads(line), 'mentions': {}, 'accused': {}, 'defended': {}, 'mine': [], 'mine_accused': [], 'lines': []}, ensure_ascii=False) + '\n')
        ai.vc.recount(base + '.chat.jsonl')
        with open(base + '.chat.jsonl', 'rb') as f:
            assert f.read() == scanned, '重新算的點名跟掃的時候算的不一樣'

        ai.vr.OUT = ai.tv.ROOMS_FILE = os.path.join(folder, 'video_rooms.json')
        sheet = os.path.join(folder, 'rooms.png')
        for args in (['groups', sheet, base + '.csv'], ['name', '1=Admin', '0=Reactor']):
            sys.argv = ['video_rooms.py', *args]
            ai.vr.main()
            out['房間名 ' + args[0]] = digest(ai.vr.OUT)
        out['房間名的圖'] = digest({'': cv2.imread(sheet)})
        ai.vw.inputs(True)
        with np.load(os.path.join(ai.vw.CACHE, VID + '.npz')) as d:
            out['走路輸入'] = digest(d)
        sys.argv = ['train_values.py', base + '.csv']
        ai.tv.main()
        (values,) = glob.glob(os.path.join(folder, 'runs', 'values-v1-*', 'values-v1.json'))
        out['數值'] = values_digest(values)
    finally:
        cv2.VideoCapture, socket.create_connection = real
        sys.argv = argv
    return out
