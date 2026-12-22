



import json
import os
import sys

import numpy as np
import torch

sys.path.insert(0, os.getcwd())
from rvc.lib.predictors.f0 import RMVPE
from rvc.lib.utils import load_audio

HER_HI = 523.3
audio = load_audio(sys.argv[1], 16000)
f = RMVPE('cuda:0' if torch.cuda.is_available() else 'cpu', high_register={'enabled': False}).get_f0(audio, 0.03)
v = f[f > 0]
if len(v) < 50:
    print(json.dumps({'k': 0, 'note': '抓不到音高，不轉調', 'voiced': round(float((f > 0).mean() * 100), 1)}))
    sys.exit(0)
med = float(np.median(v))
hi = 440 * 2 ** (round(12 * np.log2(float(np.percentile(v, 95)) / 440)) / 12)



MALE_MED = 255.0


ALTO_MED = 300.0
male = med < MALE_MED
alto = not male and med < ALTO_MED


k = 9 if male else 1 if alto else 0


HER_LO = 247.0
pct = lambda m: round(float(m.mean() * 100), 1)

keys = {str(kk): [pct(v * 2 ** (kk / 12) > HER_HI), pct(v * 2 ** (kk / 12) < HER_LO)] for kk in sorted(set(range(k - 3, k + 4)) | {9}) if -12 <= kk <= 12}
win = 1000
hot = []
for i in range(0, len(f), win):
    seg = f[i:i + win]
    sv = seg[seg > 0] * 2 ** (k / 12)
    if len(sv) >= 100:
        out = float(((sv > HER_HI) | (sv < HER_LO)).mean())
        if out >= 0.3:
            hot.append([i // 100, min(len(f), i + win) // 100, round(out * 100), 'high' if (sv > HER_HI).sum() >= (sv < HER_LO).sum() else 'low'])
hot = sorted(hot, key=lambda h: -h[2])[:3]
st = 12 * np.log2(np.where(f > 0, f, 1))
both = (f[1:] > 0) & (f[:-1] > 0)
jumps = round(float((np.abs(np.diff(st))[both] > 9).sum() / (len(f) / 6000)), 1)


def phrases(f):



    on, runs, i = f > 0, [], 0
    while i < len(f):
        if not on[i]:
            i += 1
            continue
        j = last = i
        while j < len(f) and (on[j] or j - last < 5):
            if on[j]: last = j
            j += 1
        runs.append([i, last + 1])
        i = last + 1
    med = lambda a, b: float(np.median(f[a:b][f[a:b] > 0]))
    out = []
    for a, b in runs:
        if out and a - out[-1][1] < 30 and abs(12 * np.log2(med(a, b) / med(*out[-1]))) < 6: out[-1][1] = b
        else: out.append([a, b])
    return [[a / 100, b / 100, round(med(a, b), 1)] for a, b in out if b - a >= 50]





ph = phrases(f)
tot = sum(e - s for s, e, _ in ph) or 1
share = lambda keep: sum(e - s for s, e, m in ph if keep(m)) / tot
two = share(lambda m: m < 220) >= 0.15 and share(lambda m: m >= 260) >= 0.15


from sing_solo import harmonic
hs = [harmonic(audio[i * 8000:(i + 1) * 8000], f[i * 50:(i + 1) * 50]) for i in range(len(f) // 50) if (f[i * 50:(i + 1) * 50] > 0).mean() >= 0.5]
clean = round(float(np.median(hs)), 2) if hs else None
print(json.dumps({'k': k, 'male': bool(male), 'alto': bool(alto), 'med': round(med, 1), 'hi': round(hi, 1), 'voiced': round(float((f > 0).mean() * 100), 1),
                  'p5': round(float(np.percentile(v, 5))), 'p99': round(float(np.percentile(v, 99))), 'her': [HER_LO, HER_HI], 'keys': keys, 'hot': hot, 'jumps': jumps,
                  'clean': clean, **({'phrases': ph} if two else {})}))
