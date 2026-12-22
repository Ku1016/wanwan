# -*- coding: utf-8 -*-
# 唱歌面板（SPEC FR-30）第一步：Leap＋Big Beta 7 拆人聲／伴奏 → MSST 去混響一次（人聲會被拿掉的段落改左右聲道分開餵）→ anvuew BS karaoke 去和聲（留主唱）→ 併成單聲道 MSST 去混響兩次

#   原本是 評估37 的 G：拆人聲 → BS karaoke → anvuew MelBand 去混響一次）。

#   （Leap −117 dB、Big Beta 7 −43 dB，原曲 −14 dB）；換成 v6 訓練素材同一套 Leap＋Big Beta 7 平均（MSST 跑，overlap 4），

#   big_beta7.ckpt、big_beta7.yaml，從 D:\voice-data\examplevoice\rvc1\msst_models 複製）。
# MSST（ZFTurbo/Music-Source-Separation-Training，1f700c3）在 <唱歌資料夾>\msst，用這支程式同一個 Python（venv_sep 的 torch），
#   它缺的套件在 <唱歌資料夾>\msst_pkgs（PYTHONPATH），去混響的模型和設定在拆人聲模型資料夾（dereverb_bs_roformer_anvuew_sdr_22.5050.ckpt、dereverb_bs_anvuew_config.yaml）。

#   左右不一樣的人聲（副歌左右疊軌、中間沒有主唱）整個餵進去會被當混響拿掉（〈I Really Want to Stay At Your House〉副歌 −22 → −38 dB，
#   剩下的再被去和聲當和聲拿掉，三段副歌整段沒人聲）；左右聲道各當單聲道分開餵人聲留得住，但它幾乎不去混響（拿掉的只有 −59 dB，整個餵是 −31 dB）。
#   所以第一次兩種都跑：平常用整個餵的，只有整個餵會把人聲拿掉的段落換成分開餵的（那幾段等於沒去混響）；
#   去和聲之後的兩次先併成單聲道再餵（轉聲本來就只吃單聲道）；順序和模型不變。


# 輸出 vocals.wav（拆出的人聲）、inst.wav（伴奏）、vocals_dr.wav（人聲去混響一次）、lead.wav（去和聲的主唱）、backing.wav（被拿掉的和聲）、
# lead_dr1.wav（主唱去混響一次）、dry.wav（再去混響一次的乾人聲，轉聲用）；做過的跳過，檔都留著（舊流程做到一半的工作照舊接著做）。
# 用法：D:\wanwan\sing\venv_sep\Scripts\python.exe sing_sep.py <src.wav> <工作資料夾> <拆人聲模型資料夾>
import os
import shutil
import subprocess
import sys

import numpy as np
import soundfile as sf
from audio_separator.separator import Separator

src, d, models = sys.argv[1:4]
root = os.path.dirname(os.path.dirname(os.path.abspath(models)))  # 唱歌資料夾（models\sep 往上兩層）
f = lambda n: os.path.join(d, n)


def step(model, inp, pick):
    # 用一個模型拆一次；pick：{要的名字: 輸出檔名裡的標記}；回傳 {名字: 檔案路徑}
    s = Separator(model_file_dir=models, output_dir=d, output_format='WAV')
    s.load_model(model_filename=model)
    out = [o if os.path.isabs(o) else os.path.join(d, o) for o in s.separate(inp)]
    return {k: next(o for o in out if tag in os.path.basename(o)) for k, tag in pick.items()}


def wide(whole, apart, sr):


    h = sr // 2
    n = -(-len(whole) // h)
    lv = lambda y: np.sqrt((np.pad(y.mean(axis=1), (0, n * h - len(y))).reshape(n, h) ** 2).mean(axis=1))
    a, b = lv(whole), lv(apart)
    on = np.convolve((b > 10 ** (-50 / 20)) & (a < b * 10 ** (-6 / 20)), np.ones(3), 'same') > 0
    return np.interp(np.arange(len(whole)), (np.arange(n) + .5) * h, on.astype(float))


def msst(kind, config, ckpt, parts, sr, stem, what):
    # 用 MSST 跑一個模型：parts {名字: 兩聲道陣列} → {名字: 拆出來的 stem（兩聲道陣列）}（MSST 一次處理一個資料夾，輸出 <store>/<檔名>/<stem>.wav）；
    # 出錯丟錯（唱歌工作照實記沒唱成）
    tmp = f('_msst')
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(os.path.join(tmp, 'in'))
    for n, y in parts.items(): sf.write(os.path.join(tmp, 'in', n + '.wav'), y, sr, subtype='FLOAT')
    env = {**os.environ, 'PYTHONPATH': os.path.join(root, 'msst_pkgs')}
    r = subprocess.run([sys.executable, 'inference.py', '--model_type', kind, '--config_path', os.path.join(models, config),
                        '--start_check_point', os.path.join(models, ckpt),
                        '--input_folder', os.path.join(tmp, 'in'), '--store_dir', os.path.join(tmp, 'out'), '--pcm_type', 'FLOAT', '--disable_detailed_pbar'],
                       cwd=os.path.join(root, 'msst'), env=env, capture_output=True, text=True, encoding='utf-8', errors='replace')
    got = {n: os.path.join(tmp, 'out', n, stem + '.wav') for n in parts}
    if r.returncode != 0 or not all(os.path.exists(g) for g in got.values()):
        raise RuntimeError(f'MSST {what}沒做成：{(r.stderr or r.stdout).strip()[-300:]}')
    y = {n: sf.read(g, dtype='float32', always_2d=True)[0] for n, g in got.items()}
    shutil.rmtree(tmp, ignore_errors=True)
    return y


def dereverb(inp, out, how):

    # 'mono'：左右先併成一條再餵
    if os.path.exists(out): return
    x, sr = sf.read(inp, dtype='float32', always_2d=True)
    two = lambda y: np.stack([y, y], axis=1)
    parts = {'m': two(x.mean(axis=1))} if how == 'mono' else {'s': x, 'l': two(x[:, 0]), 'r': two(x[:, -1])}
    y = msst('bs_roformer', 'dereverb_bs_anvuew_config.yaml', 'dereverb_bs_roformer_anvuew_sdr_22.5050.ckpt', parts, sr, 'noreverb', '去混響')
    m = min(len(v) for v in y.values())
    if how == 'mono': res = two(y['m'][:m].mean(axis=1))
    else:
        whole, apart = y['s'][:m], np.stack([y['l'][:m].mean(axis=1), y['r'][:m].mean(axis=1)], axis=1)
        w = wide(whole, apart, sr)[:, None]
        res = whole * (1 - w) + apart * w
        print(f'去混響：{float(w.sum()) / sr:.0f} 秒改用左右分開餵的', flush=True)
    sf.write(out, res, sr, subtype='FLOAT')


if not os.path.exists(f('inst.wav')):
    # 拆人聲：Leap（BS-RoFormer）和 Big Beta 7（MelBand）各拆一次、2:1 平均（跟 MSST ensemble.py 的 avg_wave 同算法），伴奏＝原曲減人聲
    x, sr = sf.read(src, dtype='float32', always_2d=True)
    if x.shape[1] == 1: x = np.repeat(x, 2, axis=1)
    lp = msst('bs_roformer', 'bs_leap_voc_conf.yaml', 'bs_roformer_leap_voc.ckpt', {'s': x}, sr, 'vocals', '拆人聲（Leap）')['s']
    bb = msst('mel_band_roformer', 'big_beta7.yaml', 'big_beta7.ckpt', {'s': x}, sr, 'vocals', '拆人聲（Big Beta 7）')['s']
    m = min(len(x), len(lp), len(bb))
    voc = (2 * lp[:m] + bb[:m]) / 3
    sf.write(f('vocals.wav'), voc, sr, subtype='FLOAT')
    sf.write(f('inst.wav'), x[:m] - voc, sr, subtype='FLOAT')
if not os.path.exists(f('lead.wav')):
    dereverb(f('vocals.wav'), f('vocals_dr.wav'), 'stereo')
    r = step('bs_roformer_karaoke_anvuew.ckpt', f('vocals_dr.wav'), {'lead': '(Vocals)', 'back': '(Instrumental)'})
    os.replace(r['lead'], f('lead.wav'))
    os.replace(r['back'], f('backing.wav'))
if not os.path.exists(f('dry.wav')):
    dereverb(f('lead.wav'), f('lead_dr1.wav'), 'mono')
    dereverb(f('lead_dr1.wav'), f('dry.wav'), 'mono')
print('ok', flush=True)
