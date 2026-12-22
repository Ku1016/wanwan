

# 照官方 inference.py 的做法：16kHz 單聲道，只取最後 8 秒、不夠從前面補零，Whisper 的特徵（chunk_length=8），機率 > 0.5 算講完。
import base64
import io
import sys
import wave

import numpy as np
import onnxruntime as ort
from transformers import WhisperFeatureExtractor

SR = 16000
SECONDS = 8


def load(model_path):
    """開模型和特徵擷取器；回傳 (session, extractor)"""
    opts = ort.SessionOptions()
    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    opts.inter_op_num_threads = 1
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(model_path, sess_options=opts), WhisperFeatureExtractor(chunk_length=SECONDS)


def samples(wav_bytes):
    """WAV（16kHz 單聲道 16 位元）轉成 float32 陣列，只留最後 8 秒、不夠從前面補零；回傳陣列"""
    with wave.open(io.BytesIO(wav_bytes)) as w:
        if w.getframerate() != SR or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError(f'要 16kHz 單聲道 16 位元，收到 {w.getframerate()}Hz {w.getnchannels()} 聲道 {w.getsampwidth() * 8} 位元')
        a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    n = SR * SECONDS
    return a[-n:] if len(a) > n else np.pad(a, (n - len(a), 0))


def predict(session, extractor, audio):
    """講完的機率（0～1）；回傳 float"""
    f = extractor(audio, sampling_rate=SR, return_tensors='np', padding='max_length', max_length=SR * SECONDS, truncation=True, do_normalize=True)
    x = f.input_features.astype(np.float32)
    return float(np.asarray(session.run(None, {'input_features': x})[0]).reshape(-1)[0])


def main():
    session, extractor = load(sys.argv[1])
    print('ready', flush=True)
    for line in sys.stdin:
        rid, _, data = line.strip().partition(' ')
        if not rid:
            continue
        try:
            print(f'{rid} {predict(session, extractor, samples(base64.b64decode(data))):.4f}', flush=True)
        except Exception as e:  # 一句判斷不了不影響下一句
            print(f'{rid} err {type(e).__name__}: {str(e)[:120]}'.replace('\n', ' '), flush=True)


if __name__ == '__main__':
    main()
