
# 聊天室只有他打開時看得到：找出聊天泡泡（白色、夠寬的長方塊），一個一個放大，用 Windows 內建的文字辨識（winocr.ps1）讀；

# 每個名牌是誰：名字用文字辨識讀名牌，顏色量頭像左邊的背包（穿了衣服背包通常還是本來的顏色）——背包畫的是角色的陰影色，
# 會議畫面整體調亮過（0.78 倍再加 40 左右，九個認得出來的頭像量的），照這個換算後找最近的。
# 訊息裡提到某個名牌的名字（前 3 個字以上對得上）或顏色＝點名那個人。
# 存成 <影片>.chat.jsonl：每場會議一行 {start, plates: [[名字, 顏色] 或 null], said: [[說話的人, 訊息]], mentions: {名牌: 別人點名幾則},
#   accused／defended: {名牌: 別人指控／幫忙說話幾則}, mine／mine_accused: [他點名／指控的名牌],
#   lines: 每一則照先後 [誰講的, [[指控／幫忙說話／中性, [講到的名牌], 有沒有講內鬼職業]…], 講自己的話]（誰先講、那個人自己講了什麼從這裡算）}
# 用法（在 AI 資料夾裡）：python video_chat.py 影片.webm    python video_chat.py selftest
#   python video_chat.py recount 影片.chat.jsonl …   用存好的聊天重算（改了判斷規則不用重讀影片）
# 她的身體開會時用同一套算法算每個人被指控幾次（src/au/chat.js，照這裡的 norm／mentioned／stance／about_self／tally 搬過去的；懷疑數值的權重是照這裡練的）：
#   改這裡的字表或規則，那邊也要一起改，再跑 node D:\wanwan\amongus\tools\chat-parity.mjs 拿影片的聊天兩邊對答案。中文的聊天只有那邊有（先換成這套英文的字）。
import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

import cv2
import numpy as np

import video_meetings as vm
from safe_write import fresh, moment, new_file, retrieve, rewriting
from video_scan import load_tpl, measure

STEP = 1.5                  # 會議裡每幾秒看一幀
PLATE_SHOTS = 4             # 名牌讀幾次（隔 3 秒以上；剛進會議畫面還在動，只看一幀顏色常認錯），名字、顏色各取最多的
CHAT = (230, 0, 1040, 620)  # 聊天室可能在的範圍（新版寬的、舊版窄的都在裡面）
OCR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'winocr.ps1')
TMP = r'D:\wanwan\amongus\tmp'  # 裁下來給文字辨識的小圖（一部幾千張，讀完就刪；東西放 D 槽）
ME = 'mausser'
# 角色的陰影色（背包畫的就是這個），會議畫面上大約是 0.78 倍再加 (39, 37, 50)
SHADOW = {'red': (122, 8, 56), 'blue': (9, 21, 142), 'green': (10, 77, 46), 'pink': (172, 43, 174), 'orange': (180, 62, 21),
          'yellow': (195, 136, 34), 'black': (30, 31, 38), 'white': (132, 149, 192), 'purple': (59, 23, 124), 'brown': (94, 38, 21),
          'cyan': (36, 168, 190), 'lime': (21, 167, 66), 'maroon': (65, 15, 26), 'rose': (222, 146, 179), 'banana': (210, 188, 137),
          'gray': (70, 86, 100), 'tan': (81, 65, 62), 'coral': (180, 67, 98)}
SHOWN_COLORS = {k: np.array(v) * 0.78 + (39, 37, 50) for k, v in SHADOW.items()}
COLOR_SURE = 30             # 離最近的顏色要在這個距離內，而且比第二近的近 8 以上才算認得出顏色
# 聊天裡顏色的叫法 → 顏色（pink 可能指 rose、green 可能指 lime…：沒有正好那個顏色時才看近似的）
SAY_COLOR = {'red': 'red', 'blue': 'blue', 'db': 'blue', 'green': 'green', 'dg': 'green', 'pink': 'pink', 'orange': 'orange',
             'yellow': 'yellow', 'yel': 'yellow', 'black': 'black', 'blk': 'black', 'white': 'white', 'purple': 'purple', 'purp': 'purple',
             'brown': 'brown', 'cyan': 'cyan', 'lb': 'cyan', 'lime': 'lime', 'lg': 'lime', 'maroon': 'maroon', 'rose': 'rose',
             'banana': 'banana', 'gray': 'gray', 'grey': 'gray', 'tan': 'tan', 'coral': 'coral'}
LIKE = {'pink': ['rose'], 'rose': ['pink'], 'green': ['lime'], 'lime': ['green'], 'blue': ['cyan'], 'cyan': ['blue'], 'yellow': ['banana'],
        'banana': ['yellow'], 'red': ['coral', 'maroon'], 'maroon': ['red'], 'coral': ['red'], 'black': ['gray'], 'gray': ['black'],
        'brown': ['tan'], 'tan': ['brown']}  # 背包顏色容易認成隔壁的（紅認成酒紅）、大家叫法也不精確（rose 叫 pink）
COMMON = {'the', 'and', 'you', 'not', 'did', 'was', 'who', 'why', 'what', 'its', 'him', 'her', 'she', 'they', 'his', 'vote', 'skip',
          'sus', 'kill', 'body', 'self', 'where', 'saw', 'see', 'with', 'yes', 'yeah', 'idk', 'lol', 'bro', 'guys', 'just', 'think'}
# 指控、幫人說話、否定、問句的字（stance 用；ss＝看到他用變形者的能力）
ACCUSE = {'sus', 'sussy', 'ss', 'sr', 'self', 'vent', 'vented', 'venting', 'vents', 'kill', 'killed', 'kills', 'killer', 'killing', 'imp', 'impo',
          'impostor', 'imposter', 'fake', 'faking', 'faked', 'lie', 'lying', 'liar', 'lied', 'vote', 'votes', 'voted', 'kick', 'eject', 'weird',
          'wierd', 'quiet', 'follow', 'following', 'hiding', 'hide', 'sabotage', 'sabo', 'its', 'maybe', 'think', 'about', 'first',
          'next', 'then', 'bye', 'goodbye', 'viper', 'phantom', 'shapeshifter', 'shifter'}  # 說他是內鬼的職業也是指控
DEFEND = {'safe', 'clear', 'cleared', 'clean', 'innocent', 'vouch', 'trust', 'confirm', 'confirmed', 'legit', 'good', 'fine', 'scan',
          'scanned', 'visual', 'vis'}
NEGATE = {'not', 'isnt', 'didnt', 'dont', 'wasnt', 'aint', 'never', 'no', 'nah'}
ASK = {'who', 'which', 'where', 'what', 'whats', 'why', 'how', 'wya', 'wyd', 'when'}

IMP_ROLE = {'viper', 'phantom', 'shapeshifter', 'shifter', 'ss', 'shifted', 'shapeshifted', 'poofed'}   # 說某人是內鬼的職業、看到他變身／消失
CREW_ROLE = {'eng', 'engi', 'engineer', 'sci', 'scientist', 'tracker', 'detective', 'noisemaker', 'sheriff', 'sherif'}
SELF = {'i', 'im', 'am', 'my', 'me', 'soy', 'ive', 'got'}
PLACE = {'caf', 'cafe', 'cafeteria', 'weapons', 'o2', 'nav', 'navigation', 'shields', 'comms', 'comm', 'coms', 'communications', 'storage',
         'admin', 'elec', 'electric', 'electrical', 'engine', 'engines', 'security', 'sec', 'cams', 'reactor', 'med', 'medbay', 'hallway',
         'lab', 'laboratory', 'office', 'dropship', 'specimen', 'decontam', 'boiler', 'launchpad', 'locker', 'balcony', 'greenhouse',
         'cockpit', 'brig', 'vault', 'armory', 'kitchen', 'records', 'lounge', 'showers', 'cargo', 'medical', 'dorm', 'jungle', 'lookout',
         'mining', 'beach', 'highlands', 'lower', 'upper'}
TASK = {'task', 'tasks', 'scan', 'scanned', 'trash', 'asteroids', 'asteroid', 'swipe', 'card', 'wires', 'download', 'upload', 'fuel',
        'garbage', 'chute', 'align', 'divert', 'calibrate', 'samples', 'sample', 'manifolds', 'simon', 'keys', 'vitals'}


# 頭像左邊背包那塊的顏色；回傳 (顏色名, 距離) 或 (None, 距離)
def backpack_color(img, x, y):
    p = img[y + 48:y + 68, x + 14:x + 26][:, :, ::-1].reshape(-1, 3).astype(float)
    p = p[p.max(1) > 45]                       # 不算黑色描邊
    if len(p) < 30:
        return None, 999.0
    c = np.percentile(p, 75, axis=0)
    d = sorted((float(np.linalg.norm(c - v)), k) for k, v in SHOWN_COLORS.items())
    return (d[0][1] if d[0][0] <= COLOR_SURE and d[1][0] - d[0][0] >= 8 else None), round(d[0][0], 1)


# 一幀裡的聊天泡泡：白色、至少 340 寬（名牌只有 321）、22～90 高；回傳 [(x, y, w, h)]（整張圖的座標）
def bubbles(img):
    x0, y0, x1, y1 = CHAT
    white = (img[y0:y1, x0:x1].min(axis=2) >= 225).astype(np.uint8)
    white = cv2.morphologyEx(white, cv2.MORPH_CLOSE, np.ones((9, 15), np.uint8))   # 補起字的洞
    n, _, st, _ = cv2.connectedComponentsWithStats(white)
    return [(x0 + int(st[i][0]), y0 + int(st[i][1]), int(st[i][2]), int(st[i][3])) for i in range(1, n) if st[i][2] >= 340 and 22 <= st[i][3] <= 90]


# 字只留英數字、小寫，文字辨識常搞混的 l／1／i、0／o 當成一樣；回傳 str
def norm(s):
    return re.sub(r'[^a-z0-9]', '', s.lower()).translate(str.maketrans('l1|0', 'iiio'))


SAY = {norm(k): v for k, v in SAY_COLOR.items()}                           # 訊息裡的字也是 norm 過的
LIGHT = {norm('blue'): 'cyan', norm('green'): 'lime', norm('pink'): 'rose'}  # light blue、light green、light pink
COMMON = {norm(w) for w in COMMON}
DEATH = {norm(w) for w in ('dead', 'died', 'die', 'killed', 'kill', 'body', 'rip', 'murdered', 'found', 'ded')}


# 編輯距離（前幾個字錯一個也算對得上名字）；回傳 int
def edit(a, b):
    row = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        prev, row[0] = row[0], i
        for j, cb in enumerate(b, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (ca != cb))
    return row[-1]


# 一則訊息點名了哪些名牌；plates：[([名字的幾種讀法], 顏色) 或 None]×15，alive：哪些名牌還活著。回傳名牌編號的集合
# 顏色：正好那個顏色的活人（一局每個顏色只有一個人）→ 近似的顏色 → 活著的人裡只剩一個認不出顏色（衣服蓋住背包）＝就是他；
#   後兩種是猜的，訊息在講死掉的人（dead、killed、body…；死人的背包被紅叉叉蓋住認不出顏色）就不猜
# 名字：3 個字的要是名字的開頭；4 個字以上的前 4 個字出現在名字裡、或跟名字前 4 個字只差一個字
def mentioned(text, plates, alive):
    words = [norm(w) for w in re.findall(r'[A-Za-z0-9|]+', text)]
    unknown = [k for k in alive if plates[k] and not plates[k][1]]
    guess = not any(w in DEATH for w in words)
    out = set()
    for i, w in enumerate(words):
        nxt = words[i + 1] if i + 1 < len(words) else ''
        say = LIGHT.get(nxt) if w == norm('light') and nxt in LIGHT else SAY.get(w)
        if not say:  # yellowww、vellow（拉長音、讀錯一個字）；只容 5 個字母以上的顏色，不然 like 會變 lime、lose 變 rose
            say = next((c for s, c in SAY.items() if len(s) >= 5 and len(w) >= len(s) and (w.startswith(s) or edit(w[:len(s)], s) <= 1)), None)
        if say:
            exact = [k for k in alive if plates[k] and plates[k][1] == say]
            like = [k for k in alive if plates[k] and plates[k][1] in LIKE.get(say, [])]
            out.update(exact or (like or (unknown if len(unknown) == 1 else []) if guess else []))
        if len(w) >= 3 and w not in COMMON:
            out.update(k for k in alive if plates[k] and any(
                len(v) >= 3 and v not in COMMON and (v.startswith(w) if len(w) == 3 else (w[:4] in v or (len(w) >= 5 and len(v) >= 4 and edit(w[:4], v[:4]) <= 1)))
                for v in plates[k][0]))
    return out


# 說話的人是哪個名牌：泡泡上的名字跟名牌的幾種讀法比（一樣、一邊是另一邊的開頭、或只差一兩個字）；回傳名牌編號，對不到回 None
def speaker(who, plates):
    w = norm(who)
    best = None
    for k, p in enumerate(plates):
        for v in (p[0] if p else []):
            if v == w:
                return k
            if len(w) < 3 or len(v) < 3:
                continue
            d = 0 if min(len(v), len(w)) >= 4 and (v in w or w in v) else edit(w, v)  # 名牌或泡泡的名字被切掉頭尾也算
            if d <= max(1, len(w) // 4) and (best is None or d < best[0]):
                best = (d, k)
    return best[1] if best else None


# 一則訊息裡講自己的話：r＝說自己是什麼職業（im eng、i am detective；lower eng 是引擎室不算）、p＝講到地點、t＝講到任務；回傳像 'rp' 的字串
def about_self(msg):
    words = re.findall(r'[a-z0-9]+', msg.lower().replace("'", '').replace('1m', 'im'))
    role = any(w in CREW_ROLE and not (w == 'eng' and i and words[i - 1] in ('lower', 'upper', 'near', 'in', 'by', 'at', 'to'))
               for i, w in enumerate(words)) and bool(SELF & set(words)) and '?' not in msg
    return ('r' if role else '') + ('p' if PLACE & set(words) or '02' in words else '') + ('t' if TASK & set(words) else '')


# 把裁下來的小圖存進暫存資料夾給文字辨識讀；存不成就停（少一張會被當成那裡沒有字）
def save_crop(path, img):
    if not cv2.imwrite(path, img):
        raise SystemExit(f'{path} 這張裁圖存不成（磁碟滿了，或資料夾不能寫）。沒有存檔；排除之後再重跑。')


# 用 winocr.ps1 讀一個資料夾裡的圖；回傳 {檔名: [行（照上下排）]}。資料夾裡沒有圖就不用辨識，回空的。
# 辨識叫不起來、中途出錯、有錯誤輸出、少回任何一張都停下來：少的那張會被當成沒有字，存成正式的檔之後照不覆蓋的規矩就重跑不了
def ocr(folder):
    want = sorted(n for n in os.listdir(folder) if n.lower().endswith('.png'))
    if not want:
        return {}
    res = subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', OCR, folder], capture_output=True, text=True,
                         encoding='utf-8', errors='replace')
    if res.returncode or res.stderr.strip():
        raise SystemExit(f'文字辨識出錯（結束碼 {res.returncode}）：{res.stderr.strip()[:600] or "沒有錯誤訊息"}\n沒有存檔；排除之後再重跑。')
    out, got = {}, []
    for line in res.stdout.splitlines():
        if line.startswith('{'):
            d = json.loads(line)
            got.append(os.path.basename(d['file']))
            out[got[-1]] = [ln['text'] for ln in sorted(d['lines'] or [], key=lambda ln: ln['y'])]
    if sorted(got) != want:  # 少一張、多一張、同一張回兩次都算
        raise SystemExit(f'文字辨識回的結果跟送去的圖對不上（送 {len(want)} 張，回 {len(got)} 張）。沒有存檔；'
                         f'重跑一次，還是一樣就單獨跑 powershell -File {OCR} <圖> 看是哪一張。')
    return out


# 讀一部影片每場會議的名牌和聊天，存 <影片>.chat.jsonl；回傳場數
def scan(video):
    cv2.setNumThreads(1)
    base = os.path.splitext(video)[0]
    out = fresh(base + '.chat.jsonl')  # 已經讀過的不覆蓋：重讀一部要好幾分鐘，投票的權重是照它練的
    tpl = {n: load_tpl(n) for n in ('who_is', 'vote_res')}
    plate_tpls = vm.load_plate_tpls()
    with open(base + '.meetings.csv', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    os.makedirs(TMP, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='chat_', dir=TMP)
    try:  # 不管怎麼離開（讀完、沒讀完、辨識出錯、被按掉），裁下來的小圖都清掉
        cap = cv2.VideoCapture(video)
        meta = []      # 每場：(開始秒, 名牌 [[(名字檔, 顏色)…] 或 None]×15, 活著的名牌, 泡泡檔)
        for m, r in enumerate(rows):
            start, end = float(r['start']), float(r['end'])
            plates, alive, seen, shots, last_shot, plate_shots = None, [], set(), [], -99.0, 0
            cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
            nxt, frame, skip, last, t = start, 0, 0.0, start, None
            while True:
                ok = cap.grab()
                t = moment(cap, video, t) if ok else last
                skip = max(skip, t - last)
                if not ok or t > end:
                    break
                last = t
                if t < nxt:
                    continue
                nxt, frame = t + STEP, frame + 1
                img = retrieve(cap, video)
                gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
                if plate_shots < PLATE_SHOTS and t - last_shot >= 3 and measure(gray, tpl['who_is'], (669, 97))[0] >= vm.SHOWN['who_is']:
                    if plates is None:  # 第一次：哪些格子有人、誰死了
                        dead = vm.plate_scores(vm.redness(img), plate_tpls['dead'], 'dead')
                        spread = vm.plate_spread(gray)
                        plates = [[] if spread[k] >= vm.EMPTY_SPREAD else None for k in range(15)]
                        alive = [k for k in range(15) if plates[k] is not None and dead[k] < vm.DEAD_SURE]
                    last_shot, plate_shots = t, plate_shots + 1
                    for k in range(15):
                        if plates[k] is None:
                            continue
                        x, y = vm.PLATE_X[k % 3], vm.PLATE_Y[k // 3]
                        name = f'{m:03d}_p{k:02d}_{len(plates[k])}.png'
                        save_crop(os.path.join(tmp, name), cv2.resize(img[y + 14:y + 56, x + 100:x + 318], None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC))
                        plates[k].append((name, backpack_color(img, x, y)[0]))
                for x, y, w, h in bubbles(img):
                    crop = img[max(0, y - 2):y + h + 2, x:x + w]
                    key = hashlib.md5((cv2.resize(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), (64, 8)) // 16).tobytes()).hexdigest()
                    if key in seen:  # 前幾幀已經讀過的同一個泡泡
                        continue
                    seen.add(key)
                    name = f'{m:03d}_b{frame:03d}_{y:03d}.png'
                    save_crop(os.path.join(tmp, name), cv2.resize(crop, None, fx=3 if h < 45 else 2, fy=3 if h < 45 else 2, interpolation=cv2.INTER_CUBIC))
                    shots.append(name)
            vm.unread(video, start, end, frame, skip, last, ok)  # 這場的畫面沒讀完就停，不存半份聊天
            meta.append((start, plates, alive, shots))
        text = ocr(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    old = set()    # 前幾場就看過的訊息：聊天紀錄會留到下一場，打開時先看到的是上一場的
    with new_file(out) as f:
        for start, shots_of_plates, alive, shots in meta:
            plates = [None] * 15
            for k, got in enumerate(shots_of_plates or []):
                if got:  # 名字留每次讀到的不同寫法（文字辨識偶爾讀錯一兩個字），顏色取最多的
                    colors = [c for _, c in got if c]
                    plates[k] = (sorted({norm(' '.join(text.get(n, []))) for n, _ in got} - {''}),
                                 max(set(colors), key=colors.count) if colors else None)
            said, keys = [], set()
            for s in shots:
                lines = [ln for ln in text.get(s, []) if ln.strip()]
                joined = ' '.join(lines)
                if len(lines) < 2 or re.search(r'has vot|remaining|left the game|joined', joined, re.I) \
                        or any(norm(ln).endswith('send') and len(norm(ln)) <= 8 for ln in lines):  # 系統訊息、他正在打字的輸入框
                    continue
                who, msg = lines[0], ' '.join(lines[1:])
                if norm(msg) not in keys and norm(msg) not in old:  # 同一則被讀成不同寫法的說話的人，只算一次
                    keys.add(norm(msg))
                    said.append([who, msg])
            old |= keys
            f.write(json.dumps({'start': start, 'plates': plates, 'alive': alive, 'said': said, **tally(said, plates, alive)}, ensure_ascii=False) + '\n')
    return len(meta)






#   names：這句裡點到的名字、顏色字（判斷是不是只講名字）。回傳 'accuse'、'defend'、'neutral'
def stance(clause, names=()):
    low = clause.lower().replace("'", '')
    nobody = bool(re.search(r'\bno ?one\b|\bnobody\b', low))
    words = re.findall(r"[a-z]+", re.sub(r'\bno ?one\b|\bnobody\b', ' ', low))
    if not words:
        return 'neutral'
    if nobody and (DEFEND & set(words) or 'with' in words):
        return 'accuse'
    if DEFEND & set(words) or 'with me' in ' '.join(words) or 'was with' in ' '.join(words) or NEGATE & set(words):
        return 'defend'
    if ACCUSE & set(words) or ('it' in words and ({'is', 'was', 'did'} & set(words))):  # it is／it was 某某、某某 did it
        return 'accuse'
    if '?' in clause or words[0] in ASK:
        return 'neutral'
    return 'accuse' if all(w in names or w in ('or', 'and', 'x') for w in words) else 'neutral'


# 一場的聊天點名統計：別人點名、指控、幫忙說話各幾則（照名牌），他自己點名、指控了誰；
# lines：每一則照先後順序 [誰講的（名牌編號、'me'＝他自己、None＝對不到名牌）, [[指控／幫忙說話／中性, [講到的名牌], 有沒有講內鬼職業 0／1]…], 講自己的話]

def tally(said, plates, alive):
    out = {'mentions': {}, 'accused': {}, 'defended': {}, 'mine': set(), 'mine_accused': set(), 'lines': []}
    for who, msg in said:
        his = norm(who).startswith(ME[:5])
        acts = []
        for clause in re.split(r'[,.;!]+|\bbut\b', msg, flags=re.I):
            hit = mentioned(clause, plates, alive)
            if not hit:
                continue
            said_names = {w.lower() for w in re.findall(r'[A-Za-z0-9|]+', clause) if mentioned(w, plates, alive)}
            kind = stance(clause, said_names)
            acts.append([kind, sorted(hit), int(bool(IMP_ROLE & set(re.findall(r'[a-z]+', clause.lower()))))])
            if his:
                out['mine'] |= hit
                if kind == 'accuse':
                    out['mine_accused'] |= hit
                continue
            for k in hit:
                out['mentions'][k] = out['mentions'].get(k, 0) + 1
                if kind != 'neutral':
                    bucket = out['accused' if kind == 'accuse' else 'defended']
                    bucket[k] = bucket.get(k, 0) + 1
        out['lines'].append(['me' if his else speaker(who, plates), acts, about_self(msg)])
    out['mine'], out['mine_accused'] = sorted(out['mine']), sorted(out['mine_accused'])
    return out


# 用存好的 <影片>.chat.jsonl 重新算點名（改了判斷規則不用重讀影片）；改之前的那份留成 .before-<時間>，新的寫完才換上去，
# 同一時間只讓一個程序改同一個檔。回傳場數
def recount(path):
    with rewriting(path) as (f, _):
        with open(path, encoding='utf-8') as src:  # 佔位之後才讀，讀到的一定是最新的
            rows = [json.loads(line) for line in src]
        for r in rows:
            plates = [tuple(p) if p else None for p in r['plates']]
            f.write(json.dumps({**{k: r[k] for k in ('start', 'plates', 'alive', 'said')}, **tally(r['said'], plates, r['alive'])},
                               ensure_ascii=False) + '\n')
    return len(rows)


# 自我檢查：顏色叫法、名字前幾個字、pink 找不到時看 rose；回傳 None（錯了丟 AssertionError）
def selftest():
    plates = [(['phoebex'], 'pink'), (['sim'], 'rose'), (['foco', 'coco'], 'tan'), (['mausser'], 'green'), None, (['fetsiuck'], 'cyan'),
              (['gbaddie'], 'black')] + [None] * 8
    alive = [0, 1, 2, 3, 5, 6]
    assert mentioned('Phoebe is acc so sus', plates, alive) == {0}
    assert mentioned('i think it is sim', plates, alive) == {1}
    assert mentioned('coco maybe', plates, alive) == {2}
    assert mentioned('is baddie', plates, alive) == {6}                  # 名字讀成 gbaddie 也對得上
    assert mentioned('PINK', plates, alive) == {0}                      # 有 pink 就不算 rose
    assert mentioned('light blue sus', plates, alive) == {5}
    assert mentioned('vote green', plates, [1, 2, 3]) == {3}
    assert mentioned('guys make tasks', plates, alive) == set()
    no_pink = [(['sim'], 'rose')] + [None] * 14
    assert mentioned('pink sus', no_pink, [0]) == {0}                    # 沒有 pink：看近似的 rose
    assert mentioned('who killed pink', no_pink, [0]) == set(), '講死掉的人時不猜'
    hidden = [(['jessiover'], None), (['humm'], 'brown')] + [None] * 13
    assert mentioned('RED SUS', hidden, [0, 1]) == {0}                   # 只剩一個認不出顏色：就是他
    assert mentioned('purple is dead', hidden, [0, 1]) == set()
    red_as_maroon = [(['humm'], 'maroon'), (['taxaiight'], 'yellow')] + [None] * 13
    assert mentioned('BANANA VOTE RED', red_as_maroon, [0, 1]) == {0, 1}  # 紅認成酒紅；banana 沒有就看 yellow
    assert mentioned('vellOW', red_as_maroon, [0, 1]) == {1} and mentioned('yellowww', red_as_maroon, [0, 1]) == {1}
    look = [(['mike'], 'lime'), (['sara'], 'rose')] + [None] * 13
    assert mentioned('i like it, come back, dont lose', look, [0, 1]) == set(), '像顏色、像名字的常用字不算'
    img = np.zeros((720, 1280, 3), np.uint8)
    img[142 + 48:142 + 68, 136 + 14:136 + 26] = np.round(SHOWN_COLORS['lime'][::-1]).astype(np.uint8)  # BGR
    assert backpack_color(img, 136, 142)[0] == 'lime'
    # 指控還是幫人說話（句子都是影片聊天室裡讀到的）
    for clause, want in [('Phoebe is acc so sus', 'accuse'), ('Phoebe is safe', 'defend'), ('pink safe for that kill', 'defend'),
                         ('its lime', 'accuse'), ('i think coco', 'accuse'), ('coco maybe', 'accuse'), ('lets vote lime', 'accuse'),
                         ('Its not red', 'defend'), ('no brown', 'defend'), ('Mauser Safe he was with me', 'defend'),
                         ('Pink whats your role', 'neutral'), ('cyan why self?', 'accuse'), ('Lime?', 'neutral'),
                         ('no one cleared banana', 'accuse'), ('Banana ss into me in com', 'accuse'), ('first yellow', 'accuse'),
                         ('where did you see blue', 'neutral'), ('Tan viper', 'accuse'), ('yellow scan', 'defend'), ('red did it', 'accuse')]:
        assert stance(clause, {'phoebe', 'pink', 'lime', 'coco', 'red', 'brown', 'cyan', 'banana', 'yellow', 'mauser', 'blue', 'tan'}) == want, (clause, want)
    assert stance('PINK', {'pink'}) == 'accuse' and stance('red or pink', {'red', 'pink'}) == 'accuse'   # 只講顏色
    t = tally([['Sim', 'Phoebe is sus, coco safe'], ['Coco', 'where pink'], ['Mausser', 'PINK']], plates, alive)
    assert t == {'mentions': {0: 2, 2: 1}, 'accused': {0: 1}, 'defended': {2: 1}, 'mine': [0], 'mine_accused': [0],
                 'lines': [[1, [['accuse', [0], 0], ['defend', [2], 0]], ''], [2, [['neutral', [0], 0]], ''], ['me', [['accuse', [0], 0]], '']]}, t
    # 說話的人對到名牌、講自己的話
    assert speaker('Phoebe', plates) == 0 and speaker('G Baddie', plates) == 6 and speaker('Nobody', plates) is None
    assert about_self('im eng') == 'r' and about_self('near lower eng') == 'p' and about_self('Whos eng') == ''
    assert about_self('1m scientist btw and i finished all my tasks') == 'rt' and about_self('i was in admin') == 'p'
    assert tally([['Coco', 'pink viper']], plates, alive)['lines'] == [[2, [['accuse', [0], 1]], '']]
    print('selftest ok')


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    if sys.argv[1:2] == ['selftest']:
        selftest()
    elif sys.argv[1:2] == ['recount']:
        for p in sys.argv[2:]:
            print(os.path.basename(p), recount(p), '場', flush=True)
    else:
        for v in sys.argv[1:]:
            print(os.path.basename(v), scan(v), '場', flush=True)
