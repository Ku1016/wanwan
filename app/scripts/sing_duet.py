









import json
import os
import sys

import numpy as np

SIM_MAX = 0.56
CAMPP = os.environ.get('CAMPP_DIR', os.path.expanduser('~/.cache/modelscope/models/iic--speech_campplus_sv_zh-cn_16k-common/snapshots/master'))


def decide(ph, es):

    nz = lambda v: v / np.linalg.norm(v)
    lo = [e for (_, _, m), e in zip(ph, es) if m < 220]
    hi = [e for (_, _, m), e in zip(ph, es) if m >= 260]
    if not lo or not hi: return {'duet': False, 'sim': None}
    cl, ch = nz(np.mean(lo, 0)), nz(np.mean(hi, 0))
    sim = round(float(cl @ ch), 3)
    if sim >= SIM_MAX: return {'duet': False, 'sim': sim}
    male = [(e @ cl - e @ ch >= 0.1) if abs(e @ cl - e @ ch) >= 0.1 else m < 240 for (_, _, m), e in zip(ph, es)]
    fem = [(s, e, m) for (s, e, m), x in zip(ph, male) if not x]
    durs = [e - s for s, e, _ in fem]
    fm = float(np.median(np.repeat([m for _, _, m in fem], np.maximum(1, np.round(np.array(durs) * 10).astype(int))))) if fem else 0.0
    k = 1 if 255 <= fm < 300 else 0
    tot = sum(e - s for s, e, _ in ph) or 1
    return {'duet': True, 'sim': sim, 'k': k, 'kMale': k + 12, 'femaleMed': round(fm, 1),
            'maleShare': round(sum(e - s for (s, e, _), x in zip(ph, male) if x) / tot * 100),
            'parts': [[s, e, k + 12 if x else k] for (s, e, _), x in zip(ph, male)]}


def selftest():

    a, b = np.eye(4)[0], np.eye(4)[1]
    ph = [[0, 2, 170], [2, 4, 180], [4, 6, 330], [6, 8, 350], [8, 9, 250]]
    r = decide(ph, [a, a, b, b, a])
    assert r['duet'] and r['k'] == 0 and [p[2] for p in r['parts']] == [12, 12, 0, 0, 12], r
    assert not decide(ph, [a] * 5)['duet']
    print('selftest ok')


if __name__ == '__main__':
    if sys.argv[1] == '--selftest':
        selftest()
        sys.exit(0)
    import librosa
    from funasr import AutoModel
    ph = json.load(open(sys.argv[2], encoding='utf-8'))
    sv = AutoModel(model=CAMPP, device='cpu', disable_update=True, disable_pbar=True, log_level='ERROR')
    y, _ = librosa.load(sys.argv[1], sr=16000, mono=True)

    def emb(z):
        e = sv.generate(input=z.astype(np.float32))[0]['spk_embedding']
        e = np.asarray(e.cpu() if hasattr(e, 'cpu') else e).reshape(-1)
        return e / np.linalg.norm(e)
    print(json.dumps(decide(ph, [emb(y[int(s * 16000):int(e * 16000)]) for s, e, _ in ph]), ensure_ascii=False))
