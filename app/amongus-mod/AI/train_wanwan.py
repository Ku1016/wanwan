# 用腳本老師的錄影訓練走路的神經網路（SPEC FR-32）。
# 用法（在 AI 資料夾裡）：python train_wanwan.py prep        → 只列出還沒轉的錄影，不動快取
#                        python train_wanwan.py prep --add  → 把還沒轉的錄影轉成數字加進快取（已經轉過的不重轉、不覆蓋）
#                        python train_wanwan.py train       → 訓練，最好的那一版存進新的一輪資料夾（models\runs\walk-v1-<時間>\），

# 跟原本的 train_model.py 差在：錄影一局一局存成小檔（不用一次吃好幾 GB 記憶體）、


# （MovementSuggestion.SuggestTarget），所以訓練也這樣餵——每一幀找出老師當時走向的那個任務，
# 把所有任務欄換成它；找不到（老師在挪開牆邊）的那一幀不當答案。
import glob
import os
import sys
import time
from multiprocessing import Pool

import numpy as np

from safe_write import finish, keep_best, new_file, new_run

REC = r'D:\wanwan\amongus\game\BepInEx\plugins\NeuroRecordings'
CACHE = r'D:\wanwan\amongus\train-cache'
LIVE = r'D:\wanwan\amongus\models\walk-v1.pt'  # 線上在用的（啟動檔和 play_wanwan.py 讀它）；訓練不寫這個檔
WINDOW = 50        # 跟 data/game.py 的 WINDOW_LENGTH 一樣
STUCK_FRAMES = 6   # 往後看這麼多幀（錄影一秒約 6 幀）
STUCK_DIST = 0.5   # 這段時間走不到這麼遠就算卡住（正常一秒走 2 以上）


# 一幀裡每個任務點的 (路長, 下一個路點的方向 x, y)，近的排前面，補到 20 個（沒有的是 -1,0,0）
def task_points(frame):
    pts = [(c.total_distance, c.next_node_offset.x, c.next_node_offset.y)
           for t in frame.tasks.tasks for c in t.consoles_of_interest[:2] if c.total_distance != -1]
    pts.sort(key=lambda p: p[0])
    return (pts + [(-1.0, 0.0, 0.0)] * 20)[:20]


# 把一局錄影轉成 X（每幀 115 個數字）、Y（每幀 7 個）、P（每幀的位置）、T（每幀的任務點）存成 npz；回傳 (檔名, 留下幾幀)
def prep_one(path):
    from data.game_state import GameState, ShittyFrameException
    from util.loader import deserialize_gymbag
    name = os.path.splitext(os.path.basename(path))[0]
    out = os.path.join(CACHE, name + '.npz')
    if os.path.exists(out):  # 已經轉過的不重轉也不覆蓋；格式舊的（沒有 T）回 -1，要重轉先自己把舊檔移走
        d = np.load(out)
        return name, len(d['X']) if 'T' in d else -1
    frames = deserialize_gymbag(path)
    xs, ys, ps, ts = [], [], [], []
    state = None
    for frame in frames:
        try:
            state = GameState(frame, state, frames[0].header)  # 不動的幀、在通風口裡的幀會被它丟掉
        except ShittyFrameException:
            continue
        xs.append(state.get_x())
        ys.append(state.get_y())
        ps.append([frame.local_player.position.x, frame.local_player.position.y])
        ts.append(task_points(frame))
    if xs:
        try:
            with new_file(out, binary=True) as f:  # 整個寫完才出現；轉到一半停掉不留半個快取檔
                np.savez_compressed(f, X=np.array(xs, dtype=np.float32), Y=np.array(ys, dtype=np.float32), P=np.array(ps, dtype=np.float32), T=np.array(ts, dtype=np.float32))
        except FileExistsError:  # 另一個程序同時轉好了同一局：留它的，不蓋
            pass
    return name, len(xs)



def stuck_mask(P):
    n = len(P)
    ahead = np.minimum(np.arange(n) + STUCK_FRAMES, n - 1)
    return np.linalg.norm(P[ahead] - P, axis=1) < STUCK_DIST


# 方向量化成 8 向（跟腳本老師、跟答案的算法一樣）：每個分量超過 0.5 算 ±1，否則 0
def quant(v):
    return np.sign(v) * (np.abs(v) > 0.5)



# 任務欄前 10 格全放它的方向、後 10 格是 0，破壞欄放它的 (路長, 方向)。
# 回傳 (改好的 X, 哪些幀找得到)；找不到的幀任務欄用最近的任務點
def as_single_target(X, Y, T):
    label = np.stack([Y[:, 0] - Y[:, 1], Y[:, 2] - Y[:, 3]], axis=1)          # 每幀老師走的方向
    match = (quant(T[:, :, 1:3]) == label[:, None, :]).all(axis=2) & (T[:, :, 0] >= 0)
    found = match.any(axis=1)
    pick = np.where(found, match.argmax(axis=1), 0)                            # argmax 拿第一個符合的＝最近的
    tgt = T[np.arange(len(T)), pick]                                           # (路長, x, y)
    X = X.copy()
    X[:, 4:24] = np.tile(tgt[:, 1:3], 10)
    X[:, 24:44] = 0
    X[:, 44:47] = tgt
    X[:, 47:50] = [-1, 0, 0]
    return X, found


# 讀全部存好的局，回傳 [(X, Y, 可以當答案的幀)]；任務欄的無限大（走不到的任務）換成 0
def load_games():
    games, old = [], []
    for f in sorted(glob.glob(os.path.join(CACHE, '*.npz'))):
        d = np.load(f)
        if 'T' not in d:  # 舊格式（沒有每幀的任務點）：不偷偷略過，免得資料集和切分變了沒人知道
            old.append(os.path.basename(f))
            continue
        X, Y, P, T = d['X'], d['Y'], d['P'], d['T']
        if len(X) < WINDOW:
            continue
        X, found = as_single_target(np.nan_to_num(X, nan=0.0, posinf=0.0, neginf=0.0), Y, T)
        games.append((X, Y, found & ~stuck_mask(P)))
    if old:
        raise SystemExit(f'快取 {CACHE} 裡有 {len(old)} 局是舊格式（沒有 T），訓練讀不了：{"、".join(old)}。'
                         '要用就把這幾個檔移出快取，再跑 python train_wanwan.py prep --add 重轉；不用就移到別的資料夾。')
    return games


# 把幾局接成一大塊，回傳 (X, Y, 每個樣本開頭的位置)；樣本＝連續 50 幀配最後那一幀的答案，答案那幀卡住的不要。


def build(games):
    xs, ys, starts, base = [], [], [], 0
    for X, Y, ok in games:
        s = np.arange(len(X) - WINDOW + 1)
        starts.append(base + s[ok[s + WINDOW - 1]])
        xs.append(X)
        ys.append(Y)
        base += len(X)
    return np.concatenate(xs), np.concatenate(ys), np.concatenate(starts)


# 訓練；每一輪印訓練和驗證的誤差、方向全對的比例，驗證誤差最低的那版存進新的一輪資料夾（不碰 LIVE）
def train(epochs):
    import torch
    from nn.model import LSTMModel
    torch.manual_seed(0)
    np.random.seed(0)
    games = load_games()
    n_val = max(1, len(games) // 10)
    order = np.random.permutation(len(games))
    val = [games[i] for i in order[:n_val]]
    tr = [games[i] for i in order[n_val:]]
    win = torch.arange(WINDOW)

    def tensors(part):
        X, Y, s = build(part)
        return torch.from_numpy(X), torch.from_numpy(Y), torch.from_numpy(s)

    Xt, Yt, St = tensors(tr)
    Xv, Yv, Sv = tensors(val)
    print(f'訓練 {len(tr)} 局 {len(St)} 個樣本；驗證 {len(val)} 局 {len(Sv)} 個樣本；輸入 {Xt.shape[1]} 維', flush=True)

    model = LSTMModel()
    opt = torch.optim.Adam(model.parameters(), lr=0.0002)
    crit = torch.nn.MSELoss()
    folder = new_run('walk-v1')  # 這一輪的輸出資料夾（底下那個 run 是跑一遍資料的函式）
    out = os.path.join(folder, os.path.basename(LIVE))
    best = 1e9
    kept = None  # 這一輪最好的那版存在哪個檔（別的程式開著正式的檔名時，會存在備用檔名）

    # 跑一遍資料；opt 給了就訓練，沒給只算分。回傳 (平均誤差, 四個方向鍵全對的比例)
    def run(X, Y, S, opt=None):
        idx = S[torch.randperm(len(S))] if opt else S
        loss_sum = hit = seen = 0
        for i in range(0, len(idx), 128):
            b = idx[i:i + 128]
            x = X[b[:, None] + win]
            y = Y[b + WINDOW - 1][:, :4]
            pred = model(x)[0][:, :4]
            loss = crit(pred, y)
            if opt:
                opt.zero_grad()
                loss.backward()
                opt.step()
            loss_sum += loss.item() * len(b)
            hit += ((pred > 0.5) == (y > 0.5)).all(dim=1).sum().item()
            seen += len(b)
        return loss_sum / seen, hit / seen

    for epoch in range(epochs):
        model.train()
        tl, ta = run(Xt, Yt, St, opt)
        model.eval()
        with torch.no_grad():
            vl, va = run(Xv, Yv, Sv)
        mark = ''
        if vl < best:
            best = vl
            # 先寫進這一輪資料夾裡一個新的暫存檔，寫完才換上去：存到一半停掉不會弄壞這一輪前一個最好的版本
            kept = keep_best(out, lambda tmp: torch.save(model.state_dict(), tmp))
            mark = ' ← 存了'
        print(f'第 {epoch + 1} 輪 訓練誤差 {tl:.4f} 方向全對 {ta:.1%}｜驗證誤差 {vl:.4f} 方向全對 {va:.1%}{mark}', flush=True)
    saved = kept is not None
    finish(folder, kind='walk-v1', saved=saved, file=os.path.basename(kept) if saved else None, epochs=epochs, best_val_loss=best if saved else None, games=len(games))
    print(f'這一輪最好的那版存在 {kept}。' if saved else f'這一輪沒有存出權重（{folder}）。', f'線上在用的 {LIVE} 沒有動；要不要換上線由主人決定。', flush=True)


# 這個錄影檔遊戲是不是還在寫（還在錄的那一局）：Windows 上被別的程式開著的檔改不了名；回傳布林
def still_recording(path):
    try:
        os.rename(path, path)
        return False
    except OSError:
        return True


# 把還沒轉的錄影轉進快取。add 是 False（預設）只列出來、不寫：快取多一局，資料集和驗證切分就整個跟著變

def prep(add):
    files = [f for f in sorted(glob.glob(os.path.join(REC, '*.gymbag2'))) if not still_recording(f)]  # 還在錄的那一局不轉，不然只存到一半、之後也不會重轉
    new = [f for f in files if not os.path.exists(os.path.join(CACHE, os.path.splitext(os.path.basename(f))[0] + '.npz'))]
    if add:
        os.makedirs(CACHE, exist_ok=True)
        with Pool(16) as p:
            for name, n in p.imap_unordered(prep_one, new):
                print(name, n, flush=True)
        return new
    cached = sorted(glob.glob(os.path.join(CACHE, '*.npz')))
    print(f'快取 {CACHE} 現在有 {len(cached)} 局；錄影資料夾裡還沒轉的有 {len(new)} 個（沒有動快取）：')
    for f in new:
        print('  ', os.path.basename(f), time.strftime('%Y-%m-%d %H:%M', time.localtime(os.path.getmtime(f))))
    old = [os.path.basename(f) for f in cached if 'T' not in np.load(f)]
    if old:
        print(f'快取裡格式舊的（沒有 T，訓練讀不了；沒有動）有 {len(old)} 個：', '、'.join(old))
    print('確定還沒轉的都是腳本老師錄的、要加進訓練資料，再跑：python train_wanwan.py prep --add（不要的先移到 recordings-bad）')
    return new


if __name__ == '__main__':
    if sys.argv[1:2] == ['prep']:
        prep(sys.argv[2:3] == ['--add'])
    elif sys.argv[1:2] == ['train']:
        train(int(sys.argv[2]) if len(sys.argv) > 2 else 30)
    else:
        print('用法：python train_wanwan.py prep [--add] ｜ python train_wanwan.py train [幾輪]')
