# -*- coding: utf-8 -*-
# 唱歌面板（SPEC FR-30）男女對唱分人轉調的拆和合：轉聲一次只能一個調，所以把拉平音量的乾人聲照 sing_duet.py 的 parts 拆成每個調一條
# （別人的句子靜音），各自轉完再加回一條。句子之間的空檔從中間分給前後兩句，交界 20 毫秒淡入淡出。
# 用法：python sing_split.py split <in.wav> <parts.json> <輸出開頭>（寫 <輸出開頭>_k<半音>.wav，印每個調的檔名）
#       python sing_split.py join <out.wav> <a.wav> <b.wav> ...
import json
import sys

import numpy as np
import soundfile as sf


def owner(parts, n, sr):
    # 每個取樣歸哪個調：每句的範圍加上跟前後句之間空檔的一半；回傳 {半音: 0～1 的權重陣列}
    parts = sorted(parts)
    edges = [0] + [int((a[1] + b[0]) / 2 * sr) for a, b in zip(parts, parts[1:])] + [n]
    fade = int(0.02 * sr)
    ws = {}
    for (s, e, k), a, b in zip(parts, edges, edges[1:]):
        w = ws.setdefault(k, np.zeros(n, np.float32))
        w[a:b] = 1
    for w in ws.values():  # 交界抹 20 毫秒
        w[:] = np.convolve(w, np.ones(fade) / fade, 'same')
    tot = sum(ws.values())
    return {k: w / np.maximum(tot, 1e-9) for k, w in ws.items()}


def selftest():
    w = owner([[0, 1, 12], [1.5, 2, 0], [3, 4, 12]], 40000, 10000)
    assert set(w) == {0, 12} and abs(float((w[0] + w[12]).min()) - 1) < 1e-6
    assert w[12][5000] == 1 and w[0][17000] == 1 and w[12][36000] == 1, '每句歸自己的調'
    print('selftest ok')


if __name__ == '__main__':
    if sys.argv[1] == '--selftest':
        selftest()
    elif sys.argv[1] == 'split':
        y, sr = sf.read(sys.argv[2], dtype='float32')
        for k, w in owner(json.load(open(sys.argv[3], encoding='utf-8')), len(y), sr).items():
            p = f'{sys.argv[4]}_k{k}.wav'
            sf.write(p, y * (w[:, None] if y.ndim > 1 else w), sr, subtype='FLOAT')
            print(p)
    elif sys.argv[1] == 'join':
        ys = [sf.read(p, dtype='float32') for p in sys.argv[3:]]
        n = max(len(y) for y, _ in ys)
        out = sum(np.pad(y, [(0, n - len(y))] + [(0, 0)] * (y.ndim - 1)) for y, _ in ys)
        sf.write(sys.argv[2], out, ys[0][1], subtype='FLOAT')
