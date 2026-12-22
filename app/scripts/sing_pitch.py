# -*- coding: utf-8 -*-
# 改寫自 luckui/dsh-singinglab。Copyright (c) 2026 luckui。MIT 授權全文見 docs/singinglab-license.md。
#   只把抓音高換成我們 Applio 的 RMVPE、高音區修正照轉聲那步（applio-sing.json：true_pitch），修好的音高跟正式轉聲測到的才對得上。
# 它只修一種錯：好幾個人差一個八度一起唱時，RMVPE 被拉到低八度，她就跟著唱低、聽起來啞。只升不降，每一格最多比原本測到的高一個八度。

#   → 重複對照（整首用音級特徵找重複的段落，這段比最像的幾處低一個八度、持續 ≥150 毫秒 → 升）→ 末層填平（≤150 毫秒、比前後都低 9–15 半音 → 升）
#   → 不拆斷（升上去的一片跟旁邊沒升、原本連著的交界差不到 2 半音 → 這片恢復）
# 輸出 plan.npy（10 毫秒一格的音高，Hz，0＝沒音高；sing_rvc.py 用它代替 RVC 自己測的）、raw.npy（RMVPE 原本測到的）；最後一行印 JSON：每一層升了幾秒
# 用法：cd D:\wanwan\sing\Applio && ..env\Scripts\python.exe sing_pitch.py --dry dry.wav --vocals vocals.wav --back backing.wav --out plan.npy --raw-out raw.npy
import argparse, json, os, sys
import librosa
import numpy as np
from scipy.ndimage import minimum_filter1d

BACK_DB = 45.0
ODD_DB = 0.0  # 奇／偶次諧波 ≥ 0 dB＝低八度那個人就是主唱
st = lambda x: np.where(x > 0, 69 + 12 * np.log2(np.where(x > 0, x, 1) / 440), np.nan)


def rmvpe_f0(x):  # 正式轉聲那個 RMVPE（高音區修正 true_pitch）；回傳 10 毫秒一格的音高
    sys.path.insert(0, os.getcwd())
    from rvc.lib.predictors.f0 import RMVPE
    s = np.quantile(np.abs(x), 0.999)
    return RMVPE('cuda:0', high_register={'enabled': True, 'mode': 'true_pitch', 'f0_ceil': 1250.0}).get_f0(x / s if s > 0 else x, 0.03)


def back_level(vocals, back, n):  # 和聲軌比整條人聲小幾 dB（每格）
    db = lambda y: 20 * np.log10(librosa.feature.rms(y=y, frame_length=640, hop_length=160)[0] + 1e-9)
    v, b = db(vocals), db(back)
    m = min(len(v), len(b))
    out = np.full(n, -99.0)
    out[:min(n, m)] = (b[:m] - v[:m])[:n]
    return out


def low_is_lead(dry, raw):
    n = len(raw)
    S = np.abs(librosa.stft(dry, n_fft=2048, hop_length=160)) ** 2
    m = min(n, S.shape[1])
    oe = np.full(n, np.nan)
    v = np.flatnonzero(raw[:m] > 0)
    if len(v):
        bins = np.round(raw[v, None] * np.arange(1, 9) / (16000 / 2048)).astype(int)
        e = sum(S[np.clip(bins + d, 0, S.shape[0] - 1), v[:, None]] for d in (-1, 0, 1))
        oe[v] = 10 * np.log10((e[:, 0::2].sum(1) + 1e-12) / (e[:, 1::2].sum(1) + 1e-12))
    s = st(raw)
    out = np.zeros(n, bool)
    j = 0
    while j < n:
        if np.isnan(s[j]):
            j += 1; continue
        e_ = j
        while e_ + 1 < n and not np.isnan(s[e_ + 1]) and abs(s[e_ + 1] - s[e_]) < 7:
            e_ += 1
        out[j:e_ + 1] = np.nanmedian(oe[j:e_ + 1]) >= ODD_DB if np.any(~np.isnan(oe[j:e_ + 1])) else False
        j = e_ + 1
    return out


def window_rule(raw, back_rel):
    n, W = len(raw), 25
    s = st(raw)
    jump = np.zeros(n, bool)
    jump[1:] = ~np.isnan(s[1:]) & ~np.isnan(s[:-1]) & (np.abs(s[1:] - s[:-1]) >= 9) & (np.abs(s[1:] - s[:-1]) <= 15)
    cj = np.concatenate([[0], np.cumsum(jump)])
    up = np.zeros(n, bool)
    for t in np.flatnonzero(~np.isnan(s)):
        a, b = max(0, t - W), min(n, t + W + 1)
        if cj[b] - cj[a] >= 2 and np.any((s[a:b] - s[t] >= 9) & (s[a:b] - s[t] <= 15)):
            up[t] = True
    fold = lambda x: (x + 6) % 12 - 6
    j = 0
    while j < n:
        if np.isnan(s[j]):
            j += 1; continue
        e = j
        while e + 1 < n and not np.isnan(s[e + 1]) and abs(fold(s[e + 1] - s[e])) < 1.5:
            e += 1
        seg = s[j:e + 1]
        top = np.nanpercentile(seg, 95)
        upper, lower = (top - seg) <= 3, (top - seg) >= 9
        up[j:e + 1] = lower if up[j:e + 1].any() and upper.mean() >= 0.05 and lower.any() and np.median(back_rel[j:e + 1]) >= -BACK_DB else False
        j = e + 1
    fixed = raw.copy()
    fixed[up] = raw[up] * 2
    return fixed


def find_repeats(C, raw, win=250, hop=125, max_cost=0.12):  # 整首用音級特徵找重複的段落（subsequence DTW）
    n = min(C.shape[1], len(raw))
    C, raw = C[:, :n], raw[:n]
    steps = np.array([[1, 1], [1, 2], [2, 1]])
    res = []
    for a in range(0, n - win, hop):
        if (raw[a:a + win] > 0).mean() < 0.5:
            continue
        b, L = a + win, win
        cost = librosa.sequence.dtw(X=C[:, a:b], Y=C, metric='cosine', subseq=True, backtrack=False, step_sizes_sigma=steps)[-1] / L
        cand = []
        local = np.flatnonzero((cost == minimum_filter1d(cost, max(3, L // 2))) & (cost <= max_cost))
        for e in local[np.argsort(cost[local])]:
            lo = max(0, e - 2 * L)
            _, wp = librosa.sequence.dtw(X=C[:, a:b], Y=C[:, lo:e + 1], metric='cosine', subseq=True, step_sizes_sigma=steps)
            s0 = lo + wp[-1][1]
            if not 0.7 <= (e + 1 - s0) / L <= 1.4 or min(e + 1, b) - max(s0, a) > 0 or any(abs(s0 - c[0]) < L / 2 for c in cand):
                continue
            cand.append((int(s0), int(e + 1), round(float(cost[e]), 3)))
            if len(cand) >= 6:
                break
        if cand:
            res.append({'a': (a, b), 'refs': sorted(cand)})
    return res


def repeat_rule(C, src, raw, table, back_rel, pad=100, refx=2.0):  # 這段比最像的幾處低一個八度、持續 ≥150 毫秒 → 升
    n = len(src)
    f = src.copy()
    for r in table:
        A = slice(*r['a'])
        best = min(c for _, _, c in r['refs'])
        refs = []
        for c0, c1, c in r['refs']:
            if c > refx * max(best, 0.005):
                continue
            a, b = max(0, A.start - pad), min(n, A.stop + pad)
            c, d_ = max(0, c0 - pad), min(n, c1 + pad)
            _, path = librosa.sequence.dtw(X=C[:, a:b], Y=C[:, c:d_], metric='cosine')
            ref = np.full(b - a, np.nan)
            for p, q in path[::-1]:
                ref[p] = st(src[c + q: c + q + 1])[0]
            refs.append(ref[A.start - a:A.start - a + A.stop - A.start])
        ref = np.nanmedian(np.vstack(refs), axis=0) if len(refs) > 1 else refs[0]
        seg = st(src[A])
        low = ((ref - seg) >= 9) & ((ref - seg) <= 15)
        region = np.convolve(low.astype(float), np.ones(31) / 31, 'same') > 0.5
        k = 0
        while k < len(seg):
            if not region[k]:
                k += 1; continue
            e = k
            while e + 1 < len(seg) and region[e + 1]:
                e += 1
            if e - k + 1 >= 15 and np.median(back_rel[A.start + k:A.start + e + 1]) >= -BACK_DB:
                idx = A.start + k + np.flatnonzero(low[k:e + 1])
                f[idx] = src[idx] * 2
            k = e + 1
    raised = f > src * 1.5  # 一個音裡升了的超過三分之一 → 整個音都升
    j = 0
    while j < n:
        if src[j] <= 0:
            j += 1; continue
        e = j
        while e + 1 < n and src[e + 1] > 0 and abs(12 * np.log2(src[e + 1] / src[e])) < 0.7:
            e += 1
        if raised[j:e + 1].mean() > 1 / 3:
            f[j:e + 1] = src[j:e + 1] * 2
        j = e + 1
    return np.where(raw > 0, np.minimum(f, raw * 2), f)


def blip_rule(f, raw, back_rel, short=15, near=10):  # 前面修完還剩的短時掉八度（≤150 毫秒、比前後都低 9–15 半音）→ 升
    s = st(f)
    voiced = ~np.isnan(s)
    n = len(s)
    g = f.copy()

    def side(a, step):
        got, i = [], a
        while 0 <= i < n and len(got) < 5:
            if voiced[i]:
                got.append(s[i])
            elif not got and abs(i - a) >= near:
                break
            i += step
        return np.median(got) if len(got) == 5 else np.nan

    count, j = 0, 0
    while j < n:
        if not voiced[j]:
            j += 1; continue
        e = j
        while e + 1 < n and voiced[e + 1] and abs(s[e + 1] - s[e]) < 7:
            e += 1
        if e - j + 1 <= short:
            left, right = side(j - 1, -1), side(e + 1, 1)
            lower = np.min([left, right])
            d = lower - np.max(s[j:e + 1])
            if not np.isnan(d) and 9 <= lower - np.median(s[j:e + 1]) <= 15 and d >= 7 and np.median(back_rel[j:e + 1]) >= -BACK_DB:
                g[j:e + 1] = np.minimum(f[j:e + 1] * 2, np.where(raw[j:e + 1] > 0, raw[j:e + 1] * 2, f[j:e + 1] * 2))
                count += 1
        j = e + 1
    return g, count


def edge_rule(f, raw, gapf=3, edge=2.0):  # 升上去的一片跟旁邊沒升、原本連著的交界差不到 2 半音 → 這一升憑空造出八度跳，整片恢復
    f = f.copy()
    n = len(f)
    s = st(raw)
    raised = (raw > 0) & (f > raw * 1.5)
    count, j = 0, 0
    while j < n:
        if not raised[j]:
            j += 1; continue
        e = j
        while True:
            k = e + 1
            while k < n and raw[k] <= 0 and k - e <= gapf:
                k += 1
            if k < n and k - e <= gapf + 1 and raised[k]:
                e = k
            else:
                break
        broken = False
        for at, step in ((j, -1), (e, 1)):
            k = at + step
            while 0 <= k < n and raw[k] <= 0 and abs(k - at) <= gapf:
                k += step
            if 0 <= k < n and raw[k] > 0 and not raised[k] and abs(s[k] - s[at]) < edge:
                broken = True
        if broken:
            f[j:e + 1] = np.where(raised[j:e + 1], raw[j:e + 1], f[j:e + 1])
            count += 1
        j = e + 1
    return f, count


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry', required=True); ap.add_argument('--vocals', required=True); ap.add_argument('--back', required=True)
    ap.add_argument('--out', required=True); ap.add_argument('--raw-out', default='')
    a = ap.parse_args()
    dry = librosa.load(a.dry, sr=16000, mono=True)[0].astype(np.float32)
    raw = rmvpe_f0(dry)
    n = len(raw)
    vocals = librosa.load(a.vocals, sr=16000, mono=True)[0]
    back_rel = back_level(vocals, librosa.load(a.back, sr=16000, mono=True)[0], n)
    lead = low_is_lead(dry, raw)
    back_rel[lead] = -99.0
    C = librosa.feature.chroma_cqt(y=vocals, sr=16000, hop_length=160)
    C[:, C.sum(0) == 0] = 1 / 12
    win = window_rule(raw, back_rel)
    rep = repeat_rule(C, win, raw, find_repeats(C, raw), back_rel)
    blip, blips = blip_rule(rep, raw, back_rel)
    plan, undone = edge_rule(blip, raw)
    np.save(a.out, plan)
    if a.raw_out:
        np.save(a.raw_out, raw)
    up = lambda x: round(float(np.sum((raw > 0) & (x > raw * 1.5))) / 100, 2)
    print(json.dumps({'windowSec': up(win), 'repeatSec': round(up(rep) - up(win), 2), 'blips': blips, 'undone': undone, 'raisedSec': up(plan),
                      'lowLeadSec': round(float(lead.sum()) / 100, 2), 'voicedSec': round(float((raw > 0).sum()) / 100, 1)}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
