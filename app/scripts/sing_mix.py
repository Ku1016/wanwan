# -*- coding: utf-8 -*-
# 唱歌面板（SPEC FR-30）混音（照雲端 render_mix.py）：只把主唱換成她，原曲其他的原封不動加回去

# 其他的（rest.wav）＝伴奏＋被去和聲拿掉的和聲＋去混響拿掉的裡面和聲那一份（主唱那一份換成她自己的混響）；人聲轉 k 個半音時它用 rubberband 跟著轉（±9 以上少轉一個八度：+9 轉 -3、±12 不轉）。
# 轉好的人聲先做句間靜音＋輕度降噪（voice_clean.wav），對回原唱的時間（原曲的時間不動），音量對齊原唱乾聲（只看有在唱的那一半），
# 再跟著原唱的大小聲（不比原唱大 3 dB 以上，follow），原唱的氣音段（換氣、氣聲尾音）換回原唱的（breaths），

# 整首乘一個倍數讓其他的＋原唱不削頂，她的人聲超過的尖峰只在那幾毫秒壓下來（limit）；寫 44.1 kHz 雙聲道 wav，長度跟原曲一樣。
# 用法：cd D:\wanwan\sing\Applio && ..\venv\Scripts\python.exe sing_mix.py <dry.wav> <voice.wav> <inst.wav> <半音> <out.wav>（要在 Applio 資料夾跑：抓音高用它的 RMVPE）
import os
import subprocess
import sys

import librosa
import numpy as np
import soundfile as sf
import torch
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import fftconvolve

sys.path.insert(0, os.getcwd())
from rvc.lib.predictors.f0 import RMVPE  # noqa: E402
from sing_solo import harmonic  # noqa: E402  能量落在同一個音高泛音上的比例（跟 sing_solo.py 同一個）

dry, voice, inst, k, out = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5]
semis = k  # 轉幾個半音（breaths 判斷笑聲、效果音用；函式裡的 k 是別的東西）
d = os.path.dirname(out)  # 工作資料夾


def loud_rms(x):
    # 大聲那一半格子（50 毫秒一格）的 RMS
    f = x[:len(x) // 2205 * 2205].reshape(-1, 2205)
    r = np.sqrt((f ** 2).mean(axis=1))
    return float(np.sqrt((r[r >= np.median(r)] ** 2).mean()))


def clean(v, ref, d):
    # 原唱乾聲沒聲音的地方轉出來的也靜音（比大聲處小 45 dB 以下，前後留 80 毫秒、20 毫秒淡入淡出），再 ffmpeg afftdn 輕度降噪

    h = 441
    m = min(len(v), len(ref))
    r = np.sqrt(np.convolve(ref[:m] ** 2, np.ones(h) / h, 'same'))[::h]
    on = np.convolve((r > np.percentile(r, 90) * 10 ** (-45 / 20)).astype(float), np.ones(17), 'same') > 0
    g = np.interp(np.arange(m), np.arange(len(on)) * h, np.convolve(on.astype(float), np.ones(2) / 2, 'same'))
    gate, cleaned = os.path.join(d, 'voice_gate.wav'), os.path.join(d, 'voice_clean.wav')
    sf.write(gate, v[:m] * g, 44100)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', gate, '-af', 'afftdn=nr=12:nf=-50:tn=1', cleaned], check=True)
    return sf.read(cleaned, dtype='float32')[0]


def rest_of_song(ref):
    # 主唱以外原曲裡的東西：伴奏＋被去和聲拿掉的和聲（backing）＋第一次去混響拿掉的（vocals − vocals_dr）裡和聲那一份。

    # 第一次去混響拿掉的是主唱和和聲一起的，照每半秒主唱佔人聲能量的比例分；後兩次拿掉的（lead 併單聲道 − 乾人聲 ref）全是主唱的。
    # 主唱左右不一樣的那部分（lead 減掉它併成的單聲道）是原唱的主唱，不加。這幾個檔不齊（舊流程做的工作）就只有伴奏。
    # 回傳 (其他的 (取樣數, 2), 原唱主唱被拿掉的混響〔單聲道，量她的混響用；檔不齊是 None〕)
    rd = lambda n: sf.read(os.path.join(os.path.dirname(dry), n + '.wav'), dtype='float32', always_2d=True)[0]
    acc = sf.read(inst, dtype='float32', always_2d=True)[0]
    try:
        back, voc, vdr, lead = (rd(n) for n in ('backing', 'vocals', 'vocals_dr', 'lead'))
    except (OSError, RuntimeError):
        return acc, None
    n = min(len(acc), len(back), len(voc), len(vdr), len(lead), len(ref))
    late = lead[:n].mean(axis=1) - ref[:n]
    h = 22050
    k = -(-n // h)
    en = lambda y: (np.pad(y.mean(axis=1), (0, k * h - n)).reshape(k, h).astype(np.float64) ** 2).mean(axis=1) + 1e-12
    el, eb = en(lead[:n]), en(back[:n])
    share = uniform_filter1d(np.interp(np.arange(n), (np.arange(k) + .5) * h, el / (el + eb)), h).astype(np.float32)
    early = voc[:n] - vdr[:n]
    return acc[:n] + back[:n] + early * (1 - share[:, None]), early.mean(axis=1) * share + late


def lags(v, ref, win=20):
    # 她的人聲比原唱乾聲晚幾毫秒：每 win 秒一段，約 1 毫秒一格的音量起伏，±80 毫秒內找最像的位移；
    # 回傳 [(那段中間的秒數, 晚幾毫秒)]（負的是早；沒什麼在唱的段不量）
    h = 44
    e = lambda z: np.sqrt((z[:len(z) // h * h].reshape(-1, h) ** 2).mean(axis=1))
    n = min(len(v), len(ref))
    a, b = e(ref[:n]), e(v[:n])
    w, floor, got = win * 44100 // h, np.percentile(a, 90) * 10 ** (-30 / 20), []
    for i in range(0, len(a) - w + 1, w):
        x, y = a[i:i + w], b[i:i + w]
        if (x > floor).mean() < 0.2: continue
        x, y = x - x.mean(), y - y.mean()
        c = [float((x[max(0, -l):len(x) - max(0, l)] * y[max(0, l):len(y) - max(0, -l)]).sum()) for l in range(-80, 81)]
        got.append(((i + w / 2) * h / 44100, (int(np.argmax(c)) - 80) * h / 44.1))
    return got


def align(v, ref):
    # 把她的人聲對回原唱的時間（量到：轉聲出來的越唱越早，一首差 30～60 毫秒；降噪又讓整條晚約 25 毫秒）：
    # 每 20 秒量一次差幾毫秒、配一條直線（離太遠的點不算）、照它把人聲拉回去；量不到或量出來不合理就不動。回傳 (對好的人聲, 給紀錄看的一句)
    pts = np.array(lags(v, ref))
    if len(pts) < 3: return v, '對時：能量的段不到三段，沒動'
    t, ms = pts.T
    b, a = np.polyfit(t, ms, 1)
    ok = np.abs(ms - (a + b * t)) < 15
    if ok.sum() >= 3: b, a = np.polyfit(t[ok], ms[ok], 1)
    end = a + b * len(ref) / 44100
    if max(abs(a), abs(end)) > 150: return v, f'對時：量到開頭 {a:+.0f}、結尾 {end:+.0f} 毫秒，不合理，沒動'
    # 她在 t 秒的聲音是原唱 t − (a + b·t) 毫秒的 → 對好的(t) = v((1 + b/1000)·t + a/1000)
    r = 1 + b / 1000
    u = librosa.resample(v, orig_sr=44100 * r, target_sr=44100)
    s = int(round(a / 1000 / r * 44100))
    u = u[s:] if s > 0 else np.concatenate([np.zeros(-s, dtype=u.dtype), u])
    left = lags(u, ref)
    return u, f'對時：原本開頭 {a:+.0f}、結尾 {end:+.0f} 毫秒（正的是晚），對完最多差 {max((abs(m) for _, m in left), default=0):.0f} 毫秒'


def follow(v, ref):
    # 她不比原唱大 3 dB 以上（量到：原唱輕輕收掉的氣聲尾音她用實聲唱出來、大 17 dB，輕聲的段落普遍大 8～10 dB）：
    # 50 毫秒一格的音量，超過的壓回去、抹平 20 毫秒，沒超過的不動；回傳 (壓好的, 被壓超過 1 dB 的秒數)
    m = min(len(v), len(ref))
    e = lambda y: np.sqrt(np.maximum(uniform_filter1d(y[:m].astype(np.float64) ** 2, 2205), 0))
    g = uniform_filter1d(np.minimum(1.0, e(ref) * 10 ** (3 / 20) / np.maximum(e(v), 1e-9)), 882)
    v = v.copy()
    v[:m] *= g
    return v, float((g < 0.9).sum()) / 44100


def breaths(v, ref):
    # 原唱的氣音段（有聲音、抓不到音高、連續 200 毫秒以上〔句間的換氣 60 毫秒以上，見下面〕、平均比大聲處小 15 dB 以上：換氣、氣聲尾音）直接用原唱的，不用轉出來的，
    # 前後 20 毫秒交叉；回傳 (換好的, 段數, 秒數)


    m = min(len(v), len(ref))
    y = librosa.resample(ref[:m], orig_sr=44100, target_sr=16000)
    f0 = RMVPE('cuda:0' if torch.cuda.is_available() else 'cpu', high_register={'enabled': True, 'mode': 'true_pitch', 'f0_ceil': 1250}).get_f0(y, 0.03)  # 10 毫秒一格
    ld = 20 * np.log10(librosa.feature.rms(y=y, frame_length=1024, hop_length=160)[0] + 1e-9)
    n = min(len(f0), len(ld))
    ld, pitched = ld[:n], f0[:n] > 0
    top = np.percentile(ld, 90)


    air, w, i, cnt = (ld > top - 45) & ~pitched, np.zeros(len(ld)), 0, 0
    while i < len(air):
        j = i
        while j < len(air) and air[j]: j += 1
        quiet = j > i and ld[i:j].mean() < top - 15
        if quiet and (j - i >= 20 or (j - i >= 6 and not (pitched[max(0, i - 3):i].any() and pitched[j:j + 3].any()))): w[i:j], cnt = 1, cnt + 1
        i = max(j, i + 1)



    fx = 0
    for k in range(n // 50):
        fr = f0[k * 50:(k + 1) * 50]
        if (fr > 0).mean() >= 0.3 and np.median(fr[fr > 0]) * 2 ** (semis / 12) >= 640 and harmonic(y[k * 8000:(k + 1) * 8000], fr) < 0.8:  # 轉調以後她要唱的音
            w[k * 50:(k + 1) * 50], fx = 1, fx + 1
    ww = uniform_filter1d(np.interp(np.arange(m), np.arange(len(w)) * 441.0, w), 882)
    v = v.copy()
    v[:m] = v[:m] * (1 - ww) + ref[:m] * ww
    return v, cnt, float(w.sum()) / 100, fx / 2


def room(ref, wet, sec=1.5, N=1 << 17):
    # 這首歌的混響長什麼樣：從（乾聲 → 被去混響拿掉的）配一條最像的脈衝響應（3 秒一格、重疊一半，交叉頻譜平均），只留前 sec 秒、尾巴淡出；回傳 1 維陣列
    win = np.hanning(N)
    num, den = np.zeros(N // 2 + 1, complex), np.zeros(N // 2 + 1)
    for i in range(0, len(ref) - N + 1, N // 2):
        D, W = np.fft.rfft(ref[i:i + N] * win), np.fft.rfft(wet[i:i + N] * win)
        num += W * np.conj(D)
        den += np.abs(D) ** 2
    ir = np.fft.irfft(num / (den + 1e-3 * den.max()))[:int(sec * 44100)]
    return ir * np.linspace(1, 0, len(ir)) ** 0.5


WET_SCALE = 0.5  # 她的混響是原唱那個比例的幾倍（0.5＝小 6 dB）


def her_wet(v, ref, wet):


    m = min(len(v), len(ref), len(wet))
    h = 22050
    k = m // h
    if k < 8: return np.zeros(m, np.float32), 0.0  # 不到 4 秒的不加
    lv = lambda y: np.sqrt((y[:k * h].reshape(k, h).astype(np.float64) ** 2).mean(axis=1)) + 1e-9
    d = lv(ref)
    on = d > np.percentile(d, 90) * 10 ** (-25 / 20)
    target = np.median((lv(wet) / d)[on])
    synth = fftconvolve(v[:m], room(ref[:m], wet[:m]))[:m]

    target *= WET_SCALE
    return (synth * (target / np.median((lv(synth) / d)[on]))).astype(np.float32), float(-20 * np.log10(target))


def limit(x, top=0.95, win=441):
    # 尖峰限幅：只有會超過 top 的地方把音量壓下來（看前後各 10 毫秒裡最大的峰，再抹平 10 毫秒），其他地方原封不動；
    # 回傳 (壓好的, 被壓到的秒數)。和聲、混響加回去以後她的人聲的尖峰常常超過 1，直接削掉一首會削幾千個取樣
    peak = maximum_filter1d(np.abs(x).max(axis=1), 2 * win + 1)
    gain = uniform_filter1d(np.minimum(1.0, top / np.maximum(peak, 1e-9)), win)
    return x * gain[:, None], float((gain < 0.999).sum()) / 44100



ik = k - 12 if k >= 9 else k + 12 if k <= -9 else k
ref, _ = librosa.load(dry, sr=44100, mono=True)
acc, wet = rest_of_song(ref)
sf.write(os.path.join(d, 'rest.wav'), acc, 44100, subtype='FLOAT')
if ik != 0:
    shifted = os.path.join(d, f'rest_k{ik:+d}.wav')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', os.path.join(d, 'rest.wav'), '-af', f'rubberband=pitch={2 ** (ik / 12):.6f}:pitchq=quality',
                    '-ar', '44100', '-ac', '2', '-c:a', 'pcm_f32le', shifted], check=True)
    acc = sf.read(shifted, dtype='float32', always_2d=True)[0]
v, _ = librosa.load(voice, sr=44100, mono=True)
v, timing = align(clean(v, ref, d), ref)
m = min(len(ref), len(acc))
v = v * (loud_rms(ref) / max(loud_rms(v), 1e-9))

v, soft = follow(v, ref)
v, nb, sb, fxs = breaths(v, ref)
tail, wetdb = her_wet(v, ref, wet) if wet is not None else (np.zeros(0, np.float32), 0.0)
v[:len(tail)] += tail
v = np.pad(v, (0, max(0, len(acc) - len(v))))[:len(acc)]  # 長度照原曲，人聲短的補靜音
g = min(1.0, 0.95 / max(float(np.abs(acc[:m] + ref[:m, None]).max()), 1e-9))  # 只看原唱：連她的人聲的尖峰也算進去，整首會小聲好幾 dB（試過）
mix, held = limit((acc + v[:, None]) * g)
assert float(np.abs(mix).max()) < 0.97, '限幅後還超過'
sf.write(out, mix, 44100)
print(f'ok 倍數 {g:.2f} 尖峰壓了 {held:.1f} 秒 比原唱大聲的壓了 {soft:.1f} 秒 氣音 {nb} 段 {sb:.1f} 秒用原唱的（其中笑聲、效果音 {fxs:.1f} 秒） 她的混響比聲音小 {wetdb:.1f} dB（原唱的減半） {timing}', flush=True)
