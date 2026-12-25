
# Neuro 原版是神經網路看最後一幀的局面，答案是真人那一幀有沒有按。影片讀不到地圖座標，所以這裡只用影片和遊戲兩邊都量得到的局面：


# 每個數值一個邏輯斯迴歸，權重存成 JSON，她的身體在 Node 裡直接算（src/au/learned.js），玩的時候不用 Python。
# 用法（在 AI 資料夾裡）：python train_values.py [--skip 不練的片段.txt] 影片1.csv 影片2.csv …
#   → 每部影片輪流留著當考題印準度（AUC），再用全部影片練一份，存進新的一輪資料夾（models\runs\values-v1-<時間>\values-v1.json）。


#   一部被切成幾段時，每段各自當一部（考試也各自當考題）
import csv
import json
import math
import os
import re
import sys
import time

import numpy as np

from safe_write import evenly, finish, new_file, new_run
from video_rooms import OUT as ROOMS_FILE, room_of
from video_scan import ME, parse_names, split_me
from video_where import SURE, load_map, room_at

LIVE = r'D:\wanwan\amongus\models\values-v1.json'  # 線上在用的（她的身體 src/au/learned.js 讀它）；訓練不寫這個檔
HZ = 5            # video_scan.py 每秒取幾幀
ON, LIT = 0.6, 0.45
AHEAD = 1.0       # 答案：接下來幾秒內有按
L2 = 20.0
MIN_PRESSES = 8
MIN_AUC = 0.65


PX_PER_UNIT = 120  # 720p 畫面上遊戲裡 1 格是幾 px（鏡頭的 orthographicSize 3 → 畫面高 6 格）

# 兩個人相距幾格內算在一起、兩次看到之間每秒移動幾格以上算比走路快、這一輪他自己至少走了幾秒才算、每一輪開頭幾秒不算（大家都在會議桌旁）
SEEN_END, SEEN_LONG, NEAR, WITH, JUMP, MIN_ROUND, SPAWN = 15, 15, 1.5, 3.0, 6.0, 20, 10
FEATURES = ['impostor', 'alone', 'one', 'seen', 'near', 'alert', 'on_sec', 'since_kill', 'since_meeting', 'vent_on', 'report_on', 'kill_on',
            'since_sabotage',  # 上次打開破壞地圖過了幾秒（破壞有冷卻；加了以後破壞那組的考試 0.61→0.65）
            # 有了地圖定位以後（video_where.py）：前 1 秒自己走多快、最近那個人走多快、兩個人是不是往同一個方向（-1～1）、

            'my_speed', 'other_speed', 'same_way', 'closing', 'hallway']


HEADS = ('kill', 'report', 'vent', 'sabotage', 'shift', 'vanish', 'together', 'leave', 'approach')
MOVES = ('together', 'leave', 'approach')
MOVE_AHEAD = 5     # 抱團、跟人看接下來幾秒
CLOSE, FAR = 2.5, 4.0
KILL_NEAR, KILL_GAP, KILL_QUICK = 3.0, 2, 3


# 讀一部影片的 .csv；回傳每幀的狀態（numpy 陣列的 dict）。舊的 .csv 沒有能力鍵那些欄，當作都沒有
def load(path):
    with open(path, encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    col = lambda k: np.array([float(r[k]) if r.get(k) not in (None, '') else 0.0 for r in rows])  # noqa: E731
    s = {'t': col('t')}
    evenly(path, s['t'], HZ)
    s['alive'] = col('rep_n') > 0.5
    s['impostor'] = col('sab_n') > ON
    lit = lambda k: (col(k + '_n') > ON) & (col(k + '_a') > LIT)  # noqa: E731
    s['kill_lit'] = lit('kill') | lit('acid')
    cd = col('cd') > 0
    # 冷卻數字在紅色警報時偶爾一兩幀沒抓到：前後 0.4 秒內都有就補起來（只補中間，不往外延）
    before = np.convolve(cd, np.ones(2), 'full')[:len(cd)] > 0
    after = np.convolve(cd[::-1], np.ones(2), 'full')[:len(cd)][::-1] > 0
    s['cd'] = cd | (np.r_[False, before[:-1]] & np.r_[after[1:], False])
    s['kill_on'] = s['kill_lit'] & ~s['cd']
    s['report_on'] = lit('rep')
    v0 = col('vent0_n') >= col('vent1_n')
    s['vent_lit'] = np.where(v0, lit('vent0'), lit('vent1'))
    s['in_vent'] = s['impostor'] & s['vent_lit'] & (col('sab_a') < LIT)  # 通風口亮、破壞暗：人在通風口裡
    s['vent_on'] = s['vent_lit'] & ~s['in_vent']
    s['body'] = col('body_n') > 0.8
    # 紅色警報在畫面上一閃一閃（一半的幀是紅的），遊戲那邊是整段破壞都算：前 1.6 秒內閃過紅就算
    # （只往回看：按下破壞後 1～2 秒警報才響，前後都看等於偷看未來）
    s['alert'] = np.convolve(col('alert'), np.ones(9), 'full')[:len(rows)] > 0
    s['sabotage_on'] = lit('sab') & ~s['in_vent']  # 破壞鍵亮著（按了會打開破壞地圖）
    s['sabmap'] = col('sabmap') > 0.2               # 破壞地圖開著
    # 能力鍵冷卻時字會變暗，只看亮不亮（變形者的圖示有白色塊，會被認成倒數數字，所以不看 cd10）
    s['shift_on'], s['unshift'] = lit('shift'), col('unshift_n') > ON
    s['shifter'] = (col('shift_n') > ON) | s['unshift']  # 這一幀他是變形者：變形鍵在畫面上（亮著、冷卻中都算）或正在變身
    s['vanish_on'], s['appear'] = lit('vanish'), col('appear_n') > ON
    # 船員職業的能力鍵（下排左邊）：工程師 VENT、科學家 VITALS 在畫面上＝這一局是這個職業；cd01 那格有冷卻數字；
    # 科學家打開的生命徵象面板另外掃（video_scan.py extra … vpanel → <影片>.vpanel.csv，沒掃過的當作沒開）
    s['engineer'], s['scientist'] = col('event_n') > ON, col('vitals_n') > ON
    s['eng_lit'], s['cd01'] = lit('event'), col('cd01') > 0
    s['vpanel'] = np.zeros(len(rows), bool)
    vp = os.path.splitext(path)[0] + '.vpanel.csv'
    if os.path.exists(vp):
        with open(vp, encoding='utf-8') as f:
            panel = [float(r['vpanel_n']) > 0.8 for r in csv.DictReader(f)]
        if len(panel) == len(rows):
            s['vpanel'] = np.array(panel)

    s['my_call'] = np.full(len(rows), -1, np.int8)
    mp = os.path.splitext(path)[0] + '.meetings.csv'
    if os.path.exists(mp):
        with open(mp, encoding='utf-8') as f:
            for r in csv.DictReader(f):
                if r.get('caller', '').isdigit() and r.get('my_slot', '').isdigit():
                    a = int(np.searchsorted(s['t'], float(r['start'])))
                    s['my_call'][a:a + 14 * HZ] = int(r['caller'] == r['my_slot'])
    # 緊急按鈕的面板、小遊戲的 X 關閉鈕（video_scan.py extra … tasks → <影片>.tasks.csv，沒掃過的當作沒有）
    s['emerg'] = col('emerg_n') > 0.8
    s['epanel'] = s['xbtn'] = np.zeros(len(rows), bool)
    tp = os.path.splitext(path)[0] + '.tasks.csv'
    if os.path.exists(tp):
        with open(tp, encoding='utf-8') as f:
            tr = list(csv.DictReader(f))
        if len(tr) == len(rows):
            s['epanel'] = np.array([float(r['epanel_n']) > 0.8 for r in tr])
            s['xbtn'] = np.array([float(r['xbtn_n']) > 0.8 for r in tr])
    # 監控室的螢幕、偵探的筆記開著（video_scan.py extra … tools → <影片>.tools.csv，沒掃過的當作沒開）
    s['cams'] = s['notes'] = np.zeros(len(rows), bool)
    op = os.path.splitext(path)[0] + '.tools.csv'
    if os.path.exists(op):
        with open(op, encoding='utf-8') as f:
            tl = list(csv.DictReader(f))
        if len(tl) == len(rows):
            s['cams'] = np.array([float(r['cams_n']) > 0.8 for r in tl])
            s['notes'] = np.array([float(r['notes_n']) > 0.8 for r in tl])
    seen, near = [], []
    for r, imp in zip(rows, s['impostor']):
        mine, ps = split_me(parse_names(r['names']), bool(imp))
        me = mine or ME
        seen.append(len(ps))
        near.append(min([np.hypot(x - me[0], y - me[1]) / PX_PER_UNIT for x, y in ps], default=6.0))
    s['seen'], s['near'] = np.minimum(np.array(seen, float), 5), np.minimum(np.array(near), 6.0)
    s.update(people(s, rows, path))

    s['step'] = np.zeros(len(rows))
    mpath = os.path.splitext(path)[0] + '.motion.csv'
    if os.path.exists(mpath):
        with open(mpath, encoding='utf-8') as f:
            mv = list(csv.DictReader(f))
        if len(mv) == len(rows):
            d = np.array([np.hypot(float(m['dx']), float(m['dy'])) for m in mv])
            ok = (np.array([float(m['conf']) for m in mv]) > 0.1) & s['alive'] & np.r_[False, s['alive'][:-1]] & (d < 1.5)
            s['step'] = np.where(ok, d, 0.0)
    return s



def read_skip(lines):
    out = {}
    for line in lines:
        p = line.split()
        if p and not p[0].startswith('#'):
            out.setdefault(p[0], []).append((float(p[1]), float('inf') if p[2] == 'end' else float(p[2])))
    return out


# 切掉不練的片段後留下來的每一段；回傳 [(起列, 迄列)]，不到 1 分鐘的不要（太短學不到東西，開頭結尾的特徵也不準）
def kept(t, skip):
    drop = np.zeros(len(t), bool)
    for a, b in skip:
        drop |= (t >= a) & (t < b)
    out, i = [], 0
    while i < len(t):
        j = i
        while j < len(t) and drop[j] == drop[i]:
            j += 1
        if not drop[i] and j - i >= 60 * HZ:
            out.append((i, j))
        i = j
    return out




# 回傳 {'my_speed', 'other_speed', 'same_way', 'closing', 'hallway'}，每幀一個數字
def people(s, rows, path):
    n = len(rows)
    out = {k: np.zeros(n) for k in ('my_speed', 'other_speed', 'same_way', 'closing', 'hallway')}
    wpath = os.path.splitext(path)[0] + '.where.csv'
    if not os.path.exists(wpath):
        return out
    with open(wpath, encoding='utf-8') as f:
        where = list(csv.DictReader(f))
    if len(where) != n:
        return out
    maps = {}
    me = np.full((n, 2), np.nan)
    others = [[] for _ in range(n)]
    for i, (w, r) in enumerate(zip(where, rows)):
        if not w['map'] or float(w['score']) < SURE:
            continue
        me[i] = (float(w['x']), float(w['y']))
        mp = maps.setdefault(w['map'], load_map(w['map']))
        out['hallway'][i] = float(room_at(mp, *me[i]) == 'Hallway')
        mine, ps = split_me(parse_names(r['names']), bool(s['impostor'][i]))
        ref = mine or ME
        others[i] = [(me[i][0] + (x - ref[0]) / PX_PER_UNIT, me[i][1] - (y - ref[1]) / PX_PER_UNIT) for x, y in ps]
    for i in range(HZ, n):
        a, b = me[i], me[i - HZ]
        if np.isnan(a[0]) or np.isnan(b[0]):
            continue
        v = a - b  # 1 秒走了多少（格／秒）
        out['my_speed'][i] = min(6.0, float(np.hypot(*v)))
        if not others[i] or not others[i - HZ]:
            continue
        cur, prev = np.array(others[i]), np.array(others[i - HZ])
        p = cur[int(np.argmin(np.hypot(*(cur - a).T)))]
        k = int(np.argmin(np.hypot(*(prev - p).T)))
        if np.hypot(*(prev[k] - p)) > 6:  # 1 秒走不到 6 格：不是同一個人
            continue
        u = p - prev[k]
        out['other_speed'][i] = min(6.0, float(np.hypot(*u)))
        if out['my_speed'][i] > 0.5 and out['other_speed'][i] > 0.5:
            out['same_way'][i] = float(np.dot(v, u) / (np.hypot(*v) * np.hypot(*u)))
        out['closing'][i] = float(np.clip(np.hypot(*(p - a)) - np.hypot(*(prev[k] - b)), -6, 6))
    return out


# 一串布林值變 True 之後過了幾秒（沒變過就是 cap）
def since_true(flag, cap):
    out, last = np.full(len(flag), cap, float), None
    for i, f in enumerate(flag):
        if f:
            last = i if last is None else last
        else:
            last = None
        out[i] = cap if last is None else min(cap, (i - last) / HZ)
    return out


# 上一次發生（事件那幀）之後過了幾秒；回傳陣列（還沒發生過是 cap）
def since_event(events, cap):
    out, last = np.full(len(events), cap, float), None
    for i, e in enumerate(events):
        if e:
            last = i
        if last is not None:
            out[i] = min(cap, (i - last) / HZ)
    return out


# 找出真人按下去的那一幀：殺人、自己報屍體、鑽進通風口、打開破壞地圖、變身、隱形；回傳 {名字: 布林陣列}
def presses(s):
    n = len(s['t'])
    out = {h: np.zeros(n, bool) for h in HEADS}
    hud = s['alive'] & s['impostor']
    for i in range(3, n - 3):
        k3, k15 = max(0, i - 3), max(0, i - 15)
        # 打開破壞地圖：前 0.6 秒還在走路（看得到破壞鍵），這一幀地圖開了
        if s['sabmap'][i] and not s['sabmap'][i - 1] and s['sabotage_on'][k3:i].any():
            out['sabotage'][k3 + int(np.flatnonzero(s['sabotage_on'][k3:i])[-1])] = True
        # 變身：前 3 秒內 SHIFT 亮著（中間會開選人的畫面、按鈕不見一下）→ 這一幀換成 UNSHIFT
        if s['unshift'][i] and s['alive'][i] and not s['unshift'][k15:i].any() and s['shift_on'][k15:i].any():
            out['shift'][k15 + int(np.flatnonzero(s['shift_on'][k15:i])[-1])] = True
        # 隱形：前 0.6 秒內 VANISH 亮著 → 這一幀換成 APPEAR
        if s['appear'][i] and s['alive'][i] and not s['appear'][k3:i].any() and s['vanish_on'][k3:i].any():
            out['vanish'][k3 + int(np.flatnonzero(s['vanish_on'][k3:i])[-1])] = True
        # 殺人：前 0.6 秒內殺人鍵亮著且冷卻好了 → 這一幀冷卻數字出現、報告鍵同時亮（殺手被移到屍體旁），

        later = slice(i, min(n, i + 5 * HZ))
        shown = s['cd'][later][hud[later]]
        lasts = len(shown) < 3 or shown.mean() >= 0.6  # 按鈕馬上不見（開會、這局結束）就看不出來，照其他條件算
        if lasts and s['impostor'][i] and s['cd'][i] and s['kill_on'][i - 3:i].any() and s['report_on'][i:i + 3].any() and not out['kill'][i - 5:i].any():
            j = i - 1 - int(np.argmax(s['kill_on'][i - 3:i][::-1]))
            out['kill'][j] = True
        # 鑽進通風口：前 1 秒不在通風口裡、站在通風口上（通風口亮）→ 這一幀在通風口裡
        if s['in_vent'][i] and not s['in_vent'][max(0, i - 5):i].any() and s['vent_on'][max(0, i - 5):i].any():
            k = max(0, i - 5)
            j = k + int(np.flatnonzero(s['vent_on'][k:i])[-1])
            out['vent'][j] = True
    # 自己報屍體：報屍體的開場出現前 1.6 秒內，自己的報告鍵亮著——但他只是在屍體旁邊、別人先報的也會這樣

    starts = np.flatnonzero(s['body'][1:] & ~s['body'][:-1]) + 1
    for b in starts:
        k = max(0, b - 8)
        lit = np.flatnonzero(s['report_on'][k:b] & s['alive'][k:b])
        if len(lit) and called_by_me(s, b, True):
            out['report'][k + int(lit[-1])] = True
    return out


# 第 i 幀開場的會議是不是他開的：會議畫面的擴音器認得出來就照它（load 的 my_call），認不出來用 guess（開場前的畫面猜的）；回傳 bool
def called_by_me(s, i, guess):
    known = s.get('my_call')
    return bool(guess) if known is None or known[i] < 0 else bool(known[i])



#   一次＝活著、不在通風口裡、報告鍵連著亮的一段（中間斷 1 秒內接起來）；後來他自己報了（presses 的 report）、
#   別人先報了（亮完 2 秒內報屍體的開場、不是他報的）、走開沒報（都不是）。
# 回傳 {'crew': {'times', 'self', 'other', 'left', 'secs'（他自己報的那幾次亮了幾秒才按）}, 'impostor': {…}}
def report_habits(s):
    press = presses(s)['report']
    lit = s['report_on'] & s['alive'] & ~s['in_vent']
    splash = np.flatnonzero(s['body'][1:] & ~s['body'][:-1]) + 1
    out = {r: {'times': 0, 'self': 0, 'other': 0, 'left': 0, 'secs': []} for r in ('crew', 'impostor')}
    on = np.flatnonzero(lit)
    runs = np.split(on, np.flatnonzero(np.diff(on) > HZ) + 1) if len(on) else []
    for run in runs:
        a, b = int(run[0]), int(run[-1]) + 1
        d = out['impostor' if s['impostor'][a] else 'crew']
        d['times'] += 1
        hit = np.flatnonzero(press[a:b])
        if len(hit):
            d['self'] += 1
            d['secs'].append(round(float(hit[0]) / HZ, 1))
        elif ((splash > b - 1) & (splash <= b + 2 * HZ)).any():
            d['other'] += 1
        else:
            d['left'] += 1
    return out


# 抱團、跟人的答案：看接下來 MOVE_AHEAD 秒（中間九成以上的幀在走路）——
#   一起走：七成的幀旁邊（CLOSE 格內）有人，而且自己走了 3 格以上（不是站著一起做任務）；
#   走開：最後 1 秒 FAR 格內都沒人，而且自己走了 2 格以上；走向別人：有一幀有人到 2 格內，到那時自己走了 2 格以上。
# 回傳 {名字: 布林陣列}（標在做決定的那一幀）
def moves(s):
    n, H = len(s['t']), MOVE_AHEAD * HZ
    out = {h: np.zeros(n, bool) for h in MOVES}
    travel = np.r_[0.0, np.cumsum(s['step'])]  # travel[b] - travel[a]：第 a..b-1 幀走了幾格
    close = (s['near'] <= CLOSE) & (s['seen'] > 0)
    far = (s['near'] > FAR) | (s['seen'] == 0)
    for i in range(n - H - 1):
        a, b = i + 1, i + 1 + H
        if s['alive'][a:b].mean() < 0.9:
            continue
        moved = travel[b] - travel[a]
        out['together'][i] = close[a:b].mean() >= 0.7 and moved >= 3
        out['leave'][i] = bool(far[b - HZ:b].all()) and moved >= 2
        hit = np.flatnonzero((s['near'][a:b] <= 2.0) & (s['seen'][a:b] > 0))
        out['approach'][i] = len(hit) > 0 and travel[a + hit[0] + 1] - travel[a] >= 2
    return out


# 開完會的那一幀：按鈕消失 5 秒以上又回來（開破壞地圖時按鈕也會被蓋住，但只有一兩秒）；回傳布林陣列
def meeting_ends(s):
    gone = np.convolve((~s['alive']).astype(float), np.ones(5 * HZ), 'full')[:len(s['alive'])] >= 5 * HZ
    return s['alive'] & np.r_[False, gone[:-1]]



# 當船員、當內鬼、開完會 15 秒內、紅色警報時、內鬼殺完人 10 秒內，各有幾幀在走、其中幾幀 CLOSE 格內有人。回傳 {情況: [有人, 全部]}
def habits(s):
    walking = s['alive'] & ~s['in_vent'] & (s['step'] > 0.2)
    near = (s['near'] <= CLOSE) & (s['seen'] > 0)
    since_meeting, since_kill = since_event(meeting_ends(s), 60), since_event(presses(s)['kill'], 60)
    cases = {'crew': ~s['impostor'], 'impostor': s['impostor'], 'after_meeting': since_meeting <= 15,
             'alert': s['alert'], 'after_kill': s['impostor'] & (since_kill <= 10)}
    return {k: [int((walking & c & near).sum()), int((walking & c).sum())] for k, c in cases.items()}




#   spoke／silent 這場講過話／沒講話（泡泡上的名字對得到名牌才算講過）；acc_me 指控過他（Mausser）、def_me 幫他說過話、
#   acc_other 指控過別人；claim 說自己是什麼職業、place 講過地點、task 講過任務。
# c：video_chat.py 一場的紀錄，me：他自己的名牌。回傳 {名牌: [情況…]}
def candidate_tags(c, me):
    lines = c.get('lines', [])
    accused, defended = c.get('accused', {}), c.get('defended', {})
    said = [(sp, acts, about) for sp, acts, about in lines if isinstance(sp, int)]
    role = {t for sp, acts, _ in lines if sp != 'me' for kind, tg, r in acts if kind == 'accuse' and r for t in tg}
    out = {}
    for k in c['alive']:
        if k == me:
            continue
        n = accused.get(str(k), 0)
        mine = [(acts, about) for sp, acts, about in said if sp == k]
        hits = {'def': defended.get(str(k), 0) > 0, 'role': k in role, 'spoke': bool(mine), 'silent': not mine,
                'acc_me': any(kind == 'accuse' and me in tg for acts, _ in mine for kind, tg, _ in acts),
                'def_me': any(kind == 'defend' and me in tg for acts, _ in mine for kind, tg, _ in acts),
                'acc_other': any(kind == 'accuse' and any(t not in (me, k) for t in tg) for acts, _ in mine for kind, tg, _ in acts),
                'claim': any('r' in about for _, about in mine), 'place': any('p' in about for _, about in mine),
                'task': any('t' in about for _, about in mine)}
        out[k] = ['all', 'acc2' if n >= 2 else 'acc1' if n == 1 else 'acc0'] + [t for t, hit in hits.items() if hit]
    return out



# video_sight.py 的 <影片>.sight.jsonl，一秒看一次）：
#   all 每個人都有；seen／unseen 這一輪（開頭 SPAWN 秒大家都在會議桌旁，不算）看到過／沒看到過；end 開會前 SEEN_END 秒內還看到；long 看到 SEEN_LONG 秒以上；near 到過他身邊 NEAR 格內；
#   rooms2 在兩個以上的房間看到過（走廊不算）；jump 兩次看到之間移動得比走路快（JUMP 格／秒以上；鑽通風口，或名字認錯）；
#   victim 跟這一輪死掉的人（這一輪看到過、開會時已經死了）同時出現在畫面上、相距 WITH 格內；
#   victim_last 那個死掉的人最後一次被他看到時在旁邊；body 他自己報屍體的那場，開會前 5 秒內在畫面上。
# 名牌名字讀不出來的人對不到畫面上的名字，不算。c：video_chat.py 一場的紀錄，sg：video_sight.py 同一場的紀錄，me：他自己的名牌，
# start：會議開始秒，my_body：這場是不是他自己報屍體。回傳 {名牌: [情況…]}
def sight_tags(c, sg, me, start, my_body):
    # 每一輪開頭大家都從會議桌旁出發，那幾秒誰都看得到誰，不算
    seen = {int(k): [x for x in v if x[0] >= (sg['from'] or 0) + SPAWN] for k, v in sg['seen'].items()}
    seen = {k: v for k, v in seen.items() if v}
    victims = [k for k in seen if k not in c['alive'] and k != me]
    out = {}
    for k in c['alive']:
        p = c['plates'][k]
        if k == me or not p or not any(len(v) >= 3 for v in p[0]):
            continue
        v = seen.get(k, [])
        at = {s[0]: s for s in v}
        known = [s for s in v if s[1] is not None]
        hits = {'seen': bool(v), 'unseen': not v, 'end': bool(v) and start - v[-1][0] <= SEEN_END, 'long': len(v) >= SEEN_LONG,
                'near': any(np.hypot(s[4], s[5]) <= NEAR for s in v), 'rooms2': len({s[3] for s in known if s[3]} - {'Hallway'}) >= 2,
                'jump': any(b[0] - a[0] >= 2 and np.hypot(b[1] - a[1], b[2] - a[2]) / (b[0] - a[0]) >= JUMP for a, b in zip(known, known[1:])),
                'body': my_body and bool(v) and start - v[-1][0] <= 5}
        for u in victims:
            both = [(s, at[s[0]]) for s in seen[u] if s[0] in at]
            if any(np.hypot(a[4] - b[4], a[5] - b[5]) <= WITH for a, b in both):
                hits['victim'] = True
            last = seen[u][-1]
            if last[0] in at and np.hypot(last[4] - at[last[0]][4], last[5] - at[last[0]][5]) <= WITH:
                hits['victim_last'] = True
        out[k] = ['all'] + [t for t, hit in hits.items() if hit]
    return out





#     caller 這個人開的會、seen 這一輪他在畫面上看到過（sight_tags；這一輪他自己走不到 MIN_ROUND 秒、名牌名字讀不出來的當沒看到）；
#   跳過（SUSPECT_SKIP）：crowd＝活著的別人有幾個÷10、button 按緊急按鈕開的（不是報屍體）、my_call 他自己開的。
#   試過沒用、沒放的（拿沒看過的影片考，分數沒變好）：被說是內鬼職業、是不是被指控最多的、指控過別人、幫他說過話、講了自己的職業／地點／任務、
#     跟這一輪死掉的人一起出現過、他報屍體時在畫面上。
# c：video_chat.py 一場的紀錄，sg：video_sight.py 同一場的紀錄（沒有給 None），r：<影片>.meetings.csv 的那一列（my_slot 要是數字），
# mine：他投給誰（名牌編號的字串或 'skip'）。回傳 {'x': [每個人的特徵], 'z': 跳過的特徵, 'y': 他選了第幾個（跳過＝人數）}；沒有別的活人回 None
SUSPECT_CAND = ['acc1', 'acc2', 'spoke', 'acc_me', 'def', 'caller', 'seen']
SUSPECT_SKIP = ['crowd', 'button', 'my_call']
SUSPECT_L2 = 0.3     # 懲罰：0.1／0.3／1／3 比過，0.3 和 1 差不多、3 變差
MIN_SUSPECT = 50     # 那個身分至少要有幾場才練


def suspect_meeting(c, sg, r, mine):
    me = int(r['my_slot'])
    chat = candidate_tags(c, me)
    if not chat:
        return None
    sight = sight_tags(c, sg, me, float(r['start']), False) if sg and sg['secs'] >= MIN_ROUND else {}
    x = []
    for k, tags in chat.items():
        has = set(tags) | set(sight.get(k, [])) | ({'caller'} if str(k) == r.get('caller') else set())
        x.append([float(f in has) for f in SUSPECT_CAND])
    z = [len(chat) / 10, float(r.get('kind') == 'button'), float(r.get('caller') == r['my_slot'])]
    return {'x': x, 'z': z, 'y': list(chat).index(int(mine)) if mine.isdigit() else len(chat)}


# 條件式 logit（牛頓法、L2）：一場會議裡每個人的分數是 x·w，跳過的分數是 u[0]＋z·u[1:]，他選每一個的機率是 exp(分數) 佔全部的比例。
# ms：[{'x', 'z', 'y'}]（suspect_meeting 的）。回傳 (w, u)
def fit_choice(ms, l2=SUSPECT_L2, iters=25):
    n, d, e, most = len(ms), len(ms[0]['x'][0]), len(ms[0]['z']) + 1, max(len(m['x']) for m in ms)
    A = np.zeros((n, most + 1, d + e))        # 每場補到一樣多人，最後一格是跳過；mask＝真的有東西的格子
    mask, Y = np.zeros((n, most + 1), bool), np.zeros((n, most + 1))
    for i, m in enumerate(ms):
        k = len(m['x'])
        A[i, :k, :d], A[i, most, d:] = m['x'], [1.0] + list(m['z'])
        mask[i, :k] = mask[i, most] = True
        Y[i, m['y'] if m['y'] < k else most] = 1
    pen = np.r_[np.full(d, l2), 1e-6, np.full(e - 1, l2)]   # 跳過的常數項不罰

    # 權重 t 的機率表和要拉高的那個數（他實際選的那格的 log 機率加總，扣掉懲罰）
    def look(t):
        s = np.where(mask, A @ t, -1e9)
        p = np.exp(s - s.max(1, keepdims=True))
        p /= p.sum(1, keepdims=True)
        return p, float(np.log(p[Y > 0]).sum() - 0.5 * (pen * t * t).sum())
    t = np.zeros(d + e)
    p, best = look(t)
    for _ in range(iters):
        mean = np.einsum('nk,nkd->nd', p, A)
        g = np.einsum('nk,nkd->d', Y - p, A) - pen * t
        H = np.einsum('nk,nkd,nke->de', p, A, A) - mean.T @ mean + np.diag(pen)
        step = np.linalg.solve(H, g)
        while True:  # 一步跨太大（跳過很多的資料會衝過頭）就砍半，砍到有變好為止
            p2, got = look(t + step)
            if got >= best or np.abs(step).max() < 1e-9:
                break
            step = step / 2
        if got - best < 1e-10:
            break
        t, p, best = t + step, p2, got
    return t[:d], t[d:]


# 一場會議他選每個人、跳過的機率（最後一個是跳過）；回傳陣列
def choice_probs(w, u, m):
    s = np.r_[np.array(m['x']) @ w, u[0] + np.array(m['z']) @ u[1:]]
    p = np.exp(s - s.max())
    return p / p.sum()


# 懷疑數值的考試：每部影片輪流當考題（用其他影片練）。ms：[{'video', 'x', 'z', 'y'}]。
# 回傳 {'meetings', 'picks'（他投了人的場數）, 'top1'（那幾場裡他投的人機率排第一的比例，同分算沒中）, 'random'（亂猜排第一的機率）,
#   'auc'（每個人一筆：他投的排前面）, 'skip_auc'（每場一筆：他跳過的排前面）, 'calibration': [[機率下限, 平均猜多少, 實際多少, 筆數]]}
def suspect_exam(ms):
    P, Y, SP, SY, hit, picks, rand = [], [], [], [], 0, 0, []
    for test in sorted({m['video'] for m in ms}):
        train = [m for m in ms if m['video'] != test]
        if len(train) < MIN_SUSPECT:
            continue
        w, u = fit_choice(train)
        for m in (m for m in ms if m['video'] == test):
            p, k = choice_probs(w, u, m), len(m['x'])
            P += list(p[:k])
            Y += [float(i == m['y']) for i in range(k)]
            SP.append(p[k])
            SY.append(float(m['y'] == k))
            if m['y'] < k:
                picks += 1
                rand.append(1 / k)
                hit += int((p[:k] >= p[m['y']]).sum() == 1)
    P, Y = np.array(P), np.array(Y)
    cal = [[lo, round(float(P[sel].mean()), 3), round(float(Y[sel].mean()), 3), int(sel.sum())]
           for lo, hi in ((0, .05), (.05, .1), (.1, .2), (.2, .35), (.35, .5), (.5, 1.01)) if (sel := (P >= lo) & (P < hi)).sum()]
    r3 = lambda v: None if v is None else round(float(v), 3)  # noqa: E731
    return {'meetings': len(ms), 'picks': picks, 'top1': r3(hit / picks if picks else None), 'random': r3(np.mean(rand) if rand else None),
            'auc': r3(auc(P, Y) if len(P) else None), 'skip_auc': r3(auc(np.array(SP), np.array(SY)) if SP else None), 'calibration': cal}


# 練懷疑數值：船員、內鬼各一份（那個身分不到 MIN_SUSPECT 場、或拿沒看過的影片考 AUC 不到 MIN_AUC 的不存）。by_role：{'crew': [{'video', 'x', 'z', 'y'}], …}。
# 回傳 {'crew': {'cand': 每個人的特徵名, 'skip': 跳過的特徵名, 'w': 每個人的權重, 'u': 跳過的權重（第一個是常數）, 'exam': suspect_exam 的}, …}
def train_suspect(by_role):
    out = {}
    for role, ms in by_role.items():
        if len(ms) < MIN_SUSPECT:
            print(f'  懷疑數值 {role}：只有 {len(ms)} 場，不練')
            continue
        exam = suspect_exam(ms)
        print(f'  懷疑數值 {role}：{exam["meetings"]} 場，拿沒看過的影片考——他投了人的 {exam["picks"]} 場裡他投的人排第一 {exam["top1"]:.0%}（亂猜 {exam["random"]:.0%}）、'
              f'每個人一筆 AUC {exam["auc"]}、跳過 AUC {exam["skip_auc"]}；猜的機率對實際：'
              + '、'.join(f'猜 {a:.0%} 實際 {b:.0%}（{n} 筆）' for _, a, b, n in exam['calibration']))
        if exam['auc'] is None or exam['auc'] < MIN_AUC:
            print(f'  懷疑數值 {role}：考試 {exam["auc"]} 太接近亂猜，不存')
            continue
        w, u = fit_choice(ms)
        out[role] = {'cand': SUSPECT_CAND, 'skip': SUSPECT_SKIP, 'w': w.round(4).tolist(), 'u': u.round(4).tolist(), 'exam': exam}
        print(f'    權重：' + '、'.join(f'{k} {v:+.2f}' for k, v in zip(SUSPECT_CAND, w)) + '｜跳過：' + '、'.join(f'{k} {v:+.2f}' for k, v in zip(['常數'] + SUSPECT_SKIP, u)))
    return out



#   投出內鬼、投出不是內鬼的人、投出了人但房間沒公布身分（ejected）、大家跳過、平手各幾場（沒認到句子的不算）；

#   他投給誰：my_skip 跳過幾場（結算看得到、跳過那條卻沒有票的不算：多半是他的倒讚沒認到）、
#   my_none 時間到了還沒投幾場（SKIP VOTE 鍵到結算才不見；遊戲不算跳過，結算跳過那條也沒有他）、my_pick 投了人幾場；
#   投了人又看得到結算的 pick_seen 場裡，pick_out 他投的人被投出去（結算票數最多、比跳過多的那個名牌，結果又是投出了人）、
#   pick_out_imp 其中是內鬼的；with_me 跟他投同一個人的另外幾票；

#   voted_caller_body／voted_caller_button 其中他投給開會那個人的；called_self 他自己開的（擴音器在他自己名牌上）；

#   alive_11／alive_8／alive_6／alive_5 活著 11 人以上、8～10、6～7、5 人以下（會議畫面數的）看得到他投給誰的場數，skip_alive_* 其中跳過的。

#   又投了人的 chat_pick 場裡，pick_named 他投的人被別人點名過、pick_top 是被點名最多的（同票都算）、pick_self 他自己在聊天點名過；
#   named_share／top_share 同一場隨便挑一個活人（不算他自己）被點名過／是最多的機率加總（除以 chat_pick 是平均，當對照）；

#   pick_defended 被別人幫忙說話過、pick_self_accused 他自己在聊天指控過，accused_share／top_accused_share 隨便一個活人的對照；

# span＝(開始秒, 結束秒) 時只算這段時間裡開始的會議（切掉重複片段後的一段）。回傳 {名稱: 場數或清單}；沒掃過回 {}
def meeting_outcomes(path, span=None):
    mp = os.path.splitext(path)[0] + '.meetings.csv'
    if not os.path.exists(mp):
        return {}
    out = {'vote_delays': [], 'with_me': []}
    chat = {}
    cp = os.path.splitext(path)[0] + '.chat.jsonl'
    if os.path.exists(cp):
        with open(cp, encoding='utf-8') as f:
            chat = {round(c['start'], 1): c for c in map(json.loads, f)}
    sight = {}
    sp = os.path.splitext(path)[0] + '.sight.jsonl'
    if os.path.exists(sp):
        with open(sp, encoding='utf-8') as f:
            sight = {round(x['start'], 1): x for x in map(json.loads, f)}

    def add(k, n=1):  # 這一項加 n（場數加一）
        out[k] = out.get(k, 0) + n
    with open(mp, encoding='utf-8') as f:
        for r in csv.DictReader(f):
            if span and not span[0] <= float(r['start']) <= span[1]:
                continue
            if r['outcome']:
                add(r['outcome'])
            if r.get('vote_start') and r.get('voted_at') and float(r['voted_at']) > float(r['vote_start']):
                out['vote_delays'].append(round(float(r['voted_at']) - float(r['vote_start']), 1))
            mine = r.get('my_vote', '')
            b = [int(x) for x in r.get('ballots', '').split()]
            if mine == 'skip' and not r.get('voted_at'):
                mine = 'none'
            elif mine == 'skip' and len(b) == 16 and b[15] == 0:
                mine = ''
            if mine in ('skip', 'none'):
                add('my_' + mine)
            if mine and r.get('alive', '').isdigit():
                n = int(r['alive'])
                band = '11' if n >= 11 else '8' if n >= 8 else '6' if n >= 6 else '5'
                add('alive_' + band)
                out.setdefault('skip_alive_' + band, 0)
                if mine == 'skip':
                    add('skip_alive_' + band)
            caller, me = r.get('caller', ''), r.get('my_slot', '')
            if mine and caller.isdigit() and me.isdigit() and r.get('kind'):
                who = 'self' if caller == me else r['kind']
                add('called_' + who)
                out.setdefault('skip_' + who, 0)
                if mine == 'skip':
                    add('skip_' + who)
                if mine == caller and who != 'self':
                    add('voted_caller_' + who)
            c = chat.get(round(float(r['start']), 1))
            sg = sight.get(round(float(r['start']), 1))
            if sg and c and me.isdigit() and sg['secs'] >= MIN_ROUND and mine in ('skip',) + tuple(str(k) for k in c['alive']):
                tagged = sight_tags(c, sg, int(me), float(r['start']), caller == me and r.get('kind') == 'body')
                add('see_meetings')
                for k, tags in tagged.items():
                    for tag in tags:
                        add('see_' + tag)
                        add('see_' + tag + '_v', int(mine == str(k)))
            if mine and c and sum(1 for w, _ in c['said'] if not re.sub(r'[^a-z]', '', w.lower()).startswith('mauss')) >= 3:
                named = {int(k): n for k, n in c['mentions'].items()}
                accused = {int(k): n for k, n in c.get('accused', {}).items()}
                defended = {int(k): n for k, n in c.get('defended', {}).items()}
                others = [k for k in c['alive'] if str(k) != me] or c['alive']

                # 他投的人在這份計數裡有沒有、是不是最多的，和隨便一個活人的對照；回傳 None
                def compare(counts, hit, best, share, top_share):
                    top = max(counts.values(), default=0)
                    add(hit, int(counts.get(int(mine), 0) > 0))
                    add(best, int(top > 0 and counts.get(int(mine), 0) == top))
                    add(share, round(sum(counts.get(k, 0) > 0 for k in others) / len(others), 4) if others else 0.0)
                    add(top_share, round(sum(top > 0 and counts.get(k, 0) == top for k in others) / len(others), 4) if others else 0.0)
                if mine.isdigit():
                    add('chat_pick')
                    compare(named, 'pick_named', 'pick_top', 'named_share', 'top_share')
                    compare(accused, 'pick_accused', 'pick_top_accused', 'accused_share', 'top_accused_share')
                    add('pick_defended', int(defended.get(int(mine), 0) > 0))
                    add('pick_self', int(int(mine) in c['mine']))
                    add('pick_self_accused', int(int(mine) in c.get('mine_accused', [])))
                elif mine == 'skip':
                    add('chat_skip')
                    add('skip_accused', int(max(accused.values(), default=0) >= 2))
                lines = c.get('lines', [])

                # 第一則指控名牌 k 的是第幾則（by_me：他自己講的還是別人講的）；沒有回 None
                def first(by_me, k):
                    return next((i for i, (sp, acts, _) in enumerate(lines)
                                 if (sp == 'me') == by_me and any(kind == 'accuse' and k in tg for kind, tg, _ in acts)), None)
                for k in c.get('mine_accused', []) if lines else []:
                    fm, fo = first(True, k), first(False, k)
                    if fm is not None:
                        add('said_acc')
                        add('said_first', int(fo is None or fm < fo))
                        add('said_followed', int(fo is not None and fm < fo))
                if lines and mine.isdigit():
                    fm, fo = first(True, int(mine)), first(False, int(mine))
                    add('order_seen')
                    for key, hit in (('order_me_first', fm is not None and fo is not None and fm < fo),
                                     ('order_others_first', fm is not None and fo is not None and fo < fm),
                                     ('order_only_me', fm is not None and fo is None), ('order_only_others', fm is None and fo is not None)):
                        add(key, int(hit))
                if lines and me.isdigit() and mine in ('skip',) + tuple(str(k) for k in c['alive']):
                    for k, tags in candidate_tags(c, int(me)).items():
                        for tag in tags:
                            add('cand_' + tag)
                            add('cand_' + tag + '_v', int(mine == str(k)))
                    one = suspect_meeting(c, sg, r, mine)
                    if one:
                        out.setdefault('suspect', []).append(one)
            if not mine.isdigit():
                continue
            add('my_pick')
            ejected = r['outcome'] in ('impostor', 'innocent', 'ejected')
            if len(b) != 16 or b[int(mine)] == 0 or not (ejected or r['outcome'] in ('skipped', 'tie')):
                continue  # 沒看到結算、數到的票跟他投的對不上、沒認到結果：這場不算投出去沒
            top = max(b[:15])
            out_slot = b.index(top) if ejected and top > b[15] and b[:15].count(top) == 1 else None
            if ejected and out_slot is None:
                continue  # 有人被投出去但票數數不出是誰
            add('pick_seen')
            out['with_me'].append(b[int(mine)] - 1)
            if out_slot == int(mine):
                add('pick_out')
                if r['outcome'] == 'impostor':
                    add('pick_out_imp')
    return out




#     開場前 4 秒內看得到緊急按鈕的面板＝他自己按的（會議畫面的擴音器認得出來就照它）；面板打開幾次（5 秒內不重算；打開了沒按＝在冷卻或改變主意）
#   任務：小遊戲的 X 關閉鈕在畫面上、又不是生命徵象面板或緊急按鈕面板＝在做任務（活著的船員）；連著的算一次（斷 1 幀補起來），至少 0.6 秒
# 回傳 {'emergency': {'presses', 'opened', 'button', 'body', 'frames'（活著的幀數）}, 'tasks': {'seconds'（每次幾秒）, 'frames'（活著當船員的幀數）}}
def task_use(s):
    n = len(s['t'])

    # 每段 True 的開頭，gap 幀內不重算；回傳開頭的幀編號
    def starts(x, gap):
        out = []
        for i in range(1, n):
            if x[i] and not x[i - 1] and (not out or i - out[-1] > gap):
                out.append(i)
        return out

    button, body = starts(s['emerg'], 10 * HZ), starts(s['body'], 10 * HZ)
    presses = sum(1 for i in button if called_by_me(s, i, s['epanel'][max(0, i - 4 * HZ):i].any()))
    task = s['xbtn'] & ~s['vpanel'] & ~s['epanel'] & s['alive'] & ~s['impostor']
    task[1:-1] |= task[:-2] & task[2:]
    seconds, i = [], 0
    while i < n:
        j = i
        while j < n and task[j]:
            j += 1
        if j - i >= 3:
            seconds.append((j - i) / HZ)
        i = max(j, i + 1)
    return {'emergency': {'presses': presses, 'opened': len(starts(s['epanel'], 5 * HZ)), 'button': len(button), 'body': len(body),
                          'frames': int(s['alive'].sum())},
            'tasks': {'seconds': seconds, 'frames': int((s['alive'] & ~s['impostor']).sum())}}



#   科學家：生命徵象面板打開的那一幀（前 1 秒 VITALS 鍵在畫面上），記每次開幾秒；
#   工程師：鑽完通風口出來、冷卻數字出現的那一幀（前 3 秒 VENT 鍵亮著、數字接著撐得住、5 秒內不重算）——畫面上分不清什麼時候鑽進去

# 回傳 {'scientist': {'uses', 'frames', 'look'（每次開幾幀的總和）}, 'engineer': {'uses', 'frames'}}；frames＝活著、是這個職業的幀數
def ability_uses(s):
    n = len(s['t'])
    sci = engi = look = 0
    last = -99
    for i in range(1, n):
        if s['vpanel'][i] and not s['vpanel'][i - 1] and s['scientist'][max(0, i - HZ):i].any():
            sci += 1
            j = i
            while j < n and s['vpanel'][j]:
                j += 1
            look += j - i
        if s['cd01'][i] and not s['cd01'][i - 1] and s['eng_lit'][max(0, i - 3 * HZ):i].any() \
                and s['cd01'][i:i + 2 * HZ].mean() >= 0.6 and i - last > 5 * HZ:
            engi += 1
            last = i
    alive = s['alive']
    return {'scientist': {'uses': sci, 'frames': int((alive & s['scientist']).sum()), 'look': look},
            'engineer': {'uses': engi, 'frames': int((alive & s['engineer']).sum())}}



#   監控室的螢幕、偵探的筆記各打開幾次、每次幾秒（連著的算一次，中間斷 1 秒內接起來）。管理室的地圖 30 部影片裡沒看他開過，不數。
#   frames＝活著在走路的幀數（報告鍵在畫面上；面板開著的那幾秒不在裡面）；筆記只有偵探有，畫面上分不出哪幾局他是偵探，沒有另外的分母。
# 回傳 {'cams': {'uses', 'secs': [每次幾秒], 'frames'}, 'notes': {…}}
def tool_uses(s):
    out = {}
    for k in ('cams', 'notes'):
        on, secs, i = s[k], [], 0
        while i < len(on):
            if on[i]:
                j = i
                while on[j + 1:j + 1 + HZ].any():
                    j += 1 + int(np.argmax(on[j + 1:j + 1 + HZ]))
                secs.append(round((j - i + 1) / HZ, 1))
                i = j + 1
            else:
                i += 1
        out[k] = {'uses': len(secs), 'secs': secs, 'frames': int(s['alive'].sum())}
    return out



def examples(s):
    p = presses(s)
    mv = moves(s)
    meeting_end = meeting_ends(s)
    base = {
        'impostor': s['impostor'], 'alone': s['seen'] == 0, 'one': s['seen'] == 1, 'seen': s['seen'], 'near': s['near'],
        'alert': s['alert'], 'since_kill': since_event(p['kill'], 60), 'since_meeting': since_event(meeting_end, 60),
        'since_sabotage': since_event(p['sabotage'], 60),
        'vent_on': s['vent_on'], 'report_on': s['report_on'], 'kill_on': s['kill_on'],
        **{k: s[k] for k in ('my_speed', 'other_speed', 'same_way', 'closing', 'hallway')},
    }
    out = {}
    near_someone = (s['near'] <= CLOSE) & (s['seen'] > 0)
    heads = (('kill', s['kill_on']), ('report', s['report_on']), ('vent', s['vent_on']),
             ('sabotage', s['sabotage_on']), ('shift', s['shift_on']), ('vanish', s['vanish_on']),
             ('together', near_someone), ('leave', near_someone), ('approach', (s['seen'] > 0) & (s['near'] > FAR)))
    counts = {}
    for h, on in heads:
        ok = on & s['alive'] & ~s['in_vent']
        if h not in ('report',) + MOVES:
            ok &= s['impostor']
        feats = dict(base, on_sec=since_true(on, 5))
        X = np.stack([np.asarray(feats[f], float) for f in FEATURES], 1)[ok]
        if h in MOVES:
            y = mv[h][ok]
            counts[h] = int((y[1:] & ~y[:-1]).sum() + (y[0] if len(y) else 0))
        else:
            y = np.convolve(p[h].astype(float), np.ones(int(AHEAD * HZ) + 1), 'full')[int(AHEAD * HZ):][:len(ok)][ok] > 0
            counts[h] = int(p[h].sum())
        out[h] = (X, y.astype(float))
    return out, counts



# 房間名要連著認到 3 幀才算進了那個房間，免得認錯一兩幀多出來回）。groups：video_rooms.json 認過名字的群。
# skip＝[(開始秒, 結束秒)]：那段不算（重複的片段），跟開會一樣斷開。回傳 {'crew': {從: {到: 次數}}, 'impostor': {…}}
def room_moves(path, groups, skip=()):
    with open(path, encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    out = {'crew': {}, 'impostor': {}}
    last, cand, run, gone = '', '', 0, 0
    for r in rows:
        if any(a <= float(r['t']) < b for a, b in skip):
            last, cand, run, gone = '', '', 0, 0
            continue
        if float(r['rep_n']) <= 0.5:
            gone += 1
            if gone >= 5 * HZ:
                last, cand, run = '', '', 0
            continue
        gone = 0
        room = room_of(r.get('room', ''), groups)
        run = run + 1 if room == cand else 1
        cand = room
        if not room or run != 3:
            continue
        if last and room != last:
            role = 'impostor' if float(r['sab_n']) > ON else 'crew'
            to = out[role].setdefault(last, {})
            to[room] = to.get(room, 0) + 1
        last = room
    return out


# 邏輯斯迴歸（牛頓法、L2）；回傳 (w, b)
def fit(X, y, l2=1.0, iters=30):
    w, b = np.zeros(X.shape[1]), 0.0
    for _ in range(iters):
        z = np.clip(X @ w + b, -30, 30)
        p = 1 / (1 + np.exp(-z))
        g = np.r_[X.T @ (p - y) + l2 * w, (p - y).sum()]
        Xb = np.c_[X, np.ones(len(X))]
        H = (Xb * (p * (1 - p))[:, None]).T @ Xb + np.diag(np.r_[np.full(X.shape[1], l2), 1e-6])
        step = np.linalg.solve(H, g)
        w, b = w - step[:-1], b - step[-1]
    return w, b


# 排名算的 AUC（0.5＝亂猜、1＝全對）；只有一種答案時回 None
def auc(score, y):
    pos, neg = score[y > 0], score[y <= 0]
    if not len(pos) or not len(neg):
        return None
    order = np.argsort(np.r_[pos, neg])
    ranks = np.empty(len(order))
    ranks[order] = np.arange(1, len(order) + 1)
    return float((ranks[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


# 練一個數值：標準化後回歸；回傳存檔用的 dict
def train_head(X, y):
    mean, std = X.mean(0), X.std(0)
    std = np.where(std < 1e-3, 1.0, std)
    w, b = fit((X - mean) / std, y, l2=L2)
    return {'mean': mean.round(4).tolist(), 'std': std.round(4).tolist(), 'w': w.round(4).tolist(), 'b': round(float(b), 4)}


# 用存好的權重算機率
def predict(m, X):
    z = ((X - np.array(m['mean'])) / np.array(m['std'])) @ np.array(m['w']) + m['b']
    return 1 / (1 + np.exp(-np.clip(z, -30, 30)))


# 自我檢查：造一段假的按鈕紀錄，確認抓得到殺人、報屍體、鑽通風口，倒數最後幾秒不算殺人，回歸分得開；有錯直接丟 AssertionError
def selftest():
    # 殺人之前被殺的人在畫面上待了多久：1 號 10～20 秒每秒都在、1 格外，20.4 秒被殺之後沒再出現 → 連著 10.4 秒；
    # 2 號也在但 4 格外（不是被殺的）；3 號殺人時也在旁邊但 25 秒還看得到（活著）；中間斷 2 秒以內算連著，斷 4 秒就重算；不在任何一輪裡的殺人不算
    import tempfile
    dk = tempfile.mkdtemp()
    with open(os.path.join(dk, 'k.sight.jsonl'), 'w', encoding='utf-8') as f:
        f.write(json.dumps({'start': 60, 'from': 0, 'secs': 60, 'seen': {
            '1': [[x, None, None, None, 1.0, 0.0] for x in (2.0, 3.0, 10.0, 11.0, 13.0, 14.0, 15.0, 16.0, 17.0, 18.0, 19.0, 20.0)],
            '2': [[x, None, None, None, 4.0, 0.0] for x in (18.0, 19.0, 20.0, 30.0)],
            '3': [[x, None, None, None, 0.5, 0.0] for x in (19.0, 20.0, 25.0)]}}) + '\n')
    assert kill_watch(os.path.join(dk, 'k.csv'), [20.4, 70.0]) == [{'t': 20.4, 'on': 10.4, 'first': 10.4}], kill_watch(os.path.join(dk, 'k.csv'), [20.4, 70.0])  # 2、3 秒那兩次在會議桌旁，不算第一次看到
    assert kill_watch(os.path.join(dk, 'none.csv'), [20.4]) == [], '沒有看到誰的紀錄'
    rows = [{'t': 0, 'on': x, 'first': x + 5} for x in (1, 2, 3, 4, 6, 8, 10, 20)]
    assert kill_watch_summary(rows, 12) == {'kills': 12, 'n': 8, 'on': [2.8, 5.0, 8.5], 'quick': 0.375, 'quick_sec': 3, 'first': 10.0}, kill_watch_summary(rows, 12)
    assert kill_watch_summary(rows[:3], 3) is None, '太少不給'
    n2 = 100 * HZ
    s2 = {k: np.zeros(n2, bool) for k in ('alive', 'impostor', 'in_vent', 'shift_on', 'unshift')}
    s2['t'] = np.arange(n2) / HZ
    s2['alive'][:] = s2['impostor'][:] = True
    s2['shift_on'][:40 * HZ] = True
    s2['shifter'] = s2['shift_on'].copy()  # 前 40 秒是變形者
    s2['in_vent'][13 * HZ + 1:17 * HZ + 1] = True
    s2['in_vent'][15 * HZ] = False  # 中間斷一幀算同一次
    p2 = {h: np.zeros(n2, bool) for h in HEADS}
    p2['kill'][10 * HZ] = p2['vent'][13 * HZ] = p2['sabotage'][40 * HZ] = p2['shift'][20 * HZ] = p2['kill'][90 * HZ] = True
    ak = after_kill(s2, p2)
    assert ak == {'kills': 1, 'vent10': 1, 'sab60': 1, 'shifter_kills': 1, 'shift30': 1, 'vent_secs': [4.0], 'imp_frames': n2, 'sabotages': 1, 'shifter_frames': 40 * HZ, 'shifts': 1}, ak
    assert after_kill_summary([ak] * 3) is None, '殺人太少不給'
    sm = after_kill_summary([ak] * 8)
    assert sm == {'kills': 8, 'vent10': 1.0, 'sab60': 1.0, 'shift30': 1.0, 'shifter_kills': 8, 'vent_secs': [4.0, 4.0, 4.0], 'vent_n': 8, 'sab_every_min': 1.7, 'shift_every_min': 0.7}, sm
    # 鑽通風口：第一次 2 秒、A 進去 B 出來；第二次 12 秒、同一個房間；第三次出來那一刻按鈕不見了（開會）是被打斷的，前後 3 秒內沒認到房間
    n3 = 40 * HZ
    s3 = {'t': np.arange(n3) / HZ, 'in_vent': np.zeros(n3, bool), 'alive': np.ones(n3, bool)}
    s3['in_vent'][5 * HZ:7 * HZ] = s3['in_vent'][10 * HZ:22 * HZ] = s3['in_vent'][30 * HZ:31 * HZ] = True
    s3['in_vent'][15 * HZ] = False  # 中間斷一幀算同一次
    s3['alive'][31 * HZ:] = False
    room3 = [''] * n3
    room3[4 * HZ], room3[7 * HZ + 2], room3[9 * HZ], room3[23 * HZ] = 'A', 'B', 'C', 'C'
    vs = vent_stays(s3, room3)
    assert vs == [{'sec': 2.0, 'cut': False, 'pre': 'A', 'post': 'B'}, {'sec': 12.0, 'cut': False, 'pre': 'C', 'post': 'C'}, {'sec': 1.0, 'cut': True, 'pre': '', 'post': ''}], vs
    assert vent_stay_summary(vs) is None, '太少不給'
    vm = vent_stay_summary(vs * 4)
    assert vm == {'n': 8, 'secs': [2.0, 7.0, 12.0], 'over10': 0.5, 'max': 12.0, 'moved': 0.5, 'moved_n': 8}, vm
    # 殺完多快走開：第一次殺完每秒走 1 格、3 秒走開；第二次在屍體旁 2 秒就鑽通風口；第三次 1 秒時按鈕不見了（開會）；第四次 10 秒都在屍體旁；
    # 第五次殺完那 0.4 秒認不出位置，不算
    n4 = 70 * HZ
    tt = np.arange(n4) / HZ
    s4 = {'t': tt, 'in_vent': np.zeros(n4, bool), 'alive': np.ones(n4, bool)}
    p4 = {h: np.zeros(n4, bool) for h in HEADS}
    for k in (0, 12, 24, 36, 48):
        p4['kill'][k * HZ] = True
    pos4 = np.full((n4, 2), np.nan)
    pos4[:12 * HZ] = np.c_[tt[:12 * HZ], np.zeros(12 * HZ)]
    pos4[12 * HZ:24 * HZ], pos4[24 * HZ:36 * HZ], pos4[36 * HZ:48 * HZ], pos4[48 * HZ + 3:] = (100, 0), (200, 0), (300, 0), (400, 0)
    s4['in_vent'][14 * HZ:16 * HZ] = True
    s4['alive'][25 * HZ:26 * HZ] = False
    wa = walk_away(s4, pos4, p4)
    assert wa == [{'how': 'walk', 'sec': 3.0}, {'how': 'vent', 'sec': 2.0}, {'how': 'cut', 'sec': 1.0}, {'how': 'stay', 'sec': None}], wa
    assert walk_away_summary(wa) is None, '太少不給'
    wm = walk_away_summary(wa * 2)
    assert wm == {'n': 8, 'walk5': 0.25, 'walk_secs': None, 'walk10': 0.25, 'vent10': 0.25, 'cut10': 0.25, 'stay10': 0.25}, wm
    n = 80
    keys = ('alive', 'impostor', 'cd', 'kill_on', 'report_on', 'in_vent', 'vent_on', 'body', 'sabotage_on', 'sabmap', 'shift_on', 'unshift', 'vanish_on', 'appear')
    s = {k: np.zeros(n, bool) for k in keys}
    s['t'] = np.arange(n) / HZ
    s['alive'][:] = s['impostor'][:] = True
    s['kill_on'][10:15] = True; s['cd'][15:50] = True; s['report_on'][15:20] = True       # 殺人：第 14 幀按
    s['vent_on'][30:34] = True; s['in_vent'][34:40] = True                                  # 鑽進通風口：第 33 幀按
    s['report_on'][40:44] = True; s['alive'][45:] = False; s['body'][45:52] = True          # 自己報屍體：第 43 幀按
    s['sabotage_on'][3:7] = True; s['sabmap'][7:9] = True                                   # 打開破壞地圖：第 6 幀按
    s['shift_on'][20:22] = True; s['unshift'][28:33] = True                                 # 變身（中間開選人畫面 6 幀）：第 21 幀按
    s['vanish_on'][35:37] = True; s['appear'][37:40] = True                                 # 隱形：第 36 幀按
    p = presses(s)
    assert list(np.flatnonzero(p['kill'])) == [14], p['kill']
    assert list(np.flatnonzero(p['vent'])) == [33], p['vent']
    assert list(np.flatnonzero(p['report'])) == [43], p['report']
    assert list(np.flatnonzero(p['sabotage'])) == [6], p['sabotage']
    assert list(np.flatnonzero(p['shift'])) == [21], p['shift']
    assert list(np.flatnonzero(p['vanish'])) == [36], p['vanish']
    # 船員能力：科學家第 10、40 幀打開生命徵象（各開 3、2 幀）；工程師第 60 幀出通風口（第 63 幀數字斷一下又出現不重算）
    c = {k: np.zeros(n, bool) for k in ('scientist', 'vpanel', 'engineer', 'eng_lit', 'cd01')}
    c['alive'] = np.ones(n, bool)
    c['t'] = s['t']
    c['scientist'][:50] = True; c['vpanel'][10:13] = True; c['vpanel'][40:42] = True
    c['engineer'][50:] = True; c['eng_lit'][55:59] = True; c['cd01'][60:62] = True; c['cd01'][63:80] = True
    u = ability_uses(c)
    assert u['scientist'] == {'uses': 2, 'frames': 50, 'look': 5}, u
    assert u['engineer'] == {'uses': 1, 'frames': 30}, u
    c['eng_lit'][:] = False                                                                # 冷卻數字前 3 秒 VENT 沒亮過（開局、開完會的冷卻）不算
    assert ability_uses(c)['engineer']['uses'] == 0
    # 任務和緊急按鈕（40 秒）：第 10 幀報屍體開場；第 25～28 幀面板開著、第 30 幀緊急會議開場（他按的）；第 80 幀又開面板沒按；
    # 第 120 幀緊急會議開場前 4 秒沒有面板（別人按的）；第 40～49 幀在做任務（第 44 幀斷一下）；第 150～151 幀的 X 太短不算
    m = 200
    k = {key: np.zeros(m, bool) for key in ('emerg', 'body', 'epanel', 'xbtn', 'vpanel', 'impostor')}
    k['alive'] = np.ones(m, bool)
    k['t'] = np.arange(m) / HZ
    k['body'][10:15] = True; k['epanel'][25:29] = True; k['emerg'][30:35] = True; k['epanel'][80:83] = True; k['emerg'][120:125] = True
    k['xbtn'][40:50] = True; k['xbtn'][44] = False; k['xbtn'][150:152] = True; k['xbtn'][25:29] = True
    u = task_use(k)
    assert u['emergency'] == {'presses': 1, 'opened': 2, 'button': 2, 'body': 1, 'frames': m}, u
    assert u['tasks'] == {'seconds': [2.0], 'frames': m}, u
    s3 = dict(s, my_call=np.full(n, -1, np.int8))
    s3['my_call'][45:] = 0                                                                  # 擴音器在別人名牌上：報告鍵亮著也是別人報的
    assert not presses(s3)['report'].any(), '別人報的不算他按'
    s3['my_call'][45:] = 1
    assert list(np.flatnonzero(presses(s3)['report'])) == [43]
    k3 = dict(k, my_call=np.full(m, -1, np.int8))
    k3['my_call'][30:40] = 0                                                                # 面板開著但擴音器在別人名牌上
    assert task_use(k3)['emergency']['presses'] == 0
    k3['my_call'][120:130] = 1                                                              # 開場前沒看到面板，但擴音器在他名牌上
    assert task_use(k3)['emergency']['presses'] == 1
    # 報告鍵亮起來兩次（第 15～19 幀、第 40～43 幀）：第一次走開沒報，第二次第 43 幀自己報（亮了 0.6 秒）；擴音器在別人名牌上就是別人先報了
    assert report_habits(s)['impostor'] == {'times': 2, 'self': 1, 'other': 0, 'left': 1, 'secs': [0.6]}, report_habits(s)
    s3['my_call'][45:] = 0
    assert report_habits(s3)['impostor'] == {'times': 2, 'self': 0, 'other': 1, 'left': 1, 'secs': []}, report_habits(s3)
    assert report_habits(s)['crew']['times'] == 0
    s2 = {k: v.copy() for k, v in s.items()}
    s2['alive'][:] = True; s2['body'][:] = False
    s2['kill_on'][:] = False; s2['cd'][:] = False; s2['report_on'][:] = False
    s2['kill_on'][60:63] = True; s2['cd'][63:65] = True; s2['report_on'][63] = True       # 倒數最後兩秒被誤認：冷卻只撐 2 幀
    assert not presses(s2)['kill'].any(), '冷卻撐不住的不算殺人'
    # 抱團、跟人：旁邊有人、自己一直走＝一起走；第 40 幀起旁邊沒人了＝走開；別人走過來（自己沒走）不算走向別人
    n2 = 100
    m = {'t': np.arange(n2) / HZ, 'alive': np.ones(n2, bool), 'seen': np.ones(n2), 'near': np.full(n2, 1.5), 'step': np.full(n2, 0.3)}
    r = moves(m)
    assert r['together'][0] and not r['leave'][0]
    m['near'][40:] = 6.0
    assert moves(m)['leave'][20]
    m2 = dict(m, near=np.full(n2, 6.0), step=np.zeros(n2))
    m2['near'][10:] = 1.5
    assert not moves(m2)['approach'][0], '自己沒走、是別人走過來'
    m2['step'] = np.full(n2, 0.3)
    assert moves(m2)['approach'][0]
    # 換房間：A 5 幀 → 走廊 → B 4 幀（中間認錯一幀 A 不算）→ 開會（按鈕不見 6 秒）→ A：只算 A→B 一次
    import tempfile
    sig = lambda k: np.packbits(np.arange(480) % (k + 2) == 0).tobytes().hex()  # noqa: E731
    groups = [{'sig': sig(1), 'name': 'A'}, {'sig': sig(5), 'name': 'B'}]
    seq = ['A'] * 5 + [''] * 3 + ['B'] * 4 + ['A'] + ['B'] * 2 + [None] * 30 + ['A'] * 4
    with tempfile.NamedTemporaryFile('w', suffix='.csv', delete=False, encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['t', 'rep_n', 'sab_n', 'room'])
        for i, x in enumerate(seq):
            w.writerow([i / HZ, 0.0 if x is None else 0.9, 0.0, {'A': sig(1), 'B': sig(5)}.get(x or '', '')])
    assert room_moves(f.name, groups) == {'crew': {'A': {'B': 1}}, 'impostor': {}}, room_moves(f.name, groups)
    assert room_moves(f.name, groups, [(1.4, 2.6)]) == {'crew': {}, 'impostor': {}}, '切掉的那段不算，前後也接不起來'
    os.unlink(f.name)
    # 不練的片段：整部、中間一段；切完不到 1 分鐘的那段不要
    sk = read_skip(['# 說明', 'A 0 end 整部', '', 'B 100 150 中間一段 #58'])
    assert sk == {'A': [(0.0, float('inf'))], 'B': [(100.0, 150.0)]}, sk
    tt = np.arange(1500) / HZ
    assert kept(tt, sk['A']) == [] and kept(tt, []) == [(0, 1500)]
    assert kept(tt, sk['B']) == [(0, 500), (750, 1500)], kept(tt, sk['B'])
    assert kept(tt, [(30, 100)]) == [(500, 1500)], kept(tt, [(30, 100)])
    # 他投給誰：投 3 號被投出去（不是內鬼）、投 3 號但 5 號被投出去、跳過、投了沒看到結算、數到的票跟他投的對不上、
    # 投 4 號但票數平手數不出是誰被投出去、投 6 號被投出去（房間沒公布身分）、跳過但結算跳過那條沒有票（倒讚多半沒認到，不算）、
    # SKIP VOTE 鍵到結算才不見（時間到了還沒投）；誰開的會：別人報屍體他投給報的人、別人按緊急按鈕他跳過、他自己報的；活著幾人分段
    d = tempfile.mkdtemp()
    with open(os.path.join(d, 'v.meetings.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['start', 'outcome', 'vote_start', 'voted_at', 'my_vote', 'ballots', 'kind', 'caller', 'my_slot', 'alive'])
        w.writerow([10, 'innocent', 24.5, 30.0, 3, '0 0 0 4 0 1 0 0 0 0 0 0 0 0 0 1', 'body', 3, 5, 12])
        w.writerow([120, 'impostor', 24.5, '', 3, '0 0 0 2 0 6 0 0 0 0 0 0 0 0 0 0', '', '', '', ''])
        w.writerow([230, 'skipped', 24.5, 40.0, 'skip', '0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 5', 'button', 2, 5, 9])
        w.writerow([340, 'impostor', 24.5, '', 7, '', '', '', '', ''])
        w.writerow([450, 'impostor', 24.5, '', 2, '0 0 0 0 0 5 0 0 0 0 0 0 0 0 0 0', '', '', '', ''])
        w.writerow([560, 'impostor', 24.5, '', 4, '0 0 0 0 3 3 0 0 0 0 0 0 0 0 0 0', '', '', '', ''])
        w.writerow([670, 'ejected', 24.5, '', 6, '0 0 0 0 0 0 4 0 0 0 0 0 0 0 0 2', 'body', 6, 6, ''])
        w.writerow([780, 'innocent', 24.5, 50.0, 'skip', '0 0 0 0 0 6 0 0 0 0 0 0 0 0 0 0', '', '', '', 7])
        w.writerow([890, 'skipped', 24.5, '', 'skip', '0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 7', '', '', '', 5])
    # 聊天：第 10 秒那場他投 3 號——別人點名 3 號兩次（一次指控、一次幫忙說話）、0 號一次（指控），他自己也指控 3 號；

    with open(os.path.join(d, 'v.chat.jsonl'), 'w', encoding='utf-8') as f:
        talk = lambda n: [['Sim', 'x'] for _ in range(n)] + [['Mausser', 'pink sus']]  # noqa: E731
        for start, mentions, accused_, defended_, mine_, alive_ in ((10, {'3': 2, '0': 1}, {'3': 1, '0': 1}, {'3': 1}, [3], [0, 3, 4, 5]),
                                                                   (230, {'1': 2}, {'1': 2}, {}, [], [0, 1, 5]), (120, {'3': 1}, {}, {}, [], [3, 5])):
            f.write(json.dumps({'start': start, 'said': talk(2 if start == 120 else 4), 'mentions': mentions, 'accused': accused_,
                                'defended': defended_, 'mine': mine_, 'mine_accused': mine_, 'alive': alive_}) + '\n')
    got = meeting_outcomes(os.path.join(d, 'v.csv'))
    assert got == {'vote_delays': [5.5, 15.5, 25.5], 'with_me': [3, 1, 3], 'innocent': 2, 'impostor': 4, 'ejected': 1, 'skipped': 2,
                   'my_skip': 1, 'my_none': 1, 'my_pick': 6, 'pick_seen': 3, 'pick_out': 2,
                   'called_body': 1, 'voted_caller_body': 1, 'called_button': 1, 'skip_button': 1, 'called_self': 1,
                   'skip_body': 0, 'skip_self': 0, 'alive_11': 1, 'alive_8': 1, 'skip_alive_8': 1, 'alive_5': 1,
                   'skip_alive_11': 0, 'skip_alive_5': 0,
                   'chat_pick': 1, 'pick_named': 1, 'pick_top': 1, 'pick_self': 1, 'named_share': 0.6667, 'top_share': 0.3333,
                   'pick_accused': 1, 'pick_top_accused': 1, 'accused_share': 0.6667, 'top_accused_share': 0.6667, 'pick_defended': 1,
                   'pick_self_accused': 1, 'chat_skip': 1, 'skip_accused': 1}, got
    assert meeting_outcomes(os.path.join(d, 'v.csv'), (100, 300))['my_pick'] == 1
    # 誰先講、每個活著的人一筆、這一輪看到誰（他是 5 號、報屍體開的會、投 3 號）：
    #   聊天：0 號先指控 3 號 → 他才指控 3 號 → 3 號指控他（還講了地點）→ 4 號幫他說話（說自己的職業）→ 0 號說 3 號是 viper
    #   看到：3 號在兩個房間看到、開會前 2 秒還在、到過他身邊、跟這一輪死掉的 7 號一起出現過；4 號遠遠看到一次；0 號只在開頭看到（不算）
    d = tempfile.mkdtemp()
    with open(os.path.join(d, 'v.meetings.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['start', 'outcome', 'vote_start', 'voted_at', 'my_vote', 'ballots', 'kind', 'caller', 'my_slot', 'alive'])
        w.writerow([40, 'innocent', 54.5, 60.0, 3, '', 'body', 5, 5, 4])
    named = lambda *ks: [[['name%d' % k], None] if k in ks else None for k in range(15)]  # noqa: E731
    with open(os.path.join(d, 'v.chat.jsonl'), 'w', encoding='utf-8') as f:
        f.write(json.dumps({'start': 40, 'plates': named(0, 3, 4, 5, 7), 'alive': [0, 3, 4, 5], 'said': [['A', 'x']] * 4 + [['Mausser', 'x']],
                            'mentions': {'3': 2, '5': 2}, 'accused': {'3': 2, '5': 1}, 'defended': {'5': 1}, 'mine': [3], 'mine_accused': [3],
                            'lines': [[0, [['accuse', [3], 0]], ''], ['me', [['accuse', [3], 0]], ''], [3, [['accuse', [5], 0]], 'p'],
                                      [4, [['defend', [5], 0]], 'r'], [0, [['accuse', [3], 1]], '']]}) + '\n')
    with open(os.path.join(d, 'v.sight.jsonl'), 'w', encoding='utf-8') as f:
        f.write(json.dumps({'start': 40, 'from': 0, 'secs': 40, 'seen': {
            '0': [[2.0, 0.0, 0.0, 'Cafeteria', 0.5, 0.0]],  # 開頭 10 秒大家都在會議桌旁，不算看到
            '3': [[22.0, 1.0, 1.0, 'Cafeteria', 1.0, 0.0], [38.0, 9.0, 1.0, 'Weapons', 1.0, 0.5]], '4': [[33.0, None, None, None, 4.0, 0.0]],
            '7': [[22.0, 1.5, 1.0, 'Cafeteria', 1.5, 0.0]]}}) + '\n')
    got = meeting_outcomes(os.path.join(d, 'v.csv'))
    want = {'said_acc': 1, 'said_first': 0, 'said_followed': 0, 'order_seen': 1, 'order_me_first': 0, 'order_others_first': 1,
            'order_only_me': 0, 'order_only_others': 0,
            'cand_all': 3, 'cand_all_v': 1, 'cand_acc0': 2, 'cand_acc0_v': 0, 'cand_acc2': 1, 'cand_acc2_v': 1, 'cand_role': 1, 'cand_role_v': 1,
            'cand_spoke': 3, 'cand_spoke_v': 1, 'cand_acc_other': 1, 'cand_acc_other_v': 0, 'cand_acc_me': 1, 'cand_acc_me_v': 1,
            'cand_place': 1, 'cand_place_v': 1, 'cand_def_me': 1, 'cand_def_me_v': 0, 'cand_claim': 1, 'cand_claim_v': 0,
            'see_meetings': 1, 'see_all': 3, 'see_all_v': 1, 'see_seen': 2, 'see_seen_v': 1, 'see_unseen': 1, 'see_unseen_v': 0,
            'see_end': 2, 'see_end_v': 1, 'see_near': 1, 'see_near_v': 1, 'see_rooms2': 1, 'see_rooms2_v': 1, 'see_victim': 1, 'see_victim_v': 1,
            'see_victim_last': 1, 'see_victim_last_v': 1, 'see_body': 1, 'see_body_v': 1}
    assert {k: v for k, v in got.items() if k.startswith(('said_', 'order_', 'cand_', 'see_'))} == want, got

    # 跳過那邊是 3 個人÷10、不是按緊急按鈕、他自己開的；他選了第 1 個（3 號）
    assert got['suspect'] == [{'x': [[0, 0, 1, 0, 0, 0, 0], [0, 1, 1, 1, 0, 0, 1], [0, 0, 1, 0, 0, 0, 1]], 'z': [0.3, 0.0, 1.0], 'y': 1}], got['suspect']
    # 條件式 logit：造 300 場，每場 4 個人，他八成挑第一個特徵是 1 的那個人、人多的場次比較常跳過——練出來第一個特徵的權重是正的、
    # 第二個（沒關係的）接近 0、人數讓跳過變多；機率加起來是 1；拿沒看過的考，他挑的人排第一的比例比亂猜高
    rng = np.random.default_rng(1)
    made = []
    for i in range(300):
        hot, crowd = int(rng.integers(4)), float(rng.integers(2))
        x = [[float(k == hot), float(rng.integers(2))] for k in range(4)]
        y = 4 if rng.random() < (0.5 if crowd else 0.1) else hot if rng.random() < 0.8 else int(rng.integers(4))
        made.append({'video': 'v%d' % (i % 6), 'x': x, 'z': [crowd], 'y': y})
    w, u = fit_choice(made)
    assert w[0] > 1.5 and abs(w[1]) < 0.5 and u[1] > 1, (w, u)
    assert abs(choice_probs(w, u, made[0]).sum() - 1) < 1e-9
    ex = suspect_exam(made)
    assert ex['meetings'] == 300 and ex['top1'] > 0.7 > 0.3 > ex['random'] and ex['auc'] > 0.8 and ex['skip_auc'] > 0.6, ex
    # 監控開了兩次：第一次中間斷 3 幀接起來（4.2 秒），第二次 1 秒
    on = np.zeros(200, bool)
    on[10:20] = on[23:31] = on[100:105] = True
    assert tool_uses({'cams': on, 'notes': np.zeros(200, bool), 'alive': np.ones(200, bool)}) == {
        'cams': {'uses': 2, 'secs': [4.2, 1.0], 'frames': 200}, 'notes': {'uses': 0, 'secs': [], 'frames': 200}}
    rng = np.random.default_rng(0)
    X = rng.normal(size=(400, 3))
    y = (X[:, 0] - X[:, 1] + rng.normal(scale=0.5, size=400) > 0).astype(float)
    m = train_head(X, y)
    assert auc(predict(m, X), y) > 0.9
    print('自我檢查通過')



# 每次殺人找被殺的人——殺人前 2 秒內看到、離他 KILL_NEAR 格內、之後這一輪都沒再看到的名字（video_sight.py 一秒看一次；兩個以上對得上挑最近的）；
# 從殺人那一秒往前數，他連著在畫面上幾秒（中間斷 KILL_GAP 秒內算連著）、這一輪第一次看到他到殺他隔幾秒。
# path：影片的 .csv（.sight.jsonl 在旁邊）；times：這一段殺人的秒數；回傳 [{t, on, first}]，認不出被殺的人的不算
def kill_watch(path, times):
    sp = os.path.splitext(path)[0] + '.sight.jsonl'
    if not os.path.exists(sp):
        return []
    with open(sp, encoding='utf-8') as f:
        rounds = [r for r in map(json.loads, f) if r.get('from') is not None]
    out = []
    for t in map(float, times):
        r = next((x for x in rounds if x['from'] - 1 <= t <= x['start']), None)
        if not r:
            continue
        cands = []
        for name, pts in r['seen'].items():
            near = [q for q in pts if t - 2 <= q[0] <= t + 0.5]
            if near and not any(q[0] > t + 1.5 for q in pts) and math.hypot(near[-1][4], near[-1][5]) <= KILL_NEAR:
                cands.append((math.hypot(near[-1][4], near[-1][5]), name))
        if not cands:
            continue
        secs = [q[0] for q in r['seen'][min(cands)[1]] if q[0] <= t + 0.5]
        run = secs[-1]
        for i in range(len(secs) - 1, 0, -1):  # 往前數，斷超過 KILL_GAP 秒就停
            if secs[i] - secs[i - 1] > KILL_GAP + 0.5:
                break
            run = secs[i - 1]
        walk = [x for x in secs if x >= r['from'] + SPAWN] or secs[-1:]  # 第一次看到不算每一輪開頭 SPAWN 秒（大家都在會議桌旁）
        out.append({'t': round(t, 1), 'on': round(t - run, 1), 'first': round(t - walk[0], 1)})
    return out




def kill_watch_summary(rows, kills):
    if len(rows) < MIN_PRESSES:
        return None
    on, first = np.array([r['on'] for r in rows]), np.array([r['first'] for r in rows])
    return {'kills': int(kills), 'n': len(rows), 'on': [round(float(np.percentile(on, q)), 1) for q in (25, 50, 75)],
            'quick': round(float(np.mean(on <= KILL_QUICK)), 3), 'quick_sec': KILL_QUICK, 'first': round(float(np.median(first)), 1)}



# （之後還有 AFTER_KILL_SEC 秒畫面的才算）之後 10 秒內有沒有鑽通風口、60 秒內有沒有破壞、他是變形者時 30 秒內有沒有變身；鑽了通風口的在裡面連著待幾秒
# （in_vent 中間斷兩幀以內算同一次）；這一段他活著當內鬼的幀數、破壞幾次，是變形者的那段幀數、變身幾次。pr：presses(s) 算過的就給；回傳 dict
AFTER_KILL_SEC = 60


def after_kill(s, pr=None):
    pr = presses(s) if pr is None else pr
    t, n = s['t'], len(s['t'])
    alive_imp = s['alive'] & s['impostor']
    # 是不是變形者看那一刻：變形鍵在畫面上（一小時的影片一段裡有好幾輪，原本看整段，幾乎每段都算成變形者）
    shifter = s.get('shifter', s['shift_on'] | s['unshift'])
    out = {'kills': 0, 'vent10': 0, 'sab60': 0, 'shifter_kills': 0, 'shift30': 0, 'vent_secs': [],
           'imp_frames': int(alive_imp.sum()), 'sabotages': int(pr['sabotage'].sum()),
           'shifter_frames': int((alive_imp & shifter).sum()), 'shifts': int(pr['shift'].sum())}
    within = lambda head, t0, sec: bool(((t > t0) & (t <= t0 + sec) & pr[head]).any())
    for i in np.flatnonzero(pr['kill']):
        t0 = t[i]
        if t0 + AFTER_KILL_SEC > t[-1]:
            continue  # 殺完不到一分鐘影片就斷了：看不出之後做什麼
        out['kills'] += 1
        out['vent10'] += within('vent', t0, 10)
        out['sab60'] += within('sabotage', t0, 60)
        if shifter[max(0, i - 5 * HZ):i + 1].any():  # 殺之前 5 秒內變形鍵在畫面上
            out['shifter_kills'] += 1
            out['shift30'] += within('shift', t0, 30)
        js = np.flatnonzero(pr['vent'] & (t > t0) & (t <= t0 + 10))
        ks = np.flatnonzero(s['in_vent'][int(js[0]):int(js[0]) + 3 * HZ]) if len(js) else []
        if len(ks):
            start = end = k = int(js[0]) + int(ks[0])
            while k < n and k - end <= 3:  # 中間斷兩幀以內算同一次
                if s['in_vent'][k]:
                    end = k
                k += 1
            out['vent_secs'].append(round((end - start + 1) / HZ, 1))
    return out



# sab_every_min、shift_every_min＝活著當內鬼（變形者）時大約幾分鐘一次。殺人不到 MIN_PRESSES 次回 None
def after_kill_summary(parts):
    kills = sum(p['kills'] for p in parts)
    if kills < MIN_PRESSES:
        return None
    vs, sk = [x for p in parts for x in p['vent_secs']], sum(p['shifter_kills'] for p in parts)
    total = lambda k: sum(p[k] for p in parts)
    every = (lambda frames, n: round(frames / HZ / 60 / n, 1) if n else None)
    return {'kills': kills, 'vent10': round(total('vent10') / kills, 3), 'sab60': round(total('sab60') / kills, 3),
            'shift30': round(total('shift30') / sk, 3) if sk else None, 'shifter_kills': sk,
            'vent_secs': [round(float(np.percentile(vs, q)), 1) for q in (25, 50, 75)] if len(vs) >= MIN_PRESSES else None, 'vent_n': len(vs),
            'sab_every_min': every(total('imp_frames'), total('sabotages')), 'shift_every_min': every(total('shifter_frames'), total('shifts'))}


# 一部影片每幀畫面上認出的房間名（video_rooms.json 認過名字的群；認不出來、沒有群是空字串）
def room_names(path, groups):
    names = {}
    with open(path, encoding='utf-8') as f:
        sigs = [r.get('room', '') for r in csv.DictReader(f)]
    for sig in set(sigs):
        names[sig] = room_of(sig, groups) if groups else ''
    return [names[sig] for sig in sigs]



# 進去前、出來後 3 秒內畫面上認到的房間名（移到連著的通風口再出來，兩個會不一樣；在通風口裡畫面上的房間名跟著通風口換）；
# 出來那一刻畫面上的按鈕不見了（開會、死了、影片斷了）＝cut，是被打斷的。room：每幀的房間名（room_names）。回傳 [{'sec', 'cut', 'pre', 'post'}]
def vent_stays(s, room):
    iv, alive, n = s['in_vent'], s['alive'], len(s['t'])
    out, k = [], 0
    while k < n:
        if not iv[k]:
            k += 1
            continue
        i0 = i1 = k
        while k < n and k - i1 <= 3:
            if iv[k]:
                i1 = k
            k += 1
        pre = next((room[j] for j in range(i0 - 1, max(-1, i0 - 3 * HZ), -1) if room[j]), '')
        post = next((room[j] for j in range(i1 + 1, min(n, i1 + 1 + 3 * HZ)) if room[j]), '')
        out.append({'sec': round((i1 - i0 + 1) / HZ, 1), 'cut': bool(i1 + 2 >= n or not alive[i1 + 2]), 'pre': pre, 'post': post})
    return out



# moved＝看得出進出房間的那幾次（moved_n，不到 MIN_PRESSES 次不給）裡從別的房間出來的比例。沒被打斷的不到 MIN_PRESSES 次回 None
def vent_stay_summary(stays):
    whole = [x for x in stays if not x['cut']]
    if len(whole) < MIN_PRESSES:
        return None
    secs = np.array([x['sec'] for x in whole])
    known = [x for x in whole if x['pre'] and x['post']]
    return {'n': len(whole), 'secs': [round(float(np.percentile(secs, q)), 1) for q in (25, 50, 75)], 'over10': round(float(np.mean(secs > 10)), 3),
            'max': round(float(secs.max()), 1), 'moved': round(sum(x['pre'] != x['post'] for x in known) / len(known), 3) if len(known) >= MIN_PRESSES else None,
            'moved_n': len(known)}



def where_pos(path, n):
    pos = np.full((n, 2), np.nan)
    wpath = os.path.splitext(path)[0] + '.where.csv'
    if os.path.exists(wpath):
        with open(wpath, encoding='utf-8') as f:
            for i, w in enumerate(csv.DictReader(f)):
                if i >= n:
                    break
                if w.get('map') and w.get('score') and float(w['score']) >= SURE:
                    pos[i] = (float(w['x']), float(w['y']))
    return pos



# 之後 10 秒內先發生的是哪一種：走開（離屍體 WALK_AWAY 格以上、不在通風口裡）、還在屍體旁就鑽通風口、還在屍體旁畫面上的按鈕就不見了（開會、這局結束）、
# 10 秒都在屍體旁（這 10 秒裡認得出 5 秒以上的位置才算，不然不知道）。pos：where_pos 的；回傳 [{'how': 'walk'|'vent'|'cut'|'stay', 'sec'}]
WALK_AWAY = 3.0


def walk_away(s, pos, pr=None):
    pr = presses(s) if pr is None else pr
    t, n, iv, alive = s['t'], len(s['t']), s['in_vent'], s['alive']
    out = []
    for i in np.flatnonzero(pr['kill']):
        if t[i] + 10 > t[-1]:
            continue
        at = next((j for j in range(i, min(n, i + 3)) if not np.isnan(pos[j][0])), None)
        if at is None:
            continue
        how, sec, seen = 'stay', None, 0
        for j in range(at + 1, n):
            dt = round(float(t[j] - t[i]), 1)
            if dt > 10:
                break
            if not alive[j]:
                how, sec = 'cut', dt
                break
            if iv[j]:
                how, sec = 'vent', dt
                break
            if np.isnan(pos[j][0]):
                continue
            seen += 1
            if np.hypot(*(pos[j] - pos[at])) >= WALK_AWAY:
                how, sec = 'walk', dt
                break
        if how != 'stay' or seen >= 5 * HZ:
            out.append({'how': how, 'sec': sec})
    return out



# walk10、vent10、cut10、stay10＝10 秒內先走開／還在屍體旁就鑽通風口／還在屍體旁就開會或這局結束／10 秒都在屍體旁的比例。不到 MIN_PRESSES 次回 None
def walk_away_summary(rows):
    if len(rows) < MIN_PRESSES:
        return None
    n = len(rows)
    walk = [r['sec'] for r in rows if r['how'] == 'walk']
    part = lambda how: round(sum(r['how'] == how for r in rows) / n, 3)  # noqa: E731
    return {'n': n, 'walk5': round(sum(r['how'] == 'walk' and r['sec'] <= 5 for r in rows) / n, 3),
            'walk_secs': [round(float(np.percentile(walk, q)), 1) for q in (25, 50, 75)] if len(walk) >= MIN_PRESSES else None,
            'walk10': part('walk'), 'vent10': part('vent'), 'cut10': part('cut'), 'stay10': part('stay')}


# 把練好的那一份存進新開的一輪資料夾（不碰 LIVE），跑完寫 run.json；回傳存的路徑
def save(model, videos):
    run = new_run('values-v1')
    out = os.path.join(run, os.path.basename(LIVE))
    with new_file(out) as f:
        json.dump(model, f, ensure_ascii=False, indent=1)
    finish(run, kind='values-v1', saved=True, videos=videos, heads=list(model['heads']))
    return out


def main():
    if sys.argv[1:] == ['--selftest']:
        return selftest()
    paths, skip = sys.argv[1:], {}
    if paths[:1] == ['--skip']:
        with open(paths[1], encoding='utf-8') as f:
            skip = read_skip(f)
        paths = paths[2:]
    data, counts, habit, ability, meeting, emergency, reports, tools = {}, {}, {}, {}, {}, {}, {}, {}
    watched, kills = [], 0  # 每次殺人，被殺的人在畫面上待了多久（kill_watch）
    after_parts = []  # 殺完人之後做什麼（after_kill），一段一份
    stays = []  # 每次鑽進通風口（vent_stays）
    away = []  # 殺完人之後多快離開屍體（walk_away）
    groups = [g for g in json.load(open(ROOMS_FILE, encoding='utf-8')) if g['name']] if os.path.exists(ROOMS_FILE) else []  # 房間名分群認過名字的（video_rooms.py）
    task_seconds, task_frames = [], 0
    for p in paths:
        vid = os.path.splitext(os.path.basename(p))[0]
        full = load(p)
        room = room_names(p, groups)
        pos = where_pos(p, len(full['t']))
        for a, b in kept(full['t'], skip.get(vid, [])):  # 切掉重複的片段，每段各自當一部
            s = {k: v[a:b] for k, v in full.items()}
            name = vid if (a, b) == (0, len(full['t'])) else f'{vid}@{full["t"][a]:.0f}'
            data[name], counts[name] = examples(s)
            pr = presses(s)
            kp = pr['kill']
            after_parts.append(after_kill(s, pr))
            stays += vent_stays(s, room[a:b])
            away += walk_away(s, pos[a:b], pr)
            kills += int(kp.sum())
            watched += kill_watch(p, s['t'][kp])
            for k, (x, y) in habits(s).items():
                habit[k] = [habit.get(k, [0, 0])[0] + x, habit.get(k, [0, 0])[1] + y]
            for role, d in ability_uses(s).items():
                ability[role] = {k: ability.get(role, {}).get(k, 0) + v for k, v in d.items()}
            for role, d in report_habits(s).items():
                reports[role] = {k: reports.get(role, {}).get(k, type(v)()) + v for k, v in d.items()}  # 次數相加、秒數接起來
            role = 'impostor' if s['impostor'][s['alive']].mean() > 0.5 else 'crew'  # 這段他大多當內鬼還是船員
            side = meeting.setdefault(role, {})
            for k, v in meeting_outcomes(p, (s['t'][0], s['t'][-1])).items():
                if k == 'suspect':
                    v = [{**m, 'video': name} for m in v]  # 懷疑數值考試要知道是哪一部影片的
                side[k] = side.get(k, type(v)()) + v  # 場數相加、清單接起來
            for k, d in tool_uses(s).items():
                slot = tools.setdefault(role, {}).setdefault(k, {'uses': 0, 'secs': [], 'frames': 0})
                for key, v in d.items():
                    slot[key] += v
            use = task_use(s)
            em = emergency.setdefault(role, {})
            for k, v in use['emergency'].items():
                em[k] = em.get(k, 0) + v
            if role == 'crew':  # 內鬼影片裡面板偶爾蓋住破壞鍵、那幾幀被當成船員，不算任務
                task_seconds += use['tasks']['seconds']
                task_frames += use['tasks']['frames']
            print(name, '按下去的次數', counts[name], '｜能按的幀數', {h: len(data[name][h][1]) for h in HEADS})
    suspect = train_suspect({role: side.pop('suspect', []) for role, side in meeting.items()})  # 每場的資料不存進權重檔
    exam = {}
    imp_i = FEATURES.index('impostor')
    for h in HEADS:  # 每部影片輪流當考題（用其他影片練），各部的分數、全部考題合起來的分數、船員和內鬼的考題各自合起來的分數
        each, preds, ys, roles = [], [], [], []
        for test in data:
            tr = [data[n][h] for n in data if n != test and len(data[n][h][1])]
            Xt, yt = data[test][h]
            if not tr or not len(yt):
                continue
            X, y = np.concatenate([a for a, _ in tr]), np.concatenate([b for _, b in tr])
            if y.sum() < 3:
                continue
            p = predict(train_head(X, y), Xt)
            preds.append(p)
            ys.append(yt)
            roles.append(Xt[:, imp_i] > 0.5)
            a = auc(p, yt)
            if a is not None:
                each.append(a)
        pooled = auc(np.concatenate(preds), np.concatenate(ys)) if preds else None
        by_role = {}
        if preds:
            P, Y, R = np.concatenate(preds), np.concatenate(ys), np.concatenate(roles)
            by_role = {k: round(a, 3) for k, imp in (('crew', False), ('impostor', True)) if (a := auc(P[R == imp], Y[R == imp])) is not None}
        exam[h] = {'pooled': None if pooled is None else round(pooled, 3), 'each': [round(a, 2) for a in each], 'by_role': by_role}
        print(f'  {h}：拿沒看過的影片考，合起來 AUC {"—" if pooled is None else f"{pooled:.2f}"}'
              f'（{"、".join(f"{k} {a:.2f}" for k, a in by_role.items()) or "—"}）；各部 {"、".join(f"{a:.2f}" for a in each) or "—"}')
    model = {'version': 1, 'trained': time.strftime('%Y-%m-%d %H:%M'), 'videos': list(data), 'features': FEATURES,
             'ahead_sec': AHEAD, 'presses': counts, 'exam': exam, 'heads': {}, 'habits': habit, 'abilities': ability, 'meetings': meeting,
             'emergency': emergency, 'reports': reports, 'tools': tools, 'suspect': suspect, 'kill_watch': kill_watch_summary(watched, kills), 'after_kill': after_kill_summary(after_parts), 'vent_stay': vent_stay_summary(stays), 'walk_away': walk_away_summary(away),
             'sight_rules': {'end': SEEN_END, 'long': SEEN_LONG, 'near': NEAR, 'with': WITH, 'jump': JUMP},
             'tasks': {'opened': len(task_seconds), 'frames': task_frames,
                       'median': round(float(np.median(task_seconds)), 1) if task_seconds else None,
                       'share': round(sum(task_seconds) * HZ / task_frames, 3) if task_frames else None}}
    print(f'  任務：打開 {len(task_seconds)} 次（活著當船員 {task_frames / HZ / 60:.0f} 分鐘），一次中位數 {model["tasks"]["median"]} 秒，'
          f'做任務的時間佔 {model["tasks"]["share"]}；緊急按鈕：' + '｜'.join(f'{k}：{d}' for k, d in emergency.items()))
    print('  走路時身邊有人：' + '、'.join(f'{k} {a / b:.0%}（{b} 幀）' for k, (a, b) in habit.items() if b))
    print('  船員能力：' + '、'.join(f'{k} 用了 {d["uses"]} 次（當這個職業 {d["frames"] / HZ / 60:.1f} 分鐘）' for k, d in ability.items()))
    print('  查人的東西：' + '｜'.join(f'{role}：' + '、'.join(f'{k} {d["uses"]} 次（活著 {d["frames"] / HZ / 60:.0f} 分鐘，一次中位數 '
                                                     f'{np.median(d["secs"]) if d["secs"] else "—"} 秒）' for k, d in t.items()) for role, t in tools.items()))
    print('  報告鍵亮起來：' + '｜'.join(f'{k}：{d["times"]} 次，自己報 {d["self"]}（亮了中位數 {np.median(d["secs"]) if d["secs"] else "—"} 秒）、'
                                    f'別人先報 {d["other"]}、走開 {d["left"]}' for k, d in reports.items()))
    print('  會議結果：' + '｜'.join(f'{side}：' + '、'.join(f'{k} {n}' for k, n in d.items() if not isinstance(n, list))
                                   + f'；他投票開始後幾秒投（{len(d.get("vote_delays", []))} 場）中位數 {np.median(d["vote_delays"]) if d.get("vote_delays") else "—"}'
                                   + f'；跟他投同一個人的另外幾票中位數 {np.median(d["with_me"]) if d.get("with_me") else "—"}'
                                   for side, d in meeting.items()))
    for h in HEADS:
        X = np.concatenate([data[n][h][0] for n in data])
        y = np.concatenate([data[n][h][1] for n in data])
        score = min(exam[h]['by_role'].values(), default=exam[h]['pooled'])  # 船員、內鬼分開考，取差的那邊
        if score is not None and score < MIN_AUC:
            print(f'  {h}：考試 {score:.2f} 太接近亂猜，不存')
            continue
        if sum(c[h] for c in counts.values()) >= MIN_PRESSES:
            model['heads'][h] = train_head(X, y)
            model['heads'][h]['rate'] = round(float(y.mean()), 4)
    print(f'  鑽通風口：{len(stays)} 次，沒被打斷的在裡面待 {model["vent_stay"]}')
    print(f'  殺完多快走開：{model["walk_away"]}')
    # 真人從哪個房間接著去哪個（房間名分群認過名字才算；video_rooms.py）
    if groups:
        rooms = {'crew': {}, 'impostor': {}}
        for p in paths:
            for role, table in room_moves(p, groups, skip.get(os.path.splitext(os.path.basename(p))[0], [])).items():
                for a, tos in table.items():
                    for b, n in tos.items():
                        rooms[role].setdefault(a, {})[b] = rooms[role].setdefault(a, {}).get(b, 0) + n
        model['rooms'] = rooms
        for role in rooms:
            total = sum(n for tos in rooms[role].values() for n in tos.values())
            top = sorted(((n, a, b) for a, tos in rooms[role].items() for b, n in tos.items()), reverse=True)[:6]
            print(f'  {role} 換房間 {total} 次；最多的：' + '、'.join(f'{a}→{b} {n}' for n, a, b in top))
    print('存好', save(model, list(data)), '數值：', list(model['heads']))
    print(f'線上在用的 {LIVE} 沒有動；要不要換上線由主人決定。')


if __name__ == '__main__':
    main()
