# -*- coding: utf-8 -*-
"""語音伺服器。使用前請配置自己的模型和參考音檔。"""
import asyncio, hashlib, io, json, os, random, sys, threading, time, wave
from urllib.parse import quote

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
sys.path[:0] = ["/mnt/d/CosyVoice/src", "/mnt/d/CosyVoice/src/third_party/Matcha-TTS"]
os.environ.setdefault("CUDA_HOME", "/opt/fake-cuda")  # deepspeed 一載入就要讀 CUDA 版本（見 D:\CosyVoice\wsl-ds.sh）

import importlib.util  # noqa: E402
if importlib.util.find_spec("zhconv") is None:
    # zhconv 沿用 Windows 語音環境已經裝好的（不另外下載）：只載這一個套件，不能把整個 site-packages 加進路徑（會借到 Python 3.12 的套件）
    _zh = "/mnt/d/samplevoice-rvc/venvs/voxrvc/Lib/site-packages/zhconv"
    _spec = importlib.util.spec_from_file_location("zhconv", f"{_zh}/__init__.py", submodule_search_locations=[_zh])
    sys.modules["zhconv"] = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(sys.modules["zhconv"])

import numpy as np  # noqa: E402
from speech_text import speech_text  # noqa: E402
from cosy_startup import cache_options  # noqa: E402

MODEL = os.environ.get("CV_MODEL", "/opt/models/Fun-CosyVoice3-examplevoice7")

# 換回沒處理的：CV_REF=/mnt/d/voice-data/examplevoice/ref-clean/clean2.wav；只去殘響的：…/clean2_dereverb.wav


REF_WAV = os.environ.get("CV_REF", "/mnt/d/voice-data/examplevoice/ref-clean/clean2_vocal_dereverb.wav")  # 換回 R2：CV_REF=/mnt/d/voice-data/examplevoice/gsv2/clips/cal_part02_vocals_wav_10_0023.wav




TONES = {
    "平靜": "请用自然的语速说话。",
    "開心": "请用开心的语气、自然的语速说话。",
    "溫柔": "请用温柔的语气、自然的语速说话。",
    "撒嬌": "请用撒娇的语气、自然的语速说话。",
    "低落": "请用有点低落的语气、自然的语速说话。",
    "疲倦": "请用有点疲惫的语气、自然的语速说话。",
    "生氣": "请用有点生气的语气、自然的语速说话。",
}
INSTRUCT = f"You are a helpful assistant. {TONES['平靜']}<|endofprompt|>"

TEXT_TONE = [(r"哈哈|嘿嘿|嘻嘻|耶[！!]|太好了|好耶", "開心"), (r"唉|哎|好累|好睏|好困|睏了|困了|累了", "疲倦"),
             (r"哼|笨蛋|討厭啦|讨厌啦|才不要|人家", "撒嬌"), (r"難過|难过|傷心|伤心|想哭|對不起|对不起", "低落"),
             (r"氣死|气死|煩死|烦死|閉嘴|闭嘴", "生氣")]


def tone_of(text):
    """這句用什麼語氣：有明顯線索就照線索，沒有就平靜；回傳 TONES 的鍵"""
    import re
    for pat, tone in TEXT_TONE:
        if re.search(pat, text):
            return tone
    return "平靜"



REFS_FILE = os.environ.get("CV_REFS", os.path.join(ROOT, "refs.json"))


def load_refs(path=REFS_FILE):
    """讀參考音標註檔；回傳 [{file, name, tone, weight, clean, note}]（讀不到、格式不對回 []，就只用預設那句參考音）"""
    try:
        with open(path, encoding="utf-8") as f:
            rows = json.load(f).get("refs", [])
        return [{"file": str(r["file"]), "name": os.path.basename(str(r["file"])), "tone": str(r.get("tone", "")), "weight": max(0.0, float(r.get("weight", 1))),
                 "clean": r.get("clean") is True, "note": str(r.get("note", ""))} for r in rows if r.get("file")]
    except Exception as e:
        print(f"參考音標註讀不到（{e}），只用預設的參考音", flush=True)
        return []


def pick_ref(refs, tone, want="", rng=random):
    """這句用哪個參考音：指定了檔名（試聽網頁）就用那個（還沒確認乾淨的也可以，那是給主人聽的）；
    否則從標了這個語氣、主人確認過乾淨的裡面照比重隨機挑；沒有就回 None（用預設那句參考音＋文字指令）"""
    if want:
        return next((r for r in refs if r["name"] == want), None)
    pool = [r for r in refs if r["clean"] and r["tone"] == tone and r["weight"] > 0]
    return rng.choices(pool, weights=[r["weight"] for r in pool])[0] if pool else None


PORT = int(os.environ.get("CV_PORT", "7863"))

# 定 2000 格＝40 秒（含 6 秒參考聲音）：一段最多 80 個字，她講得慢（每秒 2.5 字）也在 34 秒內。換回原本的：CV_TRT_MAX=3000
TRT_MAX = int(os.environ.get("CV_TRT_MAX", "2000"))  # 音色模組的加速引擎一次最多幾格（50 格＝1 秒，含參考聲音）；CosyVoice 原本是 3000

TEXT_MAX = 1500
TOP_DB, KEEP_S, FADE_S, HOP_S = 30.0, 0.05, 0.08, 0.01  # 收尾：比整句最大音量低 30 dB 之後留 50 ms、80 ms 淡出
HOLD_S = 0.4




HUM_FR_S, HUM_HZ, HUM_SHARE, HUM_MIN_S, HUM_KEEP_S, HUM_FADE_S = 0.02, 300, 0.95, 0.1, 0.08, 0.06

# 她的 llm 學了直播的慢節奏，開頭常空 0.8 秒、逗號停 0.35–0.8 秒，偶爾整句字都拖長。



# 句中帶一點底噪的停頓也不再縮。改回低 35 dB 算停頓；停頓裡有換氣那種聲音（低 35～50 dB）就留長一點（BREATH_MAX_S），接起來的地方交叉淡化，不再硬接
BREATH_DB, BREATH_MAX_S, XFADE_S = 50.0, 0.45, 0.008
LEAD_DB = 25.0
QUIET_DB, LEAD_S, GAP_MAX_S = 35.0, 0.05, 0.25  # 比最大音量低 35 dB 算沒聲音；開頭留 0.05 秒、句中停頓最多 0.25 秒
SLOW_RATE, SPEAK_TRIES = 3.0, 3


NEXT_S = 0.5


def loud_db(x, sr):
    """每 10 ms 一格的音量（dB）；回傳 np.ndarray"""
    hop = int(sr * HOP_S)
    n = len(x) // hop
    if n == 0:
        return np.zeros(0)
    return 20 * np.log10(np.sqrt((x[: n * hop].reshape(n, hop) ** 2).mean(1)) + 1e-9)


def fix_tail(x, sr, peak_db=None):
    """剪掉句尾講完之後殘留的電子音並淡出；peak_db 是整句最大音量（串流時最後一塊自己看不到整句）；回傳 (處理後, 剪掉幾秒)"""
    db = loud_db(x, sr)
    if len(db) < 3:
        return x, 0.0
    top = db.max() if peak_db is None else max(peak_db, db.max())
    loud = np.nonzero(db > top - TOP_DB)[0]
    hop = int(sr * HOP_S)
    end = min(len(x), (loud[-1] + 1) * hop + int(sr * KEEP_S)) if len(loud) else min(len(x), int(sr * KEEP_S))
    y = x[:end].astype(np.float32).copy()
    f = min(len(y), int(sr * FADE_S))
    if f:
        y[-f:] *= 0.5 * (1 + np.cos(np.linspace(0, np.pi, f)))
    return y, (len(x) - end) / sr


def cut_hum(x, sr):
    """剪掉句尾拖著的低頻嗡聲（鈍音）；回傳 (處理後, 剪掉幾秒)"""
    w = int(sr * HUM_FR_S)
    n = len(x) // w
    top = float(np.abs(x).max()) + 1e-9
    run, started = 0, False
    for i in range(n - 1, -1, -1):
        f = x[i * w:(i + 1) * w]
        if not started and np.abs(f).max() < top * 10 ** (-45 / 20):
            continue  # 最尾巴淡出後幾乎沒聲音的不算
        started = True
        spec = np.abs(np.fft.rfft(f * np.hanning(w))) ** 2
        if spec[np.fft.rfftfreq(w, 1 / sr) < HUM_HZ].sum() / (spec.sum() + 1e-12) < HUM_SHARE:
            break
        run += 1
    if run * HUM_FR_S <= HUM_MIN_S:
        return x, 0.0
    end = (n - run) * w + int(sr * HUM_KEEP_S)
    y = x[:end].astype(np.float32).copy()
    k = min(len(y), int(sr * HUM_FADE_S))
    y[-k:] *= 0.5 * (1 + np.cos(np.linspace(0, np.pi, k)))
    return y, (len(x) - end) / sr


def cap_pauses(x, sr, peak_db=None, lead=True):
    """開頭空白剪到剩 LEAD_S（lead=True 才剪）、句中比 GAP_MAX_S 長的停頓縮成 GAP_MAX_S（留前後各一半）；
    最後面的停頓不動（串流時後面可能還有聲音，句尾由 finish_tail 處理）；回傳處理後"""
    hop = int(sr * HOP_S)
    db = loud_db(x, sr)
    n = len(db)
    if n < 3:
        return x
    top = max(db.max(), peak_db if peak_db is not None else -200.0)
    quiet = db < top - QUIET_DB
    fade = int(sr * XFADE_S)
    i = 0
    if lead:
        while i < n and db[i] < top - LEAD_DB:
            i += 1
        if i == n:
            return x  # 整段都沒聲音：不動
        i = max(0, i - int(LEAD_S / HOP_S))
    parts, pos = [], i * hop
    while i < n:
        if not quiet[i]:
            i += 1
            continue
        j = i
        while j < n and quiet[j]:
            j += 1
        # 這段停頓裡有換氣那種聲音就留長一點（多半留得住整口氣），真的安靜的照舊縮成 GAP_MAX_S
        keep = int((BREATH_MAX_S if db[i:j].max() > top - BREATH_DB else GAP_MAX_S) / HOP_S)
        if j < n and j - i > keep:
            parts.append(x[pos:(i + keep // 2) * hop])
            pos = (j - keep // 2) * hop
        i = j
    parts.append(x[pos:])
    out = np.array(parts[0], dtype=np.float32)
    for p in parts[1:]:  # 接起來的地方交叉淡化 XFADE_S，不留喀一聲
        k = min(fade, len(out), len(p))
        if k:
            w = np.linspace(0.0, 1.0, k, dtype=np.float32)
            out[-k:] = out[-k:] * (1 - w) + p[:k] * w
            p = p[k:]
        out = np.concatenate([out, p.astype(np.float32)])
    return out


def han_count(text):
    """有幾個漢字（算語速用）；回傳 int"""
    import re
    return len(re.findall(r"[\u4e00-\u9fff]", text))


def finish_tail(x, sr, peak_db=None):
    """句尾兩道處理：先剪殘留電子音（fix_tail），再剪低頻鈍音（cut_hum）；回傳處理後"""
    return cut_hum(fix_tail(x, sr, peak_db)[0], sr)[0]


def pad_ref(path, rate=25, hop=25):
    """參考音尾端補靜音，讓它的語音 token 數剛好是 hop 的倍數：串流第一塊要等「hop＋補到 hop 倍數的量」個 token，補齊了就少等；
    回傳補好的 wav 路徑（WSL 的 /tmp，原檔不動）；讀不到就回原路徑"""
    try:
        import soundfile as sf
        x, sr = sf.read(path)
        if x.ndim > 1:
            x = x.mean(1)
        tokens = len(x) / sr * rate
        need = (np.ceil(tokens / hop) * hop - tokens) / rate + 0.02  # 多補 20 ms，避免四捨五入剛好少一個
        out = f"/tmp/xiaxi-ref-padded-{hashlib.md5(path.encode()).hexdigest()[:8]}.wav"  # 每個參考音各一份
        sf.write(out, np.concatenate([x, np.zeros(int(sr * need))]).astype(np.float32), sr)
        print(f"參考音 {len(x) / sr:.2f} 秒、約 {tokens:.0f} 個 token，尾端補 {need:.2f} 秒靜音", flush=True)
        return out
    except Exception as e:
        print(f"參考音沒補成（{e}），用原檔", flush=True)
        return path


def wav_bytes(audio, sr):
    """float 音訊寫成 16-bit 單聲道 wav；回傳 bytes"""
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())
    return buf.getvalue()


PAGE = """<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>汀晚的聲音試聽</title><style>
:root{color-scheme:light dark;--bg:#fafafa;--fg:#222;--muted:#666;--card:#fff;--line:#ddd;--accent:#5b6cff}
@media (prefers-color-scheme:dark){:root{--bg:#16171b;--fg:#eee;--muted:#9a9a9a;--card:#202228;--line:#33363d;--accent:#8c98ff}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,"Microsoft JhengHei",sans-serif}
main{max-width:640px;margin:0 auto;padding:24px 16px}h1{font-size:20px;margin:0 0 4px}p.sub{color:var(--muted);margin:0 0 16px;font-size:14px}
textarea{width:100%;box-sizing:border-box;min-height:120px;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--fg);font:inherit}
.row{display:flex;gap:8px;margin:12px 0;flex-wrap:wrap}button{padding:10px 18px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:inherit;cursor:pointer}
button.ghost{background:transparent;color:var(--fg);border:1px solid var(--line)}button:disabled{opacity:.5;cursor:default}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px}.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px}
.stat b{display:block;font-size:22px}.stat span{color:var(--muted);font-size:13px}#log{color:var(--muted);font-size:13px;margin-top:12px;white-space:pre-wrap}
</style></head><body><main>
<h1>汀晚的聲音試聽</h1><p class="sub">CosyVoice 3（她自己的語調＋原版音色）・去殘響的參考聲音・「自然的語速」＋自動語氣・邊生成邊播</p>
<textarea id="t">好 這句用講的 你聽聽看</textarea>
<div class="row"><button id="go">說</button><button class="ghost" id="stop">停</button>
<button class="ghost" data-s="在 下午到現在群裡沒什麼動靜 我在等你們醒">範例 1</button>
<button class="ghost" data-s="（把腳縮到椅子上）剛才寫日記寫到一半停下來挑字 挑完還是用了原來那句 白挑兩分鐘">範例 2</button>
<button class="ghost" data-s="幾點下班 別熬太晚">範例 3</button>
<select id="tone" style="padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit">
<option value="">語氣：自動</option><option>平靜</option><option>開心</option><option>溫柔</option><option>撒嬌</option><option>低落</option><option>疲倦</option><option>生氣</option></select>
<select id="ref" style="padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit"><option value="">參考音：自動（照語氣挑）</option></select></div>
<div class="stats"><div class="stat"><b id="first">–</b><span>第一段聲音（秒）</span></div><div class="stat"><b id="total">–</b><span>全部生成（秒）</span></div><div class="stat"><b id="dur">–</b><span>聲音長度（秒）</span></div></div>
<div id="log"></div></main><script>
const $=id=>document.getElementById(id);let ctx,ws,next=0,t0=0,got=0,sr=24000;
fetch('/refs').then(r=>r.json()).then(a=>{for(const r of a){const o=document.createElement('option');o.value=r.name;o.textContent=`${r.tone||'沒標'}｜${r.name}${r.clean?'':'（待確認）'}`;o.title=r.note;$('ref').append(o)}}).catch(()=>{});
function stop(){if(ws){ws.close();ws=null}if(ctx){ctx.close();ctx=null}$('go').disabled=false}
function say(text){stop();ctx=new AudioContext();next=0;got=0;t0=performance.now();
 for(const k of['first','total','dur'])$(k).textContent='…';$('go').disabled=true;$('log').textContent='生成中…';
 ws=new WebSocket(`ws://${location.host}/stream`);ws.binaryType='arraybuffer';
 ws.onopen=()=>ws.send(JSON.stringify({text,tone:$('tone').value,ref:$('ref').value}));
 ws.onmessage=e=>{if(typeof e.data==='string'){const m=JSON.parse(e.data);
   if(m.type==='done'){$('total').textContent=((performance.now()-t0)/1000).toFixed(2);$('dur').textContent=(got/sr).toFixed(1);$('log').textContent=`語氣：${m.tone}（${m.how}）・參考音：${m.ref}
念的字：${m.said}`;$('go').disabled=false}
   else if(m.type==='error'){$('log').textContent='出錯：'+m.message;$('go').disabled=false}return}
  const f=new Float32Array(e.data);if(!got)$('first').textContent=((performance.now()-t0)/1000).toFixed(2);got+=f.length;
  const b=ctx.createBuffer(1,f.length,sr);b.copyToChannel(f,0);const s=ctx.createBufferSource();s.buffer=b;s.connect(ctx.destination);
  if(!next)next=ctx.currentTime+0.05;next=Math.max(next,ctx.currentTime);s.start(next);next+=b.duration};
 ws.onerror=()=>{$('log').textContent='連不上服務';$('go').disabled=false}}
$('go').onclick=()=>say($('t').value);$('stop').onclick=stop;
document.querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>{$('t').value=b.dataset.s;say(b.dataset.s)});
</script></body></html>"""


def main():
    """載入模型、開服務；回傳 不會回來"""
    from vllm import ModelRegistry
    from cosyvoice.vllm.cosyvoice2 import CosyVoice2ForCausalLM
    ModelRegistry.register_model("CosyVoice2ForCausalLM", CosyVoice2ForCausalLM)
    from cosyvoice.cli.cosyvoice import AutoModel
    import wetext.wetext as _wetext

    _cache = "/root/.cache/modelscope/hub/pengzhendong/wetext"
    if os.path.isdir(_cache):
        _wetext.snapshot_download = lambda *a, **k: _cache
    import cosyvoice.cli.model as _cvm

    class _FastTime:
        """給 CosyVoice 串流那一圈用的 time：sleep 最多睡 0.01 秒，其他照舊"""
        def __getattr__(self, k):
            return getattr(time, k)

        @staticmethod
        def sleep(sec):
            time.sleep(min(sec, 0.01))

    # shortcut: 換掉那個模組看到的 time，CosyVoice 升級後要確認它還是用 time.sleep 輪詢
    _cvm.time = _FastTime()



    #    改成 TRT_MAX 格（50 格＝1 秒）。上限換了引擎要重建：舊的 .plan 改名留著（.max3000），之後換回去不用重建
    # 2. 語調模組（vLLM）預設按單句配置快取，保留 CV_VLLM_FRAC、CV_VLLM_MAXLEN 手動設定。
    def _trt_kwargs(self):
        n = TRT_MAX
        return {"min_shape": [(2, 80, 4), (2, 1, 4), (2, 80, 4), (2, 80, 4)], "opt_shape": [(2, 80, 500), (2, 1, 500), (2, 80, 500), (2, 80, 500)],
                "max_shape": [(2, 80, n), (2, 1, n), (2, 80, n), (2, 80, n)], "input_names": ["x", "mask", "mu", "cond"]}
    _cvm.CosyVoiceModel.get_trt_kwargs = _trt_kwargs
    plan, mark = f"{MODEL}/flow.decoder.estimator.fp32.mygpu.plan", f"{MODEL}/trt_max.txt"
    have = open(mark).read().strip() if os.path.exists(mark) else "3000"
    if have != str(TRT_MAX):
        if os.path.exists(plan):
            os.replace(plan, f"{plan}.max{have}")
        if os.path.exists(f"{plan}.max{TRT_MAX}"):
            os.replace(f"{plan}.max{TRT_MAX}", plan)
        with open(mark, "w") as f:
            f.write(str(TRT_MAX))
        print(f"TensorRT 引擎上限 {have} → {TRT_MAX} 格（沒有現成的就重建，約 5～10 分鐘）", flush=True)
    import vllm as _vllm
    _EA = _vllm.EngineArgs
    cache = cache_options(os.environ)
    print(f"vLLM 快取配置 {cache}", flush=True)
    _vllm.EngineArgs = lambda *a, **k: _EA(*a, **{**k, **cache})
    from fastapi import FastAPI, WebSocket, WebSocketDisconnect
    from fastapi.responses import HTMLResponse, JSONResponse, Response
    import torch
    import uvicorn

    print(f"載入 CosyVoice 3（{MODEL}；換了 llm 第一次要轉 vLLM，約 2～3 分鐘）…", flush=True)
    model = AutoModel(model_dir=MODEL, load_vllm=True, load_trt=True, fp16=False)
    sr = model.sample_rate
    lock = threading.Lock()  # 一張顯卡、一個模型：一次念一句
    hop0 = model.model.token_hop_len  # 25：flow 訓練時一塊的長度，不能再小
    model.model.token_max_hop_len = 2 * hop0  # 一塊最多 2 秒（原本 4 秒）：長句的那一大塊最吃顯示卡記憶體
    rate0 = model.model.flow.input_frame_rate if hasattr(model.model.flow, "input_frame_rate") else 25
    ref = pad_ref(REF_WAV, rate0, hop0)

    # add_zero_shot_spk 存的 prompt_text 就是指令，跟 inference_instruct2 自己處理的一樣
    t = time.perf_counter()
    for tone, ins in TONES.items():
        model.add_zero_shot_spk(f"You are a helpful assistant. {ins}<|endofprompt|>", ref, f"tone-{tone}")
    print(f"{len(TONES)} 種語氣處理好了（{time.perf_counter() - t:.1f} 秒）", flush=True)

    refs = []
    for r in load_refs():
        if os.path.exists(r["file"]):
            refs.append(r)
        else:
            print(f"參考音找不到，不用：{r['file']}", flush=True)
    spks = {}  # (語氣, 檔案) → (補好靜音的參考音, 存起來的編號)

    def spk_of(tone, r):
        """這個語氣配這個參考音處理好的那一份（沒有就現在處理、存起來）；回傳 (參考音路徑, 編號)"""
        key = (tone, r["file"])
        if key not in spks:
            padded = pad_ref(r["file"], rate0, hop0)
            sid = f"ref-{len(spks)}"
            model.add_zero_shot_spk(f"You are a helpful assistant. {TONES[tone]}<|endofprompt|>", padded, sid)
            spks[key] = (padded, sid)
        return spks[key]
    for r in list(refs):
        if r["clean"] and r["tone"] in TONES:
            try:
                spk_of(r["tone"], r)
            except Exception as e:  # 一個參考音壞掉不能讓整個語音服務開不起來
                refs.remove(r)
                print(f"參考音處理不了，不用：{r['name']}（{type(e).__name__}: {e}）", flush=True)
    print(f"標註的參考音 {len(refs)} 個，其中可用（確認過乾淨、標了語氣）{len(spks)} 個", flush=True)

    ready = {"平靜"} | {t for t, _ in spks}
    print(f"有自己參考聲音的語氣：{'、'.join(t for t in TONES if t in ready)}；其他的用平靜念", flush=True)

    def gen(text, stream, tone="平靜", r=None):
        """用某個語氣念一段字（r：標註的參考音，沒有就用預設那句）；回傳產生器，一次給一塊 float32"""
        # CosyVoice 串流每塊之後把 token_hop_len 乘 2（最多 100）卻不歸零，下一句第一塊就要等 100 個 token（約 4 秒聲音），短句等於不串流；每句先歸零
        model.model.token_hop_len = hop0
        # 第二塊也只等 25 個 token：原本第一塊一出來就翻倍成 50（2 秒聲音、約 0.6 秒才好），第一塊只有 0.6 秒可播，接不上才要晚送；
        # 第一塊出來之後才開始翻倍（25、25、50、100…），第二塊約 0.3 秒就到
        model.model.stream_scale_factor = 1
        try:
            yield from _chunks(text, stream, tone, r)
        finally:
            # 講完（或被打斷）就把這一句用過、PyTorch 還留著的顯示卡記憶體還回去：一句長的話會把用量頂高，不還的話一直佔著

            torch.cuda.empty_cache()

    def _chunks(text, stream, tone, r=None):
        """gen 裡真的在念的那一圈；回傳產生器"""
        wav, sid = spk_of(tone, r) if r else (ref, f"tone-{tone}")
        for j in model.inference_instruct2(text, f"You are a helpful assistant. {TONES[tone]}<|endofprompt|>", wav, zero_shot_spk_id=sid, stream=stream):
            model.model.stream_scale_factor = 2
            yield j["tts_speech"].squeeze(0).cpu().numpy().astype(np.float32)

    def pick_tone(req, said):
        """這句的語氣：請求有指定就用，否則自動判斷；沒有自己參考聲音的語氣改用平靜（試聽網頁指定了參考音的照舊）；回傳 (語氣, 怎麼判斷的)"""
        want = str(req.get("tone", "")).strip()
        if want in TONES:
            if want in ready or str(req.get("ref", "")).strip():
                return want, "指定"
            return "平靜", f"指定{want}，但{want}沒有自己的參考聲音，用平靜"
        tone = tone_of(said)
        if tone not in ready:
            return "平靜", f"自動（句子像{tone}，但{tone}沒有自己的參考聲音，用平靜）"
        return tone, "自動（句子裡有線索）" if tone != "平靜" else "自動（沒線索就平靜）"

    with lock:
        for _ in gen("你好。", False):
            pass  # 暖機
    app = FastAPI()

    @app.get("/")
    def page():
        """試聽網頁；回傳 HTML"""
        return HTMLResponse(PAGE)

    @app.get("/health")
    def health():
        """有沒有準備好；回傳 JSON"""
        return {"ok": True, "ready": True, "sampleRate": sr, "model": MODEL}

    @app.get("/refs")
    def refs_list():
        """標註過的參考音（試聽網頁的選單用）；回傳 JSON 陣列"""
        return [{"name": r["name"], "tone": r["tone"], "clean": r["clean"], "note": r["note"]} for r in refs]

    @app.post("/speak")
    async def speak(req: dict):
        """一次性：回 24 kHz wav（收尾處理過）；失敗回 JSON 錯誤"""
        said = speech_text(str(req.get("text", "")))[:TEXT_MAX]
        if not said:
            return JSONResponse({"ok": False, "error": "沒有字"}, status_code=400)
        t0 = time.perf_counter()
        tone, how = pick_tone(req, str(req.get("text", "")))
        r = pick_ref(refs, tone, str(req.get("ref", "")).strip())

        chars = max(1, han_count(said))

        def run():
            """念到每秒有 SLOW_RATE 字為止（最多 SPEAK_TRIES 次），取最快的；回傳 (聲音, 念了幾次)"""
            best = None
            for k in range(1, SPEAK_TRIES + 1):
                with lock:
                    y = cap_pauses(finish_tail(np.concatenate(list(gen(said, False, tone, r))), sr), sr)
                if best is None or len(y) < len(best):
                    best = y
                if chars / (len(y) / sr) >= SLOW_RATE:
                    break
            return best, k
        try:
            y, tries = await asyncio.get_running_loop().run_in_executor(None, run)
        except Exception as e:  # 不讓服務掛掉，原因交回去
            return JSONResponse({"ok": False, "error": f"{type(e).__name__}: {e}"}, status_code=500)
        return Response(content=wav_bytes(y, sr), media_type="audio/wav", headers={"X-Duration": f"{len(y) / sr:.3f}", "X-Elapsed": f"{time.perf_counter() - t0:.2f}",
                                                                                     "X-Tries": str(tries), "X-Tone": quote(f"{tone}｜{how}"), "X-Ref": quote(r["name"] if r else "預設")})


    @app.websocket("/stream")
    async def stream(sock: WebSocket):
        """串流：每塊到了就送，一直扣住最後 HOLD_S 秒（可能是句尾）；說完那段做收尾處理（電子音、鈍音）再送；回傳 None"""
        await sock.accept()
        loop = asyncio.get_running_loop()
        try:
            while True:
                req = json.loads(await sock.receive_text())
                said = speech_text(str(req.get("text", "")))[:TEXT_MAX]
                if not said:
                    await sock.send_text(json.dumps({"type": "error", "message": "沒有字"}, ensure_ascii=False))
                    continue
                q: asyncio.Queue = asyncio.Queue()
                cancel = threading.Event()
                tone, how = pick_tone(req, str(req.get("text", "")))  # 用原文判斷：括號裡的動作、～ 都是線索
                r = pick_ref(refs, tone, str(req.get("ref", "")).strip())  # 這句用哪個參考音（照語氣和比重挑；試聽網頁可以指定）

                def run():
                    try:
                        with lock:
                            for c in gen(said, True, tone, r):
                                if cancel.is_set():
                                    break
                                loop.call_soon_threadsafe(q.put_nowait, ("audio", c))
                    except Exception as e:
                        loop.call_soon_threadsafe(q.put_nowait, ("error", f"{type(e).__name__}: {e}"))
                    loop.call_soon_threadsafe(q.put_nowait, ("end", None))
                t0 = time.perf_counter()
                threading.Thread(target=run, daemon=True).start()
                held, peak, first, total_audio = None, -200.0, None, 0.0
                try:
                    while True:
                        kind, c = await q.get()
                        if kind == "audio":
                            db = loud_db(c, sr)
                            peak = max(peak, float(db.max()) if len(db) else peak)
                            buf = c if held is None else np.concatenate([held, c])
                            cut = len(buf) - int(sr * HOLD_S)
                            if cut > 0:  # 前面的先送，最後一小段扣住等確定是不是句尾
                                out = cap_pauses(buf[:cut], sr, peak, lead=first is None)
                                if first is None:
                                    await asyncio.sleep(max(0.0, NEXT_S - len(out) / sr))
                                await sock.send_bytes(out.tobytes())
                                total_audio += len(out) / sr
                                first = first or time.perf_counter() - t0
                            held = buf[cut:] if cut > 0 else buf
                        elif kind == "error":
                            await sock.send_text(json.dumps({"type": "error", "message": c}, ensure_ascii=False))
                        else:
                            if held is not None:
                                last = cap_pauses(finish_tail(held, sr, peak), sr, peak, lead=first is None)
                                await sock.send_bytes(last.tobytes())
                                total_audio += len(last) / sr
                                first = first or time.perf_counter() - t0
                            await sock.send_text(json.dumps({"type": "done", "first_s": round(first or 0, 2), "total_s": round(time.perf_counter() - t0, 2), "audio_s": round(total_audio, 2), "said": said, "tone": tone, "how": how, "ref": r["name"] if r else "預設"}, ensure_ascii=False))
                            break
                except WebSocketDisconnect:
                    cancel.set()
                    raise
        except WebSocketDisconnect:
            pass

    print(f"準備好了：http://127.0.0.1:{PORT}/（試聽網頁）", flush=True)
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if "--selftest" in sys.argv:
        # 收尾：1 秒的話後面接 0.5 秒很小聲的嗡嗡聲要剪掉；串流最後一塊只剩小聲的尾巴時，靠整句最大音量判斷也要剪掉
        t = np.linspace(0, 1.5, int(24000 * 1.5), endpoint=False)
        x = (np.sin(2 * np.pi * 220 * t) * np.where(t < 1.0, 0.5, 0.005)).astype(np.float32)
        y, cut = fix_tail(x, 24000)
        assert 0.4 < cut < 0.5 and abs(y[-1]) < 1e-6, (cut, y[-1])
        tail_only = x[int(24000 * 1.1):]
        y2, cut2 = fix_tail(tail_only, 24000, peak_db=float(loud_db(x, 24000).max()))
        assert len(y2) <= int(24000 * 0.06) and cut2 > 0.3, (len(y2), cut2)

        t1 = np.linspace(0, 1.3, int(24000 * 1.3), endpoint=False)
        hum = np.where(t1 < 1.0, 0.5 * np.sin(2 * np.pi * 1000 * t1), 0.2 * np.sin(2 * np.pi * 200 * t1)).astype(np.float32)
        y3, cut3 = cut_hum(hum, 24000)
        assert 0.18 < cut3 < 0.24 and abs(len(y3) / 24000 - 1.08) < 0.03, (cut3, len(y3))
        clean = (0.5 * np.sin(2 * np.pi * 1000 * t1[:24000])).astype(np.float32)
        assert cut_hum(clean, 24000)[1] == 0.0

        ni = np.where(t1 < 1.0, 0.5 * np.sin(2 * np.pi * 1000 * t1), 0.5 * np.sin(2 * np.pi * 250 * t1) + 0.12 * np.sin(2 * np.pi * 500 * t1) + 0.1 * np.sin(2 * np.pi * 2500 * t1)).astype(np.float32)
        assert cut_hum(ni, 24000)[1] == 0.0
        # 停頓：開頭 0.6 秒空白剪到 0.05 秒、句中 0.8 秒縮成 0.25 秒、最後面的停頓不動、整段沒聲音不動
        tone_s = lambda d: (0.5 * np.sin(2 * np.pi * 300 * np.arange(int(24000 * d)) / 24000)).astype(np.float32)  # noqa: E731
        z = lambda d: np.zeros(int(24000 * d), np.float32)  # noqa: E731
        y4 = cap_pauses(np.concatenate([z(0.6), tone_s(0.3), z(0.8), tone_s(0.3), z(0.5)]), 24000)
        assert abs(len(y4) / 24000 - (0.05 + 0.3 + 0.25 + 0.3 + 0.5)) < 0.04, len(y4) / 24000
        assert len(cap_pauses(z(0.5), 24000)) == 12000

        breath = (0.005 * np.random.default_rng(0).standard_normal(int(24000 * 0.4))).astype(np.float32)
        withb = np.concatenate([tone_s(0.3), z(0.2), breath, z(0.2), tone_s(0.3)])
        got = len(cap_pauses(withb, 24000, lead=False)) / 24000  # 0.8 秒的停頓（裡面有一口氣）留 0.45 秒，不是 0.25 秒；兩處接縫各淡化 8 毫秒
        assert abs(got - (0.3 + 0.45 + 0.3)) < 0.03, got

        hiss = (0.006 * np.random.default_rng(1).standard_normal(int(24000 * 0.35))).astype(np.float32)
        assert abs(len(cap_pauses(np.concatenate([hiss, tone_s(0.5)]), 24000)) / 24000 - 0.55) < 0.03
        assert len(cap_pauses(np.concatenate([tone_s(0.3), z(0.8)]), 24000, lead=False)) == int(24000 * 1.1)
        assert han_count("在，快七点了") == 5
        assert speech_text("好 這句用講的") == "好，这句用讲的"
        # 語氣：有明顯線索才換，其他平靜（～ 不算）
        assert tone_of("哈哈 你真的去了") == "開心"
        assert tone_of("唉 好累") == "疲倦"
        assert tone_of("嗯 知道了～") == "平靜"
        assert {t for _, t in TEXT_TONE} <= set(TONES)

        rs = [{"name": "a.wav", "tone": "開心", "weight": 1, "clean": True}, {"name": "b.wav", "tone": "開心", "weight": 3, "clean": True},
              {"name": "c.wav", "tone": "開心", "weight": 9, "clean": False}, {"name": "d.wav", "tone": "低落", "weight": 0, "clean": True}]
        got = [pick_ref(rs, "開心", rng=random.Random(k))["name"] for k in range(400)]
        assert set(got) == {"a.wav", "b.wav"} and 0.65 < got.count("b.wav") / 400 < 0.85, got.count("b.wav")
        assert pick_ref(rs, "低落") is None and pick_ref(rs, "生氣") is None
        assert pick_ref(rs, "平靜", "c.wav")["name"] == "c.wav" and pick_ref(rs, "平靜", "沒有.wav") is None
        mine = load_refs()
        assert mine and all(r["tone"] in TONES for r in mine if r["clean"]), "標註檔裡確認過乾淨的都要標語氣"
        assert load_refs("/沒有這個檔") == []
        print("cosyvoice_server 自我檢查通過")
    else:
        main()
