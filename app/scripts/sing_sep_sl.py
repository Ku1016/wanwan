# -*- coding: utf-8 -*-
# 改寫自 luckui/dsh-singinglab。Copyright (c) 2026 luckui。MIT 授權全文見 docs/singinglab-license.md。

#   ① 拆人聲：BS-RoFormer PolarFormer（ZFTurbo MSST 官方 v1.0.20）→ vocals.wav，伴奏 inst.wav＝原曲減人聲
#   ② 拆主唱：becruily 的 Mel-RoFormer karaoke 拆 vocals → lead.wav（主唱）、backing.wav（和聲）
#   ③ 去混響：anvuew 的 Mel-RoFormer 去混響拆 lead 一次 → dry.wav（轉聲用的乾聲）
# 舊配方（Leap＋Big Beta 7、去混響三次、sing_solo 併回主唱）在 sing_sep.py，job.json 沒寫 recipe 的工作照舊用它。
# MSST 和 sing_sep.py 同一套（<唱歌資料夾>\msst、msst_pkgs、這支程式同一個 Python）；模型和設定在拆人聲模型資料夾。做過的步驟跳過。
# 用法：D:\wanwan\sing\venv_sep\Scripts\python.exe sing_sep_sl.py <src.wav> <工作資料夾> <拆人聲模型資料夾>
import os
import shutil
import subprocess
import sys

import numpy as np
import soundfile as sf

src, d, models = sys.argv[1:4]
root = os.path.dirname(os.path.dirname(os.path.abspath(models)))  # 唱歌資料夾（models\sep 往上兩層）
f = lambda n: os.path.join(d, n)
SEP = ('bs_roformer', 'model_bs_polarformer_float16.yaml', 'model_bs_polarformer_float16.ckpt')
KARAOKE = ('mel_band_roformer', 'config_karaoke_becruily.yaml', 'mel_band_roformer_karaoke_becruily.ckpt')
DEREVERB = ('mel_band_roformer', 'dereverb_mel_band_roformer_anvuew.yaml', 'dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt')


def msst(model, inp, want, what):
    # 用 MSST 跑一個模型拆 inp；want {名字: [可能的 stem 名]}（跟 dsh-singinglab 的 pick 一樣照 stem 名找）；回傳 {名字: 兩聲道陣列}，取樣率；出錯丟錯
    kind, config, ckpt = model
    tmp = f('_msst')
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(os.path.join(tmp, 'in'))
    x, sr = sf.read(inp, dtype='float32', always_2d=True)
    if x.shape[1] == 1: x = np.repeat(x, 2, axis=1)
    sf.write(os.path.join(tmp, 'in', 'a.wav'), x, sr, subtype='FLOAT')
    env = {**os.environ, 'PYTHONPATH': os.path.join(root, 'msst_pkgs')}
    r = subprocess.run([sys.executable, 'inference.py', '--model_type', kind, '--config_path', os.path.join(models, config),
                        '--start_check_point', os.path.join(models, ckpt), '--input_folder', os.path.join(tmp, 'in'), '--store_dir', os.path.join(tmp, 'out'),
                        '--pcm_type', 'FLOAT', '--disable_detailed_pbar'],
                       cwd=os.path.join(root, 'msst'), env=env, capture_output=True, text=True, encoding='utf-8', errors='replace')
    found = {}
    for dirpath, _, files in os.walk(os.path.join(tmp, 'out')):
        for n in files:
            if n.lower().endswith('.wav'): found[os.path.splitext(n)[0].lower()] = os.path.join(dirpath, n)
    got = {k: next((found[s] for s in names if s in found), None) for k, names in want.items()}
    if r.returncode != 0 or not all(got.values()):
        raise RuntimeError(f'MSST {what}沒做成（拆出來的是 {sorted(found)}）：{(r.stderr or r.stdout).strip()[-300:]}')
    y = {k: sf.read(g, dtype='float32', always_2d=True)[0] for k, g in got.items()}
    shutil.rmtree(tmp, ignore_errors=True)
    return y, sr


if not os.path.exists(f('inst.wav')):
    x, sr = sf.read(src, dtype='float32', always_2d=True)
    if x.shape[1] == 1: x = np.repeat(x, 2, axis=1)
    y, _ = msst(SEP, src, {'voc': ['vocals']}, '拆人聲（PolarFormer）')
    m = min(len(x), len(y['voc']))
    sf.write(f('vocals.wav'), y['voc'][:m], sr, subtype='FLOAT')
    sf.write(f('inst.wav'), x[:m] - y['voc'][:m], sr, subtype='FLOAT')
if not os.path.exists(f('lead.wav')):
    y, sr = msst(KARAOKE, f('vocals.wav'), {'lead': ['vocals'], 'back': ['instrumental', 'other']}, '拆主唱（becruily）')
    sf.write(f('backing.wav'), y['back'], sr, subtype='FLOAT')
    sf.write(f('lead.wav'), y['lead'], sr, subtype='FLOAT')
if not os.path.exists(f('dry.wav')):
    y, sr = msst(DEREVERB, f('lead.wav'), {'dry': ['noreverb']}, '去混響（Mel anvuew）')
    sf.write(f('dry.wav'), y['dry'], sr, subtype='FLOAT')
print('ok', flush=True)
