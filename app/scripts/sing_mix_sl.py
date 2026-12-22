# -*- coding: utf-8 -*-
# 改寫自 luckui/dsh-singinglab。Copyright (c) 2026 luckui。MIT 授權全文見 docs/singinglab-license.md。
#   她轉了 k 個半音，伴奏和和聲只移不到一個八度的那部分、挑移得少的方向（+16 → +4、+9 → −3、−3 → −3；差整八度她照樣在調上），Rubber Band 移調；
#   她的人聲拉到 −16 LUFS，伴奏 ×0.6、和聲 ×0.4 疊上去，限幅 0.95；不加混響、不換原唱氣音、不對時（照它）

#   （輕聲的段落拉高、大聲的壓低，伴奏不動）。這裡先照舊流程 sing_mix.py 的 follow 跟著原唱大小聲（同一個資料夾的 dry.wav），再整首乘同一個倍數拉到 −16 LUFS
# 輸出 mix.wav（sing-job.js 再轉 song.mp3）；最後一行印 ok、伴奏移了幾個半音、她的人聲加了幾 dB、比原唱大聲的壓了幾秒
# 用法：python sing_mix_sl.py <她的人聲.wav> <inst.wav> <backing.wav> <轉調半音> <out.wav>（out.wav 那個資料夾要有 dry.wav）
import os
import re
import subprocess
import sys

import librosa
import numpy as np
import soundfile as sf
from scipy.ndimage import uniform_filter1d

voice, inst, back, k, out = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5]
d = os.path.dirname(out)
ik = (k + 6) % 12 - 6  # backing_shift


def shifted(path):  # 伴奏或和聲移 ik 個半音（Rubber Band）；不用移就原檔；回傳路徑
    if ik == 0 or not os.path.exists(path): return path
    o = os.path.join(d, f'{os.path.splitext(os.path.basename(path))[0]}_k{ik:+d}.wav')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-af', f'rubberband=pitch={2 ** (ik / 12):.6f}:pitchq=quality', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_f32le', o], check=True)
    return o


def loud_rms(x):  # 同 sing_mix.py：大聲那一半格子（50 毫秒一格）的 RMS
    f = x[:len(x) // 2205 * 2205].reshape(-1, 2205)
    r = np.sqrt((f ** 2).mean(axis=1))
    return float(np.sqrt((r[r >= np.median(r)] ** 2).mean()))


def follow(v, ref):  # 同 sing_mix.py：她不比原唱大 3 dB 以上（50 毫秒一格，超過的壓回去、抹平 20 毫秒，沒超過的不動）；回傳 (壓好的, 被壓超過 1 dB 的秒數)
    m = min(len(v), len(ref))
    e = lambda y: np.sqrt(np.maximum(uniform_filter1d(y[:m].astype(np.float64) ** 2, 2205), 0))
    g = uniform_filter1d(np.minimum(1.0, e(ref) * 10 ** (3 / 20) / np.maximum(e(v), 1e-9)), 882)
    v = v.copy()
    v[:m] *= g
    return v, float((g < 0.9).sum()) / 44100


def lufs(path):  # 整首的整合響度（ffmpeg loudnorm 只量不改）；量不到就照實停
    r = subprocess.run(['ffmpeg', '-hide_banner', '-i', path, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], capture_output=True, text=True, encoding='utf-8', errors='replace')
    m = re.search(r'"input_i" : "(-?[\d.]+)"', r.stderr)
    if not m: sys.exit(f'量不到她人聲的響度（轉出來的人聲可能是靜音）：{r.stderr.strip()[-200:]}')
    return float(m.group(1))


ref, _ = librosa.load(os.path.join(d, 'dry.wav'), sr=44100, mono=True)
v, _ = librosa.load(voice, sr=44100, mono=True)
v, soft = follow(v * (loud_rms(ref) / max(loud_rms(v), 1e-9)), ref)
lv = os.path.join(d, 'voice_follow.wav')
sf.write(lv, v, 44100, subtype='FLOAT')
g = -16 - lufs(lv)
ins = ['-i', lv, '-i', shifted(inst)]
graph = f'[0:a]volume={g:.2f}dB,aformat=channel_layouts=stereo[v];[1:a]volume=0.6[b];'
if os.path.exists(back):
    ins += ['-i', shifted(back)]
    graph += '[2:a]volume=0.4[h];[v][b][h]amix=inputs=3:duration=longest:normalize=0,alimiter=limit=0.95[m]'
else:
    graph += '[v][b]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[m]'
subprocess.run(['ffmpeg', '-v', 'error', '-y', *ins, '-filter_complex', graph, '-map', '[m]', '-ar', '44100', '-c:a', 'pcm_s16le', out], check=True)
print(f'ok 伴奏和和聲移 {ik:+d} 她的人聲 {g:+.1f} dB 比原唱大聲的壓了 {soft:.1f} 秒', flush=True)
