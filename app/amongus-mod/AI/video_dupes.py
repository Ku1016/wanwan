# 找影片之間重複的片段（SPEC FR-32）：Mausser 的職業短片多半是從一小時影片剪出來的，一小時影片之間也會重用同一局，
# 訓練不能算兩次，拿沒看過的影片考試時也不能考到練過的畫面。
# 比的是 video_motion.py 算的畫面位移（每 0.2 秒一筆）：每部切成 60 秒一段，跟其他每部找最像的位置，
# 相關係數 ≥ SAME 就算同一段畫面。站著不動的段落誰都像，至少要有 MOVING 比例的時間在走才比。


# 另外比 video_meetings.py 認的結算票數（每個名牌幾票），兩部有 2 場以上一模一樣、時間差又一致＝同一段。

#       python video_dupes.py selftest
import collections
import csv
import glob
import itertools
import os
import sys

import numpy as np

HZ = 5
WIN = 60 * HZ   # 一段 60 秒
SAME = 0.8
WALK = 0.2      # 一筆位移超過幾格算在走
MOVING = 0.05


# 讀一部的位移；回傳複數陣列（dx + i·dy），信心低的當 0
def load(path):
    with open(path, encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    z = np.array([float(r['dx']) + 1j * float(r['dy']) for r in rows])
    z[np.array([float(r['conf']) for r in rows]) < 0.5] = 0
    return z


# 一段 a 在每部影片裡最像的位置；ffts 是各部補零到 size 的 FFT 和能量累加；回傳 {影片: (相關係數, 起點)}
def best(a, ffts, size):
    m = len(a)
    fa = np.conj(np.fft.fft(a, size))
    ea = np.sum(np.abs(a) ** 2)
    out = {}
    for name, (fb, e, n) in ffts.items():
        if n < m:
            continue
        c = np.fft.ifft(fb * fa)[:n - m + 1].real
        r = c / (np.sqrt(np.maximum(e[m:] - e[:-m], 0) * ea) + 1e-9)   # 累加相減可能出現極小負數
        k = int(np.argmax(r))
        out[name] = (float(r[k]), k)
    return out


# 每部切段跟其他部比；回傳 {影片: {對方: [(本片秒, 對方秒, 相關)]}} 和每部比過幾段
def dupes(videos, only=None):
    size = 1 << int(np.ceil(np.log2(max(map(len, videos.values())) + WIN)))
    ffts = {n: (np.fft.fft(z, size), np.concatenate([[0], np.cumsum(np.abs(z) ** 2)]), len(z)) for n, z in videos.items()}
    hits, checked = {}, {}
    for name, z in videos.items():
        if only and name not in only:
            continue
        hits[name], checked[name] = {}, 0
        others = {k: v for k, v in ffts.items() if k != name}
        for s in range(0, len(z) - WIN + 1, WIN):
            w = z[s:s + WIN]
            if np.mean(np.abs(w) > WALK) < MOVING:
                continue
            checked[name] += 1
            for other, (r, k) in best(w, others, size).items():
                if r >= SAME:
                    hits[name].setdefault(other, []).append((s / HZ, k / HZ, round(r, 2)))
    return hits, checked


# 開會比對：各部 <影片>.meetings.csv 的結算票數（至少 4 票）一模一樣的會議，兩部之間有 2 場以上、時間差一致（±3 秒）的；

def same_meetings(folder, only=None):
    prints = collections.defaultdict(list)
    for path in glob.glob(os.path.join(folder, '*.meetings.csv')):
        with open(path, encoding='utf-8') as f:
            for r in csv.DictReader(f):
                b = r.get('ballots', '')
                if b and sum(map(int, b.split())) >= 4:
                    prints[(b, r['outcome'])].append((os.path.basename(path)[:-len('.meetings.csv')], float(r['start'])))
    offsets = collections.defaultdict(list)
    for hits in prints.values():
        for (va, ta), (vb, tb) in itertools.combinations(sorted(hits), 2):
            if va != vb and (not only or va in only or vb in only):
                offsets[(va, vb)].append(tb - ta)
    out = []
    for (va, vb), offs in sorted(offsets.items()):
        n, off = max((sum(abs(o - x) <= 3 for o in offs), x) for x in offs)
        if n >= 2:
            out.append((va, vb, n, off))
    return out


# 自我檢查：一段隨機走路剪進另一部（加一點雜訊、錯開半格取樣）要找得到，不相干的要找不到
def selftest():
    rng = np.random.default_rng(0)

    def walk(n):
        steps = rng.normal(0, 1, n) + 1j * rng.normal(0, 1, n)
        steps[rng.random(n) < 0.4] = 0       # 有時候站著
        return np.convolve(steps, np.ones(5) / 5, mode='same')   # 走路是連續的

    long_ = walk(9000)
    clip = long_[3000:4500] * 0.98 + 0.05 * (rng.normal(0, 1, 1500) + 1j * rng.normal(0, 1, 1500))
    videos = {'hour': long_, 'short': clip, 'other': walk(9000)}
    hits, checked = dupes(videos)
    assert checked['short'] == 5, checked
    found = hits['short'].get('hour', [])
    assert len(found) == 5 and all(abs(o - s - 600) < 1 for s, o, _ in found), found
    assert 'other' not in hits['short'] and 'short' not in hits['other'], hits
    # 開會比對：短片的兩場＝一小時影片 +500 秒那兩場；另一部只撞上一場（巧合）不算
    import tempfile
    d = tempfile.mkdtemp()
    for name, rows in {'hour': [(600, '0 3 0 0 0 0 0 0 0 0 0 0 0 0 0 2'), (720, '4 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0')],
                       'short': [(100, '0 3 0 0 0 0 0 0 0 0 0 0 0 0 0 2'), (220, '4 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0')],
                       'other': [(50, '4 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0')]}.items():
        with open(os.path.join(d, name + '.meetings.csv'), 'w', encoding='utf-8', newline='') as f:
            w = csv.writer(f)
            w.writerow(['start', 'outcome', 'ballots'])
            w.writerows([(t, 'impostor', b) for t, b in rows])
    assert same_meetings(d) == [('hour', 'short', 2, -500.0)], same_meetings(d)
    print('selftest ok', found[:2])


if __name__ == '__main__':
    if sys.argv[1] == 'selftest':
        selftest()
        sys.exit()
    folder = sys.argv[1]
    videos = {os.path.basename(p)[:-len('.motion.csv')]: load(p) for p in sorted(glob.glob(os.path.join(folder, '*.motion.csv')))}
    hits, checked = dupes(videos, set(sys.argv[2:]) or None)
    for name in hits:
        for other, h in sorted(hits[name].items(), key=lambda x: -len(x[1])):
            print(f'{name} {checked[name]} {other} {len(h)} ' + ' '.join(f'{s:.0f}->{o:.0f}' for s, o, _ in h[:6]))
    for va, vb, n, off in same_meetings(folder, set(sys.argv[2:]) or None):
        print(f'開會對上 {va} {vb} {n} 場：{vb} 的秒＝{va} 的秒{off:+.0f}')
