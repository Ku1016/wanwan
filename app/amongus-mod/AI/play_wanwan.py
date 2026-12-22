# 讓訓練好的神經網路接手走路（SPEC FR-32）：在本機 6969 等遊戲裡的模組連進來，
# 每收到一幀就回一個方向。照 play_test.py 改的，差在：不畫圖、模型檔路徑可以給、

# 用法（在 AI 資料夾裡）：python play_wanwan.py [模型檔｜rules]（rules＝不用神經網路，照 walk_rules.py 的規則走）
import socket
import sys

import numpy as np
import torch

import walk_rules
from data.game import WINDOW_LENGTH
from data.game_state import GameState
from data.proto import Frame, NnOutput, Vector2
from nn.model import LSTMModel

MODEL = sys.argv[1] if len(sys.argv) > 1 else r'D:\wanwan\amongus\models\walk-v1.pt'
RULES = MODEL == 'rules'


# 這一幀目標的前方路線（模組只放在破壞欄那一份）：10 個點離腳底的位移攤平成 20 個數字；沒有目標時全是 0
def path_ahead(frame):
    sab = frame.tasks.sabotage if frame.tasks else None
    pts = sab.consoles_of_interest[0].path_ahead if sab and sab.consoles_of_interest else []
    return [v for p in pts[:10] for v in (p.x, p.y)] + [0.0] * (20 - 2 * len(pts[:10]))


# 用規則算這一幀往哪走（walk_rules.steer）：目標在破壞欄那一份（有前方路線）；沒有目標回 (0,0)（模組沒目標時本來就不聽這裡）
def rules_move(frame):
    sab = frame.tasks.sabotage if frame.tasks else None
    if not (sab and sab.consoles_of_interest):
        return [0.0, 0.0]
    t = sab.consoles_of_interest[0]
    rays = list(frame.local_player.raycast_obstacle_distances)[:8] if frame.local_player else []
    v = walk_rules.steer(np.array(path_ahead(frame), np.float32).reshape(10, 2), [t.next_node_offset.x, t.next_node_offset.y],
                         rays + [0.0] * (8 - len(rays)))
    return [float(v[0]), float(v[1])]


# 一直等連線、收幀、回方向；不回傳（Ctrl+C 結束）
def main():
    model, zero, ahead = None, [], None
    if not RULES:
        model = LSTMModel()
        saved = torch.load(MODEL, map_location='cpu')
        # 用真人影片練的模型（video_walk.py）存成 {state, zero, ahead}：影片量不到的幾格（殺人冷卻、其他人、屍體、通風口…）訓練時是 0，這裡也填 0；
        # 有 ahead 的模型要看前方路線（模組放在破壞欄那一份的 path_ahead），放進第 ahead 格起的 20 格
        zero = saved['zero'] if 'state' in saved else []
        ahead = saved.get('ahead') if 'state' in saved else None
        model.load_state_dict(saved['state'] if 'state' in saved else saved)
        model.eval()

    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.bind(('127.0.0.1', 6969))
    server.listen(1)
    while True:
        print('等遊戲連進來…', flush=True)
        conn, addr = server.accept()
        print('連上了', addr, flush=True)
        last_state, last_velocity, header, hidden, history, n = None, [0, 0], None, None, [], 0
        with conn:
            while True:
                try:
                    data = conn.recv(4096)
                except ConnectionError:
                    break
                if not data:
                    break
                try:
                    frame = Frame().parse(data)
                except Exception as e:  # 一幀被切成兩包時解不開：跳過，叫模組送下一幀
                    print('這一幀解不開，跳過：', e, flush=True)
                    conn.sendall(bytes(NnOutput(desired_move_direction=Vector2(x=last_velocity[0], y=last_velocity[1]))))
                    continue
                # 開頭資訊（地圖、是不是內鬼）只有連上和新的一局那一幀有帶，其他幀沿用
                if header is None or (frame.header is not None and bytes(frame.header)):
                    header = frame.header

                if RULES:  # 用規則走路：只看這一幀
                    move, y = rules_move(frame), []
                else:
                    if last_state is not None:
                        last_state.data['local_player']['velocity'] = last_velocity
                    state = GameState(frame, last_state, header, check_frames=False)
                    last_state = state

                    x = np.nan_to_num(state.get_x().astype(np.float32), nan=0.0, posinf=0.0, neginf=0.0)
                    x[zero] = 0
                    if ahead is not None:
                        x[ahead:ahead + 20] = path_ahead(frame)
                    history.append(x)
                    history = history[-WINDOW_LENGTH:]
                    window = [np.zeros_like(x)] * (WINDOW_LENGTH - len(history)) + history
                    with torch.no_grad():
                        y, hidden = model(torch.from_numpy(np.array([window])), hidden)
                    y = y[0, :4].tolist()

                    # 四個方向鍵（右、左、上、下）；最高的那個一定算按下，免得站著不動
                    threshold = min(0.5, max(y) - 0.01)
                    move = [float(y[0] > threshold) - float(y[1] > threshold), float(y[2] > threshold) - float(y[3] > threshold)]
                    if move[0] and move[1]:
                        move = [move[0] / np.sqrt(2), move[1] / np.sqrt(2)]
                last_velocity = move

                conn.sendall(bytes(NnOutput(desired_move_direction=Vector2(x=move[0], y=move[1]))))
                n += 1
                if n % 60 == 0:
                    print(f'第 {n} 幀 方向 {move[0]:+.1f},{move[1]:+.1f} 輸出 {[round(v, 2) for v in y]}', flush=True)
        print('斷線了', flush=True)


if __name__ == '__main__':
    main()
