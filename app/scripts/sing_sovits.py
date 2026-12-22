# -*- coding: utf-8 -*-
# 唱歌面板（SPEC FR-30）的 so-vits-svc 4.1 轉聲：照雲端渲染機的 sovits_infer.py（評估32、33 用的）——說話人 wanwan、rmvpe，
#   不用聚類／特徵檢索；切片 -40 dB、noice_scale 0.4 等照 inference_main.py 的預設；每 25 秒切一段、交叉淡入 1 秒（整段太長顯示卡會不夠）
# 用法：cd D:/wanwan/sing/so-vits-svc && ../venv_sv/Scripts/python.exe sing_sovits.py <G.pth> <config.json> <輸入 wav> <輸出 wav> <半音>
import sys

import soundfile as sf
import torch
import torchaudio


def load(path, *args, **kw):
    # torchaudio 2.9 起 load 要另裝 torchcodec（雲端是 torch 2.8 沒碰到）：so-vits 讀 wav 改用 soundfile，回傳一樣的（[聲道, 樣本] float32, 取樣率）
    x, sr = sf.read(path, dtype='float32', always_2d=True)
    return torch.from_numpy(x.T.copy()), sr


torchaudio.load = load
torchaudio.set_audio_backend = lambda *a, **k: None  # 2.9 拿掉了；so-vits 只拿它設成 soundfile，跟上面讀法一樣
sys.path.insert(0, '.')
from inference.infer_tool import Svc  # noqa: E402

G, CFG, SRC, DST, K = sys.argv[1:6]
svc = Svc(G, CFG, device='cuda', cluster_model_path='')
spk = next(iter(svc.spk2id.keys()))  # 她的模型只有一個說話人（wanwan）
audio = svc.slice_inference(raw_audio_path=SRC, spk=spk, tran=int(K), slice_db=-40, cluster_infer_ratio=0,
                            auto_predict_f0=False, noice_scale=0.4, f0_predictor='rmvpe',
                            clip_seconds=25, lg_num=1, lgr_num=0.75)
sf.write(DST, audio, svc.target_sample)
print('so-vits 轉好', round(len(audio) / svc.target_sample, 1), '秒', flush=True)
