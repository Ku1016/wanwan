

# 時間點跟 video_scan.py 一樣（每秒 5 幀），存成影片旁邊的 <名字>.motion.csv：t、dx、dy（遊戲裡的格，往右、往上是正）、conf（可信度，切畫面時很低）。
# 用法（在 AI 資料夾裡）：python video_motion.py 影片.webm [每秒幾幀=5]
import csv
import os
import sys

import cv2
import numpy as np

PX_PER_UNIT = 120  # 720p 畫面上遊戲裡 1 格是幾 px（鏡頭的 orthographicSize 3）
SMALL = 4          # 縮小幾倍再比（320x180）

STILL = [(0, 0, 1280, 60), (1080, 0, 1280, 80), (860, 440, 1280, 720), (380, 630, 900, 720), (0, 0, 40, 720), (560, 200, 720, 420)]


# 一幀縮小成灰階、遮掉不動的地方（填平均）；回傳 float32 圖
def prep(img, mask):
    g = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (1280 // SMALL, 720 // SMALL)).astype(np.float32)
    return g * mask + (1 - mask) * float(g[mask > 0].mean())


# 掃整部影片；存 .motion.csv，回傳列數
def scan(video, fps=5.0):
    cv2.setNumThreads(1)
    mask = np.ones((720 // SMALL, 1280 // SMALL), np.float32)
    for x0, y0, x1, y1 in STILL:
        mask[y0 // SMALL:y1 // SMALL, x0 // SMALL:x1 // SMALL] = 0
    win = cv2.createHanningWindow((1280 // SMALL, 720 // SMALL), cv2.CV_32F)
    cap = cv2.VideoCapture(video)
    src = cap.get(cv2.CAP_PROP_FPS)
    out = os.path.splitext(video)[0] + '.motion.csv'
    prev, rows, i, nxt = None, 0, 0, 0.0
    with open(out, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['t', 'dx', 'dy', 'conf'])
        while cap.grab():
            t = i / src
            i += 1
            if t < nxt:
                continue
            nxt += 1 / fps
            _, img = cap.retrieve()
            g = prep(img, mask)
            if prev is None:
                w.writerow([round(t, 2), 0, 0, 0])
            else:
                (dx, dy), conf = cv2.phaseCorrelate(prev, g, win)
                # 背景往左移＝他往右走；畫面往下是 +y，遊戲裡往上是 +y
                w.writerow([round(t, 2), round(-dx * SMALL / PX_PER_UNIT, 3), round(dy * SMALL / PX_PER_UNIT, 3), round(float(conf), 2)])
            prev = g
            rows += 1
    return rows


if __name__ == '__main__':
    print(sys.argv[1], scan(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 5.0), '列')
