# -*- coding: utf-8 -*-
# 改寫自 luckui/dsh-singinglab。Copyright (c) 2026 luckui。MIT 授權全文見 docs/singinglab-license.md。


#     平均沙最低的；差不到 1 個百分點的算一樣好，選離原調最近的。表是照模型量的（評估64：Praat 諧噪比 < 10 dB 算沙），存在模型資料夾 hoarse-tables.json，
#     這個模型還沒量就用 fallback 那個模型的表（照實寫在結果裡）；比表低的音按第一格、比表高的按最後一格。

# 最後一行印 JSON：{ k, med, scores, table, tableNote, p5, p95, quality, broken }
# 用法：cd D:\wanwan\sing\Applio && ..\venv\Scripts\python.exe sing_key_sl.py <工作資料夾> <模型 .pth> <hoarse-tables.json> <fallback 模型名>
import json, os, sys
import numpy as np
import librosa

KEYS = range(-12, 20)  # 候選調，升降都試
EDGE = 5
NEAR = 0.01            # 跟最好的差不到 1 個百分點算一樣好，選離原調最近的
HOP = 1600             # 品質檢查：16 kHz 下 100 毫秒一格
MIN_SING_SHARE, MAX_LEAD_LOST, MIN_PITCH_COVER = 0.35, 0.6, 0.3


def table_for(model, tables_file, fallback):  # 這個模型的啞音表；回傳 (起始的 MIDI 音, 每個半音的沙比例陣列, 用的是哪個模型的表, 說明)
    tables = json.load(open(tables_file, encoding='utf-8'))
    name = os.path.splitext(os.path.basename(model))[0]
    use = name if name in tables else fallback
    t = tables[use]
    return t['from'], np.array(t['table'], dtype=float), use, '' if use == name else f'這個模型（{name}）還沒量啞音表，用 {use} 的'


def choose_key(f0, start, table):  # dsh-singinglab 的 choose_key；回傳 (調, 原唱中位音高 Hz, {調: 平均沙})
    sung = f0[f0 > 0]
    if not len(sung):
        return 0, 0.0, {}
    notes = 12 * np.log2(sung / 440) + 69
    lo, hi = np.percentile(notes, [EDGE, 100 - EDGE])
    notes = np.round(notes[(notes >= lo) & (notes <= hi)]).astype(int)
    scores = {k: float(table[np.clip(notes + k - start, 0, len(table) - 1)].mean()) for k in KEYS}
    best = min(scores.values())
    key = min((k for k in KEYS if scores[k] <= best + NEAR), key=abs)
    return key, float(np.median(sung)), scores


def level_db(path):  # 100 毫秒一格的音量 dB
    y = librosa.load(path, sr=16000, mono=True)[0]
    return 20 * np.log10(librosa.feature.rms(y=y, frame_length=HOP, hop_length=HOP)[0] + 1e-9)


def quality(d, f0):  # dsh-singinglab 的 quality.measure：人聲在唱的秒數、主唱被當和聲拆走的比例、乾聲測得到音高的比例
    mix, voc = level_db(os.path.join(d, 'src.wav')), level_db(os.path.join(d, 'vocals.wav'))
    n = min(len(mix), len(voc)); mix, voc = mix[:n], voc[:n]
    power = lambda x: 10 * np.log10(np.mean(10 ** (x / 10)))
    sing = voc > np.percentile(voc, 95) - 30
    out = {'voiceDb': round(float(power(voc) - power(mix)), 1), 'singingSec': round(float(sing.sum()) / 10, 1)}
    if os.path.exists(os.path.join(d, 'lead.wav')):
        lead = level_db(os.path.join(d, 'lead.wav'))[:n]
        out['leadLost'] = round(float(np.mean((lead - voc[:len(lead)])[sing[:len(lead)]] < -10)), 3)
    voiced = f0 > 0
    m = min(len(voiced) // 10, n)
    cover = voiced[:m * 10].reshape(m, 10).mean(1) > 0.5
    out['pitchCover'] = round(float(cover[sing[:m]].mean()), 3) if sing[:m].any() else 0.0
    return out


def verdict(q, duration):  # 學崩了就回一句白話的原因（交給她說），沒崩回 None
    share = q['singingSec'] / max(duration, 1)
    if share < MIN_SING_SHARE:
        return f'人聲和伴奏沒分開，分出來的人聲只佔整首的 {share:.0%}，學出來大部分是走樣的'
    if q.get('leadLost', 0) > MAX_LEAD_LOST:
        return '拆主唱時幾乎整首都被當成了和聲（多半是合唱或疊唱），沒有主唱可以學'
    if q.get('pitchCover', 1) < MIN_PITCH_COVER:
        return '乾聲裡大部分時候測不出音高（多半是合唱、喊叫或噪音太多），沒有音可以跟'
    return None


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    d, model, tables_file, fallback = sys.argv[1:5]
    plan = os.path.join(d, 'plan.npy')
    if os.path.exists(plan):
        f0 = np.load(plan)
    else:  # 修音高沒做成：自己測（跟修音高同一個 RMVPE）
        sys.path.insert(0, os.getcwd())
        from rvc.lib.predictors.f0 import RMVPE
        x = librosa.load(os.path.join(d, 'dry.wav'), sr=16000, mono=True)[0]
        s = np.quantile(np.abs(x), 0.999)
        f0 = RMVPE('cuda:0', high_register={'enabled': True, 'mode': 'true_pitch', 'f0_ceil': 1250.0}).get_f0(x / s if s > 0 else x, 0.03)
    start, table, used, note = table_for(model, tables_file, fallback)
    key, med, scores = choose_key(f0, start, table)
    sung = f0[f0 > 0]
    q = quality(d, f0)
    broken = verdict(q, librosa.get_duration(path=os.path.join(d, 'src.wav')))
    print(json.dumps({'k': key, 'med': round(med, 1), 'scores': {str(k): round(v, 3) for k, v in scores.items()}, 'table': used, 'tableNote': note,
                      'p5': round(float(np.percentile(sung, 5))) if len(sung) else 0, 'p95': round(float(np.percentile(sung, 95))) if len(sung) else 0,
                      'quality': q, 'broken': broken}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
