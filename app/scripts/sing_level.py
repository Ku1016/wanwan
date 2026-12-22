# -*- coding: utf-8 -*-

# 轉聲抓音高靠的是音量夠大的聲音——原唱輕聲唱的、很高的長音（乾聲只有 -30～-45 dB）抓不到音高，轉出來變成沒音高的氣聲或幾乎沒聲音
# （量到：〈I Really Want to Stay At Your House〉28.8 秒那個 417 Hz 的輕聲 1.5 秒全是氣聲；〈左手指月〉最後 937 Hz 的長音小了 17 dB）。
# 做法：200 毫秒一格的音量，比大聲處（90 百分位）小的地方放大到一樣大，最多放大 24 dB，比大聲處小 35 dB 以上的不動，放大倍數抹平 100 毫秒；

#   卻被放大 17 dB 讓她唱出來；改 35 dB，輕聲唱的大多在 35 dB 以內，那首比大聲處小 35～50 dB 又被放大的只有 2.3 秒）

# 聽過評估57 選 E：〈煎熬〉換氣一起放大時她轉出嗡嗡音調的 23 段，不放大剩 17 段）；
# 只給轉聲用（dry_lv.wav），原唱的大小聲在混音時照原本的乾聲對回來（sing_mix.py 的 follow）。
# 用法：cd D:\wanwan\sing\Applio && ..\venv\Scripts\python.exe sing_level.py <dry.wav> <dry_lv.wav>（要在 Applio 資料夾跑：抓音高用它的 RMVPE）
import os
import sys

import librosa
import numpy as np
import soundfile as sf
import torch
from scipy.ndimage import maximum_filter1d, uniform_filter1d

sys.path.insert(0, os.getcwd())
from rvc.lib.predictors.f0 import RMVPE  # noqa: E402

x, sr = sf.read(sys.argv[1], dtype='float32', always_2d=True)
x = x.mean(axis=1)
env = np.sqrt(np.maximum(uniform_filter1d(x.astype(np.float64) ** 2, int(0.2 * sr)), 0))
top = np.percentile(env, 90)
gain = np.where(env > top * 10 ** (-35 / 20),np.minimum(10 ** (24 / 20), top / np.maximum(env, 1e-9)), 1.0)
f0 = RMVPE('cuda:0' if torch.cuda.is_available() else 'cpu', high_register={'enabled': False}).get_f0(librosa.resample(x, orig_sr=sr, target_sr=16000), 0.03)
pitched = np.repeat((f0 > 0).astype(float), sr // 100)
pitched = np.pad(pitched, (0, max(0, len(x) - len(pitched))))[:len(x)]
w = uniform_filter1d(maximum_filter1d(pitched, 2 * int(0.05 * sr) + 1), int(0.01 * sr))  # 有音高的前後 50 毫秒也算，交界抹 10 毫秒
y = x * (uniform_filter1d(gain, int(0.1 * sr)) * w + (1 - w))
y = y * min(1.0, 0.95 / max(float(np.abs(y).max()), 1e-9))
sf.write(sys.argv[2], y.astype('float32'), sr, subtype='FLOAT')
print(f'ok 放大中位數 {20 * np.log10(np.median(gain)):.1f} dB、沒音高照原本大小的 {float((1 - w).mean()) * 100:.0f}%', flush=True)
