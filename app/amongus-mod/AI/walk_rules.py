
# 前方的牆越近越照下一個路點走（跟腳本老師、walk-v1 一樣貼著尋路的路線，不會切彎擦到牆角、鑽得過窄門）。
# 用真人影片學的神經網路在遊戲裡會切彎擦到牆角（v2.456）；推牆的寫法在窄門口會把人推離門（Polus 消毒室外卡 60 秒），都不用。
# 模組在繞（去按消毒室的面板、頂牆按控制台）時不給前方路線，這時完全照下一個路點走。play_wanwan.py rules 用它。
# 用法（在 AI 資料夾裡）：python walk_rules.py tune     → 拿 video_walk.py 存的真人資料比參數（猜中真人方向的比例）
#                        python walk_rules.py selftest
import os
import sys

import numpy as np

# 八條射線的方向（跟模組 LocalPlayerRecorder.RaycastDirections 同一個順序：上、右上、右、右下、下、左下、左、左上）
RAYS = np.array([[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]], np.float32)
RAYS /= np.linalg.norm(RAYS, axis=1, keepdims=True)

AIM = 2           # 朝前方路線第幾個點走（每 0.5 格一個：2＝前方 1.5 格）
NEAR_WALL = 0.3   # 前方的牆比這個近：完全照下一個路點走（格）
FAR_WALL = 0.8    # 前方的牆比這個遠：完全照前方路線走；中間照比例混


# 這一幀往哪走：ahead (10,2) 前方路線各點離腳底的位移（沒有就全 0）、nxt (2,) 下一個路點的方向、
# rays (8,) 八個方向離牆多遠（0＝沒碰到）；回傳方向 (2,)：空曠時是任意角度的單位向量，其他時候跟神經網路一樣只有 8 個方向；什麼都沒有回 (0,0)
def steer(ahead, nxt, rays, aim=AIM, near_wall=NEAR_WALL, far_wall=FAR_WALL):
    nxt = np.asarray(nxt, np.float32)
    nxt = nxt / np.linalg.norm(nxt) if np.linalg.norm(nxt) > 1e-3 else np.zeros(2, np.float32)
    ahead = np.asarray(ahead, np.float32)
    a = ahead[aim]
    # 模組沒給前方路線（在繞去按消毒室面板、頂牆按控制台）或路線 1.5 格內就到底（快到目標、梯子、平台）：照下一個路點、只走 8 個方向。

    if np.linalg.norm(a) < 1e-3 or np.allclose(a, ahead[-1]):
        return snap(nxt)
    d = a / np.linalg.norm(a)
    r = np.asarray(rays, np.float32)
    front = (RAYS @ d > 0.3) & (r > 0)  # 朝前方的射線（左右各約 70 度內）
    wall = r[front].min() if front.any() else np.inf
    if wall < near_wall:                # 頂著牆或門：一樣只走 8 個方向
        return snap(nxt)
    s = min(1.0, (wall - near_wall) / (far_wall - near_wall))
    v = (1 - s) * nxt + s * d
    n = np.linalg.norm(v)
    return v / n if n > 1e-3 else d


# 方向換成 8 個方向（跟 play_wanwan.py 裡神經網路的按法一樣：分量超過 0.5 算按，斜的除以 √2）；回傳 (2,)
def snap(v):
    k = keys(v)
    m = np.array([k[0] - k[1], k[2] - k[3]], np.float32)
    return m / np.sqrt(2) if m[0] and m[1] else m


# 方向換成四個方向鍵（跟 data/game_state.py 的 get_y 一樣：分量超過 0.5 算按）；回傳 (4,) 0/1
def keys(v):
    return np.array([v[0] > 0.5, v[0] < -0.5, v[1] > 0.5, v[1] < -0.5], np.float32)


# 一批真人資料上猜中幾成：X、Y 是 video_walk.py 存的（第 24～43 格前方路線、4～5 下一個路點方向、107～114 牆）；回傳 0～1
def agree(X, Y, **kw):
    hit = [(keys(steer(x[24:44].reshape(10, 2), x[4:6], x[107:115], **kw)) == y[:4]).all() for x, y in zip(X, Y)]
    return float(np.mean(hit))


# 比參數：每組在訓練用的影片上算猜中幾成，印最好的幾組，再在考試的兩部上驗；回傳 None
def tune():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import video_walk as w
    H = w.load_human()
    tr = [H[v] for v in H if v not in w.VAL]
    Xt = np.concatenate([g[0][g[2]] for g in tr])[::4]   # 每 4 幀取一幀，試得快一點
    Yt = np.concatenate([g[1][g[2]] for g in tr])[::4]
    Xv = np.concatenate([H[v][0][H[v][2]] for v in w.VAL])
    Yv = np.concatenate([H[v][1][H[v][2]] for v in w.VAL])
    print(f'照下一個路點直直走（腳本老師）：考試 {agree(Xv, Yv, near_wall=99, far_wall=100):.1%}', flush=True)
    res = []
    for aim in (1, 2, 3):
        for near_wall, far_wall in ((0.0, 0.01), (0.2, 0.5), (0.3, 0.8), (0.3, 1.2), (0.5, 1.0)):
            s = agree(Xt, Yt, aim=aim, near_wall=near_wall, far_wall=far_wall)
            res.append((s, aim, near_wall, far_wall))
            print(f'前方 {0.5 * (aim + 1):.1f} 格、牆 {near_wall}～{far_wall}：訓練 {s:.1%}', flush=True)
    res.sort(reverse=True)
    for s, aim, near_wall, far_wall in res[:3]:
        print(f'最好的：前方 {0.5 * (aim + 1):.1f} 格、牆 {near_wall}～{far_wall}：訓練 {s:.1%}｜考試 {agree(Xv, Yv, aim=aim, near_wall=near_wall, far_wall=far_wall):.1%}', flush=True)


# 自己檢查：空曠時照前方路線轉彎、前方貼牆照下一個路點、中間照比例混、沒有前方路線照下一個路點；回傳 None（錯了丟 AssertionError）
def selftest():
    far = np.full(8, 3.0, np.float32)                                   # 牆都很遠
    bend = np.array([[0.5, 0], [1, 0], [1, 0.5], [1, 1]] + [[1, 1.5]] * 6, np.float32)  # 前面 1 格後往上轉
    v = steer(bend, [1, 0], far)
    assert abs(v[0] - 0.894) < 0.01 and abs(v[1] - 0.447) < 0.01, v    # 空曠：提早往上偏（朝前方 1.5 格的點）
    close = far.copy()
    close[1] = 0.2                                                      # 右上方（前方）牆很近：照下一個路點、8 個方向（剛好 ±1，模組才會開門）
    assert steer(bend, [0.9, 0.3], close).tolist() == [1, 0]
    mid = far.copy()
    mid[1] = 0.55                                                       # 中間：照比例混
    v = steer(bend, [1, 0], mid)
    assert 0 < v[1] < 0.447, v
    side = far.copy()
    side[6] = 0.1                                                       # 左後方貼牆不算前方的牆
    assert abs(steer(bend, [1, 0], side)[1] - 0.447) < 0.01
    assert steer(np.zeros((10, 2)), [0.33, -0.95], far).tolist() == [0, -1]  # 沒有前方路線（模組在繞）：照下一個路點、8 個方向
    end = np.array([[0.5, 0], [0.8, 0.3]] + [[0.8, 0.6]] * 8, np.float32)  # 路線 1.5 格內到底（快到目標）
    v = steer(end, [0.8, 0.6], far)
    assert abs(v[0] - 0.7071) < 1e-3 and abs(v[1] - 0.7071) < 1e-3, v
    assert steer(np.zeros((10, 2)), [0, 0], far).tolist() == [0, 0]
    assert keys(np.array([0.7071, 0.7071])).tolist() == [1, 0, 1, 0]
    print('selftest ok')


if __name__ == '__main__':
    if sys.argv[1:2] == ['tune']:
        tune()
    elif sys.argv[1:2] == ['selftest']:
        selftest()
    else:
        print('用法：python walk_rules.py tune ｜ selftest')
