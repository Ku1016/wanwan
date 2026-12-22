# -*- coding: utf-8 -*-




# 怎麼認：半秒一格，和聲有不少聲音（比主唱小不到 10 dB、在人聲大聲處 30 dB 以內）的格子，中間斷不到 1 秒的接成一段，1 秒以上的段看是不是一個人在唱——



#   〈明天会更好〉結尾 60 人大合唱和聲自己 0.73（不併）。librosa 的 yin 分不開（吟唱會到 0.73）。




#   （去和聲把左右疊軌的主唱當和聲，她 107 秒沒聲音、原唱跟她一樣大 117 秒；整首給她以後兩個都是 0 秒）；唱過的其他 36 首併完都在 −0.4 dB 以內
#   （〈明天会更好〉併前 −8.5、〈疗愈我〉−7.2，併完 −0.4、0）。

# 併法：主唱 lead.wav ＋＝ 和聲×w、和聲 backing.wav ×＝(1−w)、乾人聲 dry.wav ＋＝ 和聲併成單聲道×w（w 在格子邊界漸變；

# 做過寫 solo.json，再跑不重做。用法：cd D:\wanwan\sing\Applio && ..\venv\Scripts\python.exe sing_solo.py <工作資料夾>；最後一行印 JSON
import json
import os
import sys

import librosa
import numpy as np
import soundfile as sf
import torch

sys.path.insert(0, os.getcwd())
from rvc.lib.predictors.f0 import RMVPE  # noqa: E402

H = 8000  # 16 kHz 的半秒


def harmonic(y, f0):

    S = np.abs(librosa.stft(y, n_fft=2048, hop_length=160)) ** 2
    fr = librosa.fft_frequencies(sr=16000, n_fft=2048)
    band = (fr > 50) & (fr < 4000)
    S, fr = S[band], fr[band]
    got = []
    for t in np.where(f0[:S.shape[1]] > 0)[0]:
        n = np.round(fr / f0[t])
        near = (n >= 1) & (np.abs(fr - n * f0[t]) < np.maximum(0.03 * n * f0[t], 12))
        tot = S[:, t].sum()
        if tot > 0: got.append(S[near, t].sum() / tot)
    return float(np.median(got)) if got else 0.0


def solo_windows(L, B, f0b, f0s):
    # L、B：16 kHz 單聲道的主唱、和聲；f0b、f0s：和聲、主唱＋和聲的 RMVPE 音高（10 毫秒一格）。
    # 回傳 (每半秒一格要不要併 0/1, [(起秒, 止秒, 合起來的泛音比例, 和聲自己的〔和聲沒大 6 dB 是 None〕)])
    k = min(len(L), len(B)) // H
    lv = lambda y: np.sqrt((y[:k * H].reshape(k, H) ** 2).mean(axis=1)) + 1e-9
    rl, rb = lv(L), lv(B)
    cand = np.where((rb > rl * 10 ** (-10 / 20)) & (rb > np.percentile(np.maximum(rl, rb), 95) * 10 ** (-30 / 20)))[0]
    S = L[:k * H] + B[:k * H]
    on, segs = np.zeros(k), []
    runs = []
    for c in cand:  # 斷不到 1 秒（2 格）的接起來
        if runs and c - runs[-1][1] <= 2: runs[-1][1] = c + 1
        else: runs.append([c, c + 1])
    for i, j in runs:
        if j - i < 2: continue
        rs = harmonic(S[i * H:j * H], f0s[i * 50:j * 50])
        rbh = harmonic(B[i * H:j * H], f0b[i * 50:j * 50]) if np.median(rb[i:j] / rl[i:j]) >= 2 else None
        segs.append((i / 2, j / 2, round(rs, 2), None if rbh is None else round(rbh, 2)))
        if rs >= 0.8 or (rbh is not None and rbh >= 0.75): on[i:j] = 1
    return on, segs


def whole_song(L, B, on):


    k = min(len(L), len(B), len(on) * H) // H
    w = np.repeat(on[:k], H)
    lv = lambda y: 20 * np.log10(np.sqrt((y[:k * H].reshape(k, H) ** 2).mean(axis=1)) + 1e-9)
    lV, lL = lv(L[:k * H] + B[:k * H]), lv(L[:k * H] + B[:k * H] * w)
    sing = lV > np.percentile(lV, 90) - 25
    share = float(np.median((lL - lV)[sing])) if sing.any() else 0.0
    return share < -6, round(share, 1)


def breath_windows(L, B, f0b, on):


    # 和聲有音高的不到一半、沒併給她；回傳每格 0/1
    k = min(len(L), len(B), len(on) * H) // H
    lv = lambda y: np.sqrt((y[:k * H].reshape(k, H) ** 2).mean(axis=1)) + 1e-9
    rl, rb = lv(L), lv(B)
    voiced = np.array([(f0b[i * 50:(i + 1) * 50] > 0).mean() if i * 50 < len(f0b) else 0.0 for i in range(k)])
    base = (rl < rb * 0.1) & (rb > np.percentile(np.maximum(rl, rb), 95) * 10 ** (-45 / 20)) & (on[:k] == 0)
    out = base & (voiced < 0.5)

    out[1:-1] |= base[1:-1] & out[:-2] & out[2:]
    return np.pad(out.astype(float), (0, len(on) - k))


def selftest():
    # 一個音（220 Hz 帶泛音）的比例要高、三個音疊在一起（220＋277＋330 Hz）要低
    t = np.arange(16000) / 16000
    tone = lambda f: sum(np.sin(2 * np.pi * f * n * t) / n for n in range(1, 12))
    one = harmonic(tone(220.0), np.full(101, 220.0))
    many = harmonic(tone(220.0) + tone(277.2) + tone(329.6), np.full(101, 220.0))
    assert one > 0.9 and many < 0.6, (one, many)
    # 3 秒：主唱幾乎空的、和聲一個人唱 → 整段併；和聲三個音疊在一起 → 不併
    t3 = np.arange(48000) / 16000
    tone3 = lambda f: sum(np.sin(2 * np.pi * f * n * t3) / n for n in range(1, 12)).astype(np.float32)
    quiet, f0 = tone3(220.0) * 1e-3, np.full(301, 220.0)
    assert solo_windows(quiet, tone3(220.0), f0, f0)[0].all()
    chord = tone3(220.0) + tone3(277.2) + tone3(329.6)
    assert not solo_windows(quiet, chord, f0, f0)[0].any()
    # 整首：主唱幾乎空的、和聲疊在一起沒併 → 整首給她；主唱好好的（和聲小 20 dB）→ 不動
    assert whole_song(quiet, chord, np.zeros(6))[0]
    assert not whole_song(tone3(220.0), tone3(330.0) * 0.1, np.zeros(6))[0]
    # 氣聲：主唱是空的、和聲是小聲沒音高的雜音（前 3 秒大聲的唱、後 3 秒 −35 dB 的氣聲）→ 只拿掉後面；有音高的不拿
    rng = np.random.default_rng(0)
    six = np.concatenate([tone3(220.0) * 0.5, (rng.standard_normal(48000) * 0.01).astype(np.float32)])
    f6 = np.concatenate([np.full(300, 220.0), np.zeros(301)])
    drop = breath_windows(np.zeros(96000, np.float32), six, f6, np.zeros(12))
    assert drop[:6].sum() == 0 and drop[6:].all(), drop
    assert not breath_windows(np.zeros(96000, np.float32), six, np.full(601, 220.0), np.zeros(12)).any()
    print('selftest ok', round(one, 2), round(many, 2))


if __name__ == '__main__':
    if sys.argv[1] == '--selftest':
        selftest()
        sys.exit(0)
    d = sys.argv[1]
    f = lambda n: os.path.join(d, n)
    if os.path.exists(f('solo.json')):
        print(open(f('solo.json'), encoding='utf-8').read().strip())
        sys.exit(0)
    lead, sr = sf.read(f('lead.wav'), dtype='float32', always_2d=True)
    back, _ = sf.read(f('backing.wav'), dtype='float32', always_2d=True)
    dry, _ = sf.read(f('dry.wav'), dtype='float32', always_2d=True)  # MSST 出來的乾人聲是兩條一樣的聲道
    m16 = lambda x: librosa.resample(x.mean(axis=1), orig_sr=sr, target_sr=16000)
    L, B = m16(lead), m16(back)
    rm = RMVPE('cuda:0' if torch.cuda.is_available() else 'cpu', high_register={'enabled': False})
    n16 = min(len(L), len(B))
    f0b = rm.get_f0(B, 0.03)
    on, segs = solo_windows(L, B, f0b, rm.get_f0(L[:n16] + B[:n16], 0.03))
    whole, share = whole_song(L, B, on)
    if whole: on = np.ones_like(on)  # 去和聲整首失敗：整個人聲給她
    drop = breath_windows(L, B, f0b, on)  # 主唱空的地方和聲只有小聲氣聲：不加回去
    sec, dsec = float(on.sum() / 2), float(drop.sum() / 2)
    out = json.dumps({'sec': sec, 'segs': segs, 'whole': whole, 'share': share, 'drop': dsec}, ensure_ascii=False)
    if sec > 0 or dsec > 0:
        n = min(len(lead), len(back), len(dry))
        at = lambda m: np.interp(np.arange(n), (np.arange(len(m)) + .5) * (sr // 2), m).astype(np.float32)  # 格子中間是 0/1，之間漸變
        w, wd = at(on), at(drop)
        b = back[:n] * w[:, None]
        for name, y in (('lead.wav', lead[:n] + b), ('backing.wav', (back[:n] - b) * (1 - wd)[:, None]), ('dry.wav', dry[:n] + b.mean(axis=1, keepdims=True))):
            sf.write(f('_' + name), y, sr, subtype='FLOAT')
    # 先寫記號再換檔：中途當掉頂多這次沒併，不會再跑一次併兩次
    open(f('solo.json'), 'w', encoding='utf-8').write(out)
    if sec > 0 or dsec > 0:
        for name in ('lead.wav', 'backing.wav', 'dry.wav'): os.replace(f('_' + name), f(name))
    print(out)
