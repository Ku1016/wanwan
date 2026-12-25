
# 軌跡是 video_where.py 找到的畫面中心。鏡頭跟得慢（落後約 0.17 秒：自己名字偏離中間的量≈0.17×鏡頭速度，四部影片量出來 0.16～0.18），
# 所以人的位置＝畫面中心＋0.17×鏡頭速度。每一幀的答案＝接下來 0.2 秒往哪走，量化成 8 向（跟 data/game_state.py 的 get_y 一樣）；
# 目標＝他接下來停下來的地方（慢下來 1 秒以上，或畫面跟丟——多半是打開了任務）；繞太遠的那幾幀（走的路比尋路的路長 1.3 倍以上）不當答案。
# 神經網路的輸入請遊戲裡的模組算（walk_inputs：跟她玩的時候同一套尋路、同一套量牆的距離、同一段前方路線）。其他人、屍體、通風口、殺人冷卻影片裡量不到；

# play_wanwan.py 照著填。前方路線（路線上每 0.5 格一個點、共 10 個，離腳底的位移）放在 AHEAD 起的 20 格（她有目標時本來是空的任務格），模型檔也記著。
# 用法（在 AI 資料夾裡）：python video_walk.py inputs        → 只列出還沒算的影片，不連遊戲、不寫檔
#                        python video_walk.py inputs --add  → 請模組算輸入、加進 walk-human。要先開 Skeld 自由練習（open-map.ps1 Skeld，play_wanwan.py 開著），
#                                                              而且她的身體（src/au.js）要先關：模組的入口同時只收一條連線，連上去會把她擠掉
#                        python video_walk.py train [輪數]  → 最好的那一版存進新的一輪資料夾（models\runs\walk-human-v2-<時間>\），不碰既有的模型檔（safe_write.py）。
#                                                              從 INIT（線上在用的 walk-v1.pt）接著練：剛用 train_wanwan.py 練好的在它自己的資料夾裡，要先換上線才接得到
#                        python video_walk.py selftest
import csv
import glob
import hashlib
import io
import json
import os
import socket
import sys

import numpy as np

from safe_write import finish, keep_best, new_file, new_run

VIDEOS = r'D:\wanwan\amongus\videos'
CACHE = r'D:\wanwan\amongus\walk-human'
INIT = r'D:\wanwan\amongus\models\walk-v1.pt'            # 從這個檔接著練（只讀）
LIVE = r'D:\wanwan\amongus\models\walk-human-v2.pt'      # 既有的那一版；訓練不寫這個檔
SKIP = {'67I9T8_ZNjI'}          # #38 是 #39 重複上傳
MAP = 'Skeld'
SURE = 0.45                     # video_where.py：分數到這個才算知道在哪
TAU = 0.17                      # 鏡頭落後幾秒
GAP = 0.3                       # 兩幀隔超過這麼久就算斷了（每秒 5 幀＝0.2 秒）
MOVE = 1.5                      # 每秒走超過這麼多格才算在走（真人走路約 3.5 格／秒）
SLOW = 1.0                      # 每秒低於這個算慢下來
STOP = 5                        # 慢下來連續幾幀（1 秒）算停下來
DETOUR = 1.3                    # 走的路比尋路的路長這麼多倍以上＝在繞，不當答案
SLACK = 1.0                     # 繞路判斷多給的格數（短路程的量測誤差）
BATCH = 400                     # 一次請模組算幾個點
VAL = ('a4ht29uCG3Q', 'PqCqQBgJuhI')  # 留下來考試的兩部（一部船員、一部內鬼），訓練沒看過
ZERO = [1, 2, 3] + list(range(50, 107))  # 填 0 的格：殺人冷卻、上一步的方向、其他人、屍體、通風口
AHEAD = 24                      # 前方路線放在第 24～43 格（她有目標時這 20 格本來是空的任務格）
PAD = [6, 7, 10, 11, 14, 15, 18, 19, 22, 23]
WINDOW = 50                     # 跟 train_wanwan.py 一樣


# 一部影片的軌跡：回傳 (t, 畫面中心 (n,2)，不在這張地圖或分數不夠的是 nan)，和是不是內鬼局
def track(vid):
    with open(os.path.join(VIDEOS, vid + '.where.csv'), encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    t = np.array([float(r['t']) for r in rows])
    c = np.full((len(rows), 2), np.nan)
    for i, r in enumerate(rows):
        if r['map'] == MAP and float(r['score']) >= SURE:
            c[i] = float(r['x']), float(r['y'])
    with open(os.path.join(VIDEOS, vid + '.info.json'), encoding='utf-8') as f:
        impostor = 'Impostor' in json.load(f)['title']
    return t, c, impostor


# 每一幀跟下一幀是不是接得上（兩幀都知道在哪、隔不到 GAP）；回傳布林陣列（最後一幀 False）
def linked(t, c):
    ok = ~np.isnan(c[:, 0])
    nxt = np.zeros(len(t), bool)
    nxt[:-1] = ok[:-1] & ok[1:] & (np.diff(t) < GAP)
    return nxt


# 人的位置＝畫面中心＋TAU×鏡頭速度（前後兩幀算；只接得上一邊就用一邊，都接不上就用畫面中心）；回傳 (n,2)
def body(t, c, nxt):
    prev = np.r_[False, nxt[:-1]]
    i = np.arange(len(t))
    a = np.where(prev, i - 1, i)
    b = np.where(nxt, i + 1, i)
    dt = np.maximum(t[b] - t[a], 1e-6)[:, None]
    v = np.where((a != b)[:, None], (c[b] - c[a]) / dt, 0)
    return c + TAU * v


# 每一幀接下來往哪走：回傳 (速度 (n,2)，接不上的是 nan；8 向的答案 (n,4)：右、左、上、下)
def steps(t, p, nxt):
    v = np.full_like(p, np.nan)
    i = np.where(nxt)[0]
    v[i] = (p[i + 1] - p[i]) / (t[i + 1] - t[i])[:, None]
    speed = np.hypot(v[:, 0], v[:, 1])
    d = v / np.where(speed > 0, speed, 1)[:, None]
    keys = np.stack([d[:, 0] > 0.5, d[:, 0] < -0.5, d[:, 1] > 0.5, d[:, 1] < -0.5], axis=1).astype(np.float32)
    return v, keys



def targets(v, nxt):
    n = len(v)
    speed = np.hypot(v[:, 0], v[:, 1])
    slow = ~nxt | (np.nan_to_num(speed, nan=0) < SLOW)
    out = np.full(n, -1)
    goal, run, reach = -1, 0, False       # 從後往前看：run＝從這幀起連續慢了幾幀，reach＝這串慢的一路到這段結束
    for i in range(n - 1, -1, -1):
        if not nxt[i]:
            if i == 0 or not nxt[i - 1]:  # 前後都接不上：不在任何一段裡
                goal, run, reach = -1, 0, False
                continue
            goal, run, reach = i, 1, True  # 這段的最後一幀
        elif slow[i]:
            run += 1
            if run >= STOP or reach:
                goal = i                  # 停下來的開頭（往前一直更新到這串慢的第一幀）
        else:
            run, reach = 0, False
        out[i] = goal
    return out


# 從 i 走到 j 他實際走的路長；回傳 (n,) 陣列（沒目標的是 nan）
def walked(p, goal):
    step = np.r_[np.hypot(*np.diff(p, axis=0).T), 0]
    cum = np.r_[0, np.cumsum(np.nan_to_num(step))]
    i = np.arange(len(p))
    return np.where(goal >= 0, cum[np.maximum(goal, 0)] - cum[i], np.nan)


# 一部影片要請模組算的點和答案；回傳 dict（moving：在走的幀的編號）
def prepare(vid):
    t, c, impostor = track(vid)
    nxt = linked(t, c)
    p = body(t, c, nxt)
    v, keys = steps(t, p, nxt)
    goal = targets(v, nxt)
    speed = np.hypot(v[:, 0], v[:, 1])
    moving = np.where(np.nan_to_num(speed, nan=0) >= MOVE)[0]
    moving = moving[goal[moving] > moving]
    return {'t': t, 'p': p, 'keys': keys, 'goal': goal, 'walked': walked(p, goal), 'moving': moving, 'impostor': impostor}


# 跟遊戲裡的模組要一批點的輸入；回傳模組的回覆 dict
def ask_mod(points, sock_file):
    sock, f = sock_file
    sock.sendall((json.dumps({'id': 1, 'do': 'walk_inputs', 'points': points}) + '\n').encode('utf-8'))
    while True:
        msg = json.loads(f.readline())
        if msg.get('id') == 1:
            if not msg.get('ok'):
                raise RuntimeError(msg.get('note'))
            return msg


# 把一部影片的在走的幀組成神經網路的輸入（115 維，跟 train_wanwan.py 的 as_single_target 同一個排法，加上前方路線）；
# rows：模組回的 [路長, 方向x, 方向y, 下一點x, y, 牆×8, 前方路線×20]；回傳 (X, Y, 可以當答案的)
def assemble(d, rows, offset):
    m = d['moving']
    rows = np.asarray(rows, np.float32)
    n = len(m)
    X = np.zeros((n, 115), np.float32)
    X[:, 0] = float(d['impostor'])
    keys = d['keys'][m]
    last = np.r_[np.zeros((1, 4), np.float32), keys[:-1]]                 # 上一幀按的方向（她玩的時候也是上一次下的指令）
    lv = np.stack([last[:, 0] - last[:, 1], last[:, 2] - last[:, 3]], axis=1)
    X[:, 2:4] = lv / np.maximum(np.hypot(lv[:, 0], lv[:, 1]), 1)[:, None]
    X[:, 4:24] = np.tile(rows[:, 1:3], 10)
    X[np.ix_(rows[:, 0] < 0, PAD)] = 0
    X[:, AHEAD:AHEAD + 20] = rows[:, 13:33]
    X[:, 44:47] = rows[:, 0:3]
    X[:, 47:50] = [-1, 0, 0]
    X[:, 107:115] = rows[:, 5:13]
    Y = np.zeros((n, 7), np.float32)
    Y[:, :4] = keys
    feet = d['p'][m] + offset
    direct = np.hypot(*(rows[:, 3:5] - feet).T) + np.maximum(rows[:, 0], 0)
    ok = (rows[:, 0] >= 0) & (d['walked'][m] <= DETOUR * direct + SLACK)
    return X, Y, ok


# 還沒算輸入的影片（有 .where.csv、不在 SKIP、CACHE 裡還沒有）；回傳影片代號的清單
def pending():
    vids = [os.path.basename(p)[:-len('.where.csv')] for p in sorted(glob.glob(os.path.join(VIDEOS, '*.where.csv')))]
    return [v for v in vids if v not in SKIP and not os.path.exists(os.path.join(CACHE, v + '.npz'))]


BODY_QUERY = "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\")"  # 這台機器上所有的 node 行程
# 有讀不到命令列、而且還在跑的 node 行程＝判斷不了；有一個是 src/au.js（不分大小寫、斜線反斜線都算，路徑中間的 ./ 和重複的斜線先收掉）＝開著；
# 命令列裡有 au.js 這個檔名、卻看不出是不是 src 底下那一個（在 src 資料夾裡跑 node au.js、路徑裡有 ..）＝判斷不了，不能當成沒開；都不是＝沒開。



# 剛好正在結束的 node 也讀不到命令列，再問一次就已經不在了，不算（電腦忙的時候不管它的話，八成都查不出來）
BODY_JUDGE = (r"$c = @($p | Where-Object { $_.CommandLine } | ForEach-Object { $s = ($_.CommandLine -replace '\x22', '') -replace '\\', '/'; "
              r"while ($s -match '/\./|//') { $s = $s -replace '/\./', '/' -replace '//', '/' }; $s }); "
              r"if ($p | Where-Object { -not $_.CommandLine -and (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue) }) { 'BODY-UNKNOWN' } "
              r"elseif ($c | Where-Object { $_ -match '(^|[/\s=:])src/au\.js($|[\s/])' }) { 'BODY-ON' } "
              r"elseif ($c | Where-Object { $_ -match '(^|[^\w.\-])au\.js(?!\w|\.\w)' }) { 'BODY-UNKNOWN' } else { 'BODY-OFF' }")


# 她在 Among Us 的身體（src/au.js）現在的狀態：'on' 開著｜'off' 確定沒開｜'unknown' 查不出來。
# 判斷在 PowerShell 裡做完、只回一個固定的英文字，這邊用位元組收：行程的命令列常有中文，整串傳回來在這台機器上會解碼失敗。
# processes 是 PowerShell 的行程清單（檢查用的時候換成假的）
def body_state(processes=BODY_QUERY):
    import subprocess
    ask = f"$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; $p = {processes}; {BODY_JUDGE}"
    try:
        r = subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', ask], capture_output=True, timeout=60)
        if r.returncode == 0 and not r.stderr.strip():
            return {b'BODY-ON': 'on', b'BODY-OFF': 'off'}.get(r.stdout.strip(), 'unknown')
    except Exception:
        pass
    return 'unknown'


# 她的身體是不是開著；查不出來也當成開著（寧可不跑）。回傳布林
def body_running():
    return body_state() != 'off'


# 每部還沒算的影片請模組算輸入，存成 CACHE\<影片>.npz（已經有的不重算、不覆蓋）。add 是 False（預設）只列出來：
# 不連遊戲、不寫檔——連上去會擠掉她的身體，多算一部訓練資料就多一部。回傳 None
def inputs(add=False):
    if not add:
        todo = pending()
        print(f'{CACHE} 現在有 {len(glob.glob(os.path.join(CACHE, "*.npz")))} 部；還沒算的有 {len(todo)} 部（沒有連遊戲、沒有寫檔）：', ' '.join(todo))
        print('確定要把它們加進走路的訓練資料，先關掉她的身體、開好專用的 Skeld 自由練習，再跑：python video_walk.py inputs --add')
        return
    todo = pending()
    if not todo:
        print('沒有還沒算的影片，不用連遊戲。')
        return
    if body_running():
        raise SystemExit('她在 Among Us 的身體（src/au.js）開著，或查不出來有沒有開著：模組的入口同時只收一條連線，連上去會把她擠掉。先把她的身體關掉，在專用的自由練習裡再跑。')
    os.makedirs(CACHE, exist_ok=True)
    sock = socket.create_connection(('127.0.0.1', 6970), timeout=600)
    link = (sock, sock.makefile('r', encoding='utf-8'))
    for vid in todo:
        out = os.path.join(CACHE, vid + '.npz')
        d = prepare(vid)
        m = d['moving']
        pts = [[*map(float, d['p'][i]), *map(float, d['p'][d['goal'][i]])] for i in m]
        rows, offset = [], None
        for k in range(0, len(pts), BATCH):
            r = ask_mod([[round(x, 3) for x in q] for q in pts[k:k + BATCH]], link)
            rows += r['rows']
            offset = np.array(r['offset'], np.float32)
        X, Y, ok = assemble(d, rows, offset)
        try:
            with new_file(out, binary=True) as f:  # 整個寫完才出現；算到一半停掉不留半個快取檔
                np.savez_compressed(f, X=X, Y=Y, ok=ok, t=d['t'][m], p=d['p'][m])
        except FileExistsError:  # 另一個程序同時算好了同一部：留它的，不蓋
            pass
        print(f'{vid}：在走 {len(m)} 幀，可當答案 {ok.sum()}（{ok.mean():.0%}）；鏡頭比身體偏 {r["camera"]}、腳底偏 {r["offset"]}', flush=True)
    sock.close()


# 讀存好的影片；回傳 {影片: (X, Y, ok)}，填 0 的格已經填好
def load_human():
    out = {}
    for f in sorted(glob.glob(os.path.join(CACHE, '*.npz'))):
        d = np.load(f)
        X = d['X'].copy()
        X[:, ZERO] = 0
        out[os.path.basename(f)[:-4]] = (X, d['Y'], d['ok'])
    return out


# 方向鍵全對的比例：pred、y 都是 (n,4)；回傳 0～1
def all_right(pred, y):
    return float(((pred > 0.5) == (y > 0.5)).all(axis=1).mean())


# 照尋路的方向直直走（腳本老師的走法）會跟真人一樣的比例：方向量化成 8 向；回傳 0～1
def follow_path(X, Y):
    d = X[:, 4:6]
    keys = np.stack([d[:, 0] > 0.5, d[:, 0] < -0.5, d[:, 1] > 0.5, d[:, 1] < -0.5], axis=1)
    return all_right(keys.astype(np.float32), Y[:, :4])


# 一個模型在這些影片上的分數：回傳 (誤差, 方向全對)
def score(model, games):
    import torch
    from train_wanwan import build
    X, Y, S = build(games)
    X, Y, S = torch.from_numpy(X), torch.from_numpy(Y), torch.from_numpy(S)
    win = torch.arange(WINDOW)
    preds, ys = [], []
    model.eval()
    with torch.no_grad():
        for i in range(0, len(S), 256):
            b = S[i:i + 256]
            preds.append(model(X[b[:, None] + win])[0][:, :4])
            ys.append(Y[b + WINDOW - 1][:, :4])
    pred, y = torch.cat(preds), torch.cat(ys)
    return float(torch.nn.functional.mse_loss(pred, y)), all_right(pred.numpy(), y.numpy())


# 訓練：從 walk-v1 接著練（它已經會照路線走、不撞牆），留兩部影片考試，考試誤差最低的那一版存進新的一輪資料夾（連同 ZERO、AHEAD；不碰 LIVE）。
# 每一輪都是從 INIT 重新開始，不是接著上一輪練；沒有比 INIT 好的版本就不會存出權重
def train(epochs):
    import torch
    from nn.model import LSTMModel
    from train_wanwan import build
    torch.manual_seed(0)
    np.random.seed(0)
    data = load_human()
    tr = [data[v] for v in data if v not in VAL]
    val = [data[v] for v in VAL if v in data]
    Xv = np.concatenate([g[0][g[2]] for g in val])
    Yv = np.concatenate([g[1][g[2]] for g in val])
    print(f'訓練 {len(tr)} 部 {sum(g[2].sum() for g in tr)} 個答案；考試 {len(val)} 部 {len(Yv)} 個答案', flush=True)
    print(f'照尋路的方向直直走（腳本老師的走法）跟真人一樣：{follow_path(Xv, Yv):.1%}', flush=True)

    model = LSTMModel()
    with open(INIT, 'rb') as f:
        init = f.read()
    init_sha256 = hashlib.sha256(init).hexdigest()  # 記的是真的載進來的這一份；練到一半線上的檔被換掉也不會記錯
    model.load_state_dict(torch.load(io.BytesIO(init), map_location='cpu'))
    vl, va = score(model, val)
    print(f'walk-v1（腳本老師教的）：考試誤差 {vl:.4f} 方向全對 {va:.1%}；從 {INIT}（{init_sha256[:12]}）接著練', flush=True)

    X, Y, S = build(tr)
    X, Y, S = torch.from_numpy(X), torch.from_numpy(Y), torch.from_numpy(S)
    win = torch.arange(WINDOW)
    opt = torch.optim.Adam(model.parameters(), lr=0.0002)
    crit = torch.nn.MSELoss()
    run = new_run('walk-human-v2')
    out = os.path.join(run, os.path.basename(LIVE))
    best = vl
    kept = None  # 這一輪最好的那版存在哪個檔（別的程式開著正式的檔名時，會存在備用檔名）
    for epoch in range(epochs):
        model.train()
        idx = S[torch.randperm(len(S))]
        tl = hit = 0
        for i in range(0, len(idx), 128):
            b = idx[i:i + 128]
            pred = model(X[b[:, None] + win])[0][:, :4]
            y = Y[b + WINDOW - 1][:, :4]
            loss = crit(pred, y)
            opt.zero_grad()
            loss.backward()
            opt.step()
            tl += loss.item() * len(b)
            hit += ((pred > 0.5) == (y > 0.5)).all(dim=1).sum().item()
        vl, va = score(model, val)
        mark = ''
        if vl < best:
            best = vl
            # 先寫進這一輪資料夾裡一個新的暫存檔，寫完才換上去：存到一半停掉不會弄壞這一輪前一個最好的版本
            kept = keep_best(out, lambda tmp: torch.save({'state': model.state_dict(), 'zero': ZERO, 'ahead': AHEAD}, tmp))
            mark = ' ← 存了'
        print(f'第 {epoch + 1} 輪 訓練誤差 {tl / len(idx):.4f} 方向全對 {hit / len(idx):.1%}｜考試誤差 {vl:.4f} 方向全對 {va:.1%}{mark}', flush=True)
    saved = kept is not None
    finish(run, kind='walk-human-v2', saved=saved, file=os.path.basename(kept) if saved else None, epochs=epochs, best_val_loss=best if saved else None, init=INIT, init_sha256=init_sha256, videos=sorted(data))
    print(f'這一輪最好的那版存在 {kept}。' if saved else f'這一輪沒有比起點（{INIT}）好的版本，沒有產生候選權重（{run}）。',
          f'既有的 {LIVE} 和線上在用的模型都沒有動；要不要換上線由主人決定。', flush=True)


# 自己檢查：鏡頭落後的修正、答案的方向、停下來和目標、繞路判斷；回傳 None（錯了丟 AssertionError）
def selftest():
    t = np.arange(12) * 0.2
    c = np.c_[np.minimum(np.arange(12), 6) * 0.7, np.zeros(12)]            # 往右走 6 步後停下來
    c[11] = np.nan                                                          # 最後一幀跟丟
    nxt = linked(t, c)
    assert nxt.tolist() == [True] * 10 + [False, False]
    p = body(t, c, nxt)
    assert abs(p[3, 0] - (2.1 + TAU * 3.5)) < 1e-9 and p[8, 0] == c[8, 0]   # 走路中往前補 TAU×速度；停下來不補
    v, keys = steps(t, p, nxt)
    assert keys[2].tolist() == [1, 0, 0, 0] and np.isnan(v[10, 0])
    goal = targets(v, nxt)
    stop = int(np.argmax(np.nan_to_num(np.hypot(v[:, 0], v[:, 1]), nan=0) < SLOW))
    assert goal[0] == stop and goal[stop] == stop and goal[11] == -1, goal
    w = walked(p, goal)
    assert abs(w[0] - np.abs(np.diff(p[:stop + 1, 0])).sum()) < 1e-9
    d = {'moving': np.array([0, 1]), 'keys': keys, 'p': p, 'walked': np.array([2.0, 9.0]), 'impostor': True}
    ahead = [0.5 * k for k in range(1, 11) for _ in (0, 1)]
    rows = [[1.0, 1, 0, p[0, 0] + 1, 0, *range(8), *ahead], [-1.0, 1, 0, p[1, 0] + 1, 0, *range(8), *ahead]]
    X, Y, ok = assemble(d, rows, np.zeros(2))
    assert X[0, 0] == 1 and X[0, 4] == 1 and X[1, 2] == 1 and X[0, 2] == 0 and X[0, 114] == 7 and X[0, 44:50].tolist() == [1, 1, 0, -1, 0, 0]
    assert X[0, AHEAD] == 0.5 and X[0, AHEAD + 19] == 5.0 and X[0, 6] == 1 and X[1, 6] == 0 and X[1, 8] == 1  # 前方路線；路長 -1 時目標、空交錯
    assert ok.tolist() == [True, False]                                    # 第二幀走不到（路長 -1），不當答案
    d['walked'] = np.array([2.0, 9.0])
    _, _, ok = assemble(d, [rows[0], rows[0]], np.zeros(2))
    assert ok.tolist() == [True, False]                                    # 第二幀走了 9 格、尋路只要 2 格：在繞
    print('selftest ok')


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    if sys.argv[1:2] == ['inputs']:
        inputs(sys.argv[2:3] == ['--add'])
    elif sys.argv[1:2] == ['train']:
        train(int(sys.argv[2]) if len(sys.argv) > 2 else 10)
    elif sys.argv[1:2] == ['selftest']:
        selftest()
    else:
        print('用法：python video_walk.py inputs [--add] ｜ train [輪數] ｜ selftest')
