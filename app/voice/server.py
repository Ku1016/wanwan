# -*- coding: utf-8 -*-
"""語音伺服器。使用前請配置自己的模型和參考音檔。"""
import asyncio, atexit, io, json, os, queue, re, subprocess, sys, tempfile, threading, time, wave

import numpy as np
import soxr
import torch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TTS = os.environ.get("XIAXI_TTS", "cosyvoice")  # cosyvoice（預設）或 voxcpm
APPLIO = r"D:\samplevoice-rvc\Applio"
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.responses import JSONResponse, Response  # noqa: E402
import uvicorn  # noqa: E402
from zhconv import convert as zh_convert  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sound_alike import mark_sound_alikes, read_names  # noqa: E402
from cosy_startup import CosyFailure, exit_reason, wait_for_cosy  # noqa: E402
from voices import VoiceBook, MIN_S as VOICE_MIN_S  # noqa: E402
from urllib.parse import unquote  # noqa: E402

book = VoiceBook()
if TTS == "voxcpm":
    os.chdir(APPLIO)  # Applio 的程式用目前資料夾找它自己的檔
    sys.path.insert(0, APPLIO)
    from voxcpm import VoxCPM  # noqa: E402
    from rvc.realtime.core import VoiceChanger, AUDIO_SAMPLE_RATE  # noqa: E402
    from rvc.infer.infer import VoiceConverter  # noqa: E402
else:
    AUDIO_SAMPLE_RATE = 48000  # 跟 VoxCPM 版一樣送 48 kHz，src/providers/voice.js 不用改

VOX_DIR = r"D:\samplevoice-rvc\models\VoxCPM2"
PTH = r"D:\samplevoice-rvc\Applio\logs\samplevoice\samplevoice_300e_22800s.pth"
IDX = r"D:\samplevoice-rvc\Applio\logs\samplevoice\samplevoice.index"
REF = r"D:\samplevoice-rvc\test\src\user_A.wav"
PORT = 7862

DEFAULTS = dict(steps=10, cfg=2.0, pitch=4, index_rate=0.4, protect=0.41)
BLOCK_S, EXTRA_S, XFADE_S = 0.5, 1.0, 0.05  # 串流一塊 500 ms（緩衝），前面多看 1 秒、塊跟塊交疊 50 ms
BLOCK = int(BLOCK_S * AUDIO_SAMPLE_RATE)
TEXT_MAX = 1500
TOP = os.path.dirname(ROOT)  # app 的上一層：D:\wanwan（舊的是 D:\xiaxi）；ROOT 是 app

BRIDGE = os.path.join(TOP, "runtime") if os.path.isdir(os.path.join(TOP, "runtime")) else os.path.join(os.path.expanduser("~"), ".xiaxi-bridge")


def wsl_path(p):
    """Windows 路徑換成 WSL 看到的（D:\\wanwan\\app → /mnt/d/wanwan/app）；回傳字串"""
    drive, rest = os.path.splitdrive(os.path.abspath(p))
    return f"/mnt/{drive[0].lower()}{rest.replace(os.sep, '/')}"


COSY = "http://127.0.0.1:7863"  # WSL 裡的 voice/cosyvoice_server.py（WSL 2 會把 localhost 轉進去）
COSY_CMD = ["wsl", "-d", "Ubuntu-CosyVoice", "-u", "root", "--cd", wsl_path(ROOT), "--", "env", "CUDA_HOME=/opt/fake-cuda",
            "/opt/cv/bin/python", "voice/cosyvoice_server.py"]
COSY_KILL = ["wsl", "-d", "Ubuntu-CosyVoice", "-u", "root", "--", "pkill", "-f", "^/opt/cv/bin/python voice/cosyvoice_server.py"]
COSY_LOG = os.path.join(ROOT, "logs", "cosyvoice.log")
cosy_status = (False, "")  # （能說話、失敗原因），啟動中沒有失敗原因。兩欄一起更新。
VOICEPRINT = os.path.join(BRIDGE, "owner-voiceprint.json")
SV_MIN = float(os.environ.get("XIAXI_SV_MIN", "0.40"))
SV_SHORT_S = 1.0  # 比這短的聲音聲紋不準，不判斷（owner 回 None）


class Job:
    """一次要說的話：kind 是 oneshot 或 stream；emit(種類, 內容) 把結果交回給請求那邊"""

    def __init__(self, kind, req, emit):
        self.kind, self.req, self.emit = kind, req, emit
        self.cancel = threading.Event()
        self.t0 = time.perf_counter()
        self.produced = 0.0


def params(req):
    """請求帶的參數蓋過預設值；回傳 dict"""
    return {k: type(v)(req.get(k, v)) for k, v in DEFAULTS.items()}


def to_float_mono(x):
    """VoxCPM2 輸出轉成一維 float32；回傳 np.ndarray"""
    return np.asarray(x, np.float32).reshape(-1)


def wav_bytes(audio, sr):
    """float 音訊寫成 16-bit 單聲道 wav；回傳 bytes"""
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())
    return buf.getvalue()


tts_jobs: "queue.Queue[Job]" = queue.Queue()
rvc_q: queue.Queue = queue.Queue()  # 串流用：(job, 一段音訊) 或 (job, None) 表示這次說完
tts_ready, rvc_ready = threading.Event(), threading.Event()
vc = None  # 即時 RVC（串流）
offline = None  # 整段 RVC（一次性）


def oneshot(tts, sr, job):
    """一次性：整段生成 → 整段 RVC → 48 kHz wav；回傳 None（結果用 job.emit 交回）"""
    p = params(job.req)
    text = zh_convert(job.req["text"].strip(), "zh-cn")
    audio = to_float_mono(tts.generate(text=text, reference_wav_path=REF, cfg_value=p["cfg"], inference_timesteps=p["steps"]))
    with tempfile.TemporaryDirectory(prefix="xiaxi-voice-") as d:
        src, dst = os.path.join(d, "tts.wav"), os.path.join(d, "rvc.wav")
        with open(src, "wb") as f:
            f.write(wav_bytes(audio, sr))
        offline.convert_audio(audio_input_path=src, audio_output_path=dst, model_path=PTH, index_path=IDX,
                              pitch=p["pitch"], f0_method="rmvpe", index_rate=p["index_rate"], protect=p["protect"],
                              embedder_model="contentvec", export_format="WAV")
        with wave.open(dst, "rb") as w:
            out_sr, n, width, ch = w.getframerate(), w.getnframes(), w.getsampwidth(), w.getnchannels()
            raw = w.readframes(n)
    # Applio 存的是 16-bit 或 32-bit float wav，統一轉回 float 再重取樣成 48 kHz
    y = np.frombuffer(raw, "<i2").astype(np.float32) / 32768 if width == 2 else np.frombuffer(raw, "<f4").astype(np.float32)
    if ch > 1:
        y = y.reshape(-1, ch).mean(axis=1)
    if out_sr != AUDIO_SAMPLE_RATE:
        y = soxr.resample(y, out_sr, AUDIO_SAMPLE_RATE).astype(np.float32)
    job.emit("wav", (wav_bytes(y, AUDIO_SAMPLE_RATE), len(y) / AUDIO_SAMPLE_RATE))


def tts_worker():
    """VoxCPM2 只在這條執行緒用（它的 CUDA graph 綁在建立的那條）；一次接一個工作；回傳 不會回來"""
    global offline
    print("載入 VoxCPM2（第一次要編譯，約 2 分鐘）…", flush=True)
    tts = VoxCPM.from_pretrained(VOX_DIR, load_denoiser=False)
    sr = tts.tts_model.sample_rate
    tts.generate(text="你好。", reference_wav_path=REF)
    print("載入整段 RVC…", flush=True)
    offline = VoiceConverter()
    tts_ready.set()
    while True:
        job = tts_jobs.get()
        try:
            if job.kind == "oneshot":
                oneshot(tts, sr, job)
                continue
            p = params(job.req)
            text = zh_convert(job.req["text"].strip(), "zh-cn")
            for chunk in tts.generate_streaming(text=text, reference_wav_path=REF, cfg_value=p["cfg"], inference_timesteps=p["steps"]):
                if job.cancel.is_set():
                    break
                c = to_float_mono(chunk)
                if sr != AUDIO_SAMPLE_RATE:
                    c = soxr.resample(c, sr, AUDIO_SAMPLE_RATE).astype(np.float32)
                rvc_q.put((job, c))
        except Exception as e:  # 不讓服務掛掉，原因交回去
            job.emit("error", f"{type(e).__name__}: {e}")
        if job.kind == "stream":
            rvc_q.put((job, None))


def reset_vc():
    """換下一句前清掉即時 RVC 的緩衝，不讓上一句的尾巴混進來；回傳 None"""
    m = vc.vc_model
    for b in (m.audio_buffer, m.convert_buffer, m.pitch_buffer, m.pitchf_buffer, vc.sola_buffer):
        b.zero_()
    vc._tail_remaining = 0
    m._formant_shifter = None


def rvc_worker():
    """串流用的即時 RVC：每湊滿 500 ms 轉一塊送出去；說完補一塊靜音把交疊的尾巴送完；回傳 不會回來"""
    global vc
    stream = torch.cuda.Stream()
    with torch.cuda.stream(stream):
        print("載入即時 RVC…", flush=True)
        vc = VoiceChanger(BLOCK, XFADE_S, EXTRA_S, model_path=PTH, index_path=IDX, f0_method="rmvpe",
                          embedder_model="contentvec", silent_threshold=-60)
        vc.warmup(f0_up_key=DEFAULTS["pitch"], index_rate=DEFAULTS["index_rate"], protect=DEFAULTS["protect"])
        rvc_ready.set()
        cur, fifo = None, np.zeros(0, np.float32)
        while True:
            job, c = rvc_q.get()
            if job is not cur:
                cur, fifo = job, np.zeros(0, np.float32)
                reset_vc()
            p = params(job.req)
            kw = dict(f0_up_key=p["pitch"], index_rate=p["index_rate"], protect=p["protect"])

            def send(block):
                out, _, _ = vc.on_request(block, **kw)
                out = np.ascontiguousarray(out, dtype=np.float32)
                job.produced += len(out) / AUDIO_SAMPLE_RATE
                job.emit("audio", out.tobytes())

            try:
                if c is not None:
                    if not job.cancel.is_set():
                        fifo = np.concatenate([fifo, c])
                        while len(fifo) >= BLOCK:
                            send(fifo[:BLOCK]); fifo = fifo[BLOCK:]
                    continue
                if not job.cancel.is_set():
                    for b in ([np.pad(fifo, (0, BLOCK - len(fifo)))] if len(fifo) else []) + [np.zeros(BLOCK, np.float32)]:
                        send(b)
            except Exception as e:
                job.emit("error", f"RVC {type(e).__name__}: {e}")
            job.emit("done", {"audio_s": round(job.produced, 2), "total_s": round(time.perf_counter() - job.t0, 2), "cancelled": job.cancel.is_set()})
            cur = None


def cosy_health():
    """WSL 那邊的 CosyVoice 準備好了沒；回傳 bool"""
    import httpx
    try:
        return bool(httpx.get(f"{COSY}/health", timeout=2).json().get("ready"))
    except Exception:
        return False


def start_cosy(wait_s=600):
    """沿用已就緒的 CosyVoice 時回傳 None，否則開 WSL，等到準備好回傳子程序。"""
    if cosy_health():
        return None
    print("在 WSL 開 CosyVoice（約 1～2 分鐘）…", flush=True)
    with open(COSY_LOG, "w", encoding="utf-8") as log:
        proc = subprocess.Popen(COSY_CMD, stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    atexit.register(lambda: proc.poll() is None and subprocess.run(COSY_KILL, capture_output=True, timeout=30))
    wait_for_cosy(proc, cosy_health, COSY_LOG, wait_s)
    return proc


async def cosy_speak(req):
    """一次性：轉給 CosyVoice 的 /speak，wav（24 kHz）原樣回傳（voice.js 讀 wav 裡的取樣率）；回傳 Response"""
    import httpx
    t0 = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=300) as c:
            r = await c.post(f"{COSY}/speak", json=req)
    except Exception as e:
        return JSONResponse({"ok": False, "error": f"CosyVoice 連不上：{type(e).__name__}: {e}"}, status_code=502)
    if r.status_code != 200:
        body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {"ok": False, "error": f"CosyVoice HTTP {r.status_code}"}
        return JSONResponse(body, status_code=r.status_code)
    return Response(content=r.content, media_type="audio/wav",
                    headers={"X-Duration": r.headers.get("X-Duration", ""), "X-Elapsed": f"{time.perf_counter() - t0:.2f}", "X-Tone": r.headers.get("X-Tone", "")})


async def cosy_stream(sock, req):
    """串流：轉給 CosyVoice 的 /stream，每塊 24 kHz float32 重取樣成 48 kHz 送出（同一個重取樣器接著用，塊跟塊之間沒有接縫）；
    說完轉送 done；她這邊斷線就關掉上游，CosyVoice 會停止生成；回傳 None"""
    import soxr
    import websockets
    rs = soxr.ResampleStream(24000, AUDIO_SAMPLE_RATE, 1, dtype="float32")
    try:
        async with websockets.connect(COSY.replace("http", "ws") + "/stream", max_size=None) as up:
            await up.send(json.dumps(req, ensure_ascii=False))
            async for m in up:
                if isinstance(m, bytes):
                    y = rs.resample_chunk(np.frombuffer(m, np.float32))
                    if len(y):
                        await sock.send_bytes(np.ascontiguousarray(y, np.float32).tobytes())
                    continue
                d = json.loads(m)
                if d.get("type") == "done":
                    tail = rs.resample_chunk(np.zeros(0, np.float32), last=True)
                    if len(tail):
                        await sock.send_bytes(np.ascontiguousarray(tail, np.float32).tobytes())
                await sock.send_text(json.dumps(d, ensure_ascii=False))
                if d.get("type") in ("done", "error"):
                    return
    except WebSocketDisconnect:
        raise
    except Exception as e:
        await sock.send_text(json.dumps({"type": "error", "message": f"CosyVoice：{type(e).__name__}: {e}"}, ensure_ascii=False))


TAG = re.compile(r"<\|([^|]*)\|>")
EMO_ZH = {"HAPPY": "開心", "SAD": "難過", "ANGRY": "生氣", "NEUTRAL": "平靜", "FEARFUL": "害怕", "DISGUSTED": "嫌惡", "SURPRISED": "驚訝"}
EVENT_ZH = {"BGM": "有背景音樂", "Laughter": "有笑聲", "Applause": "有掌聲", "Cry": "有哭聲", "Cough": "咳嗽", "Sneeze": "打噴嚏", "Breath": "有呼吸聲"}
# Fun-ASR-Nano 的模型（Fun-ASR-Nano-2512）和官方程式（Fun-ASR-main，https://github.com/FunAudioLLM/Fun-ASR）；路徑用 /：funasr 拿最後一個 / 後面當程式的模組名
NANO = os.path.join(TOP, "fun-asr").replace(os.sep, "/")  # 跟 app 放在一起（D:/wanwan/fun-asr；舊的 D:/xiaxi/fun-asr）
ears = None  # Fun-ASR-Nano（聽），開機載入一次
vad = None  # fsmn-vad（切出有人講話的段），開機載入一次，跑 CPU
sv = None
sv_lock = threading.Lock()
ears_lock = threading.Lock()


def load_ears():
    """載入 Fun-ASR-Nano（常駐顯卡，bf16 權重約 1.55 GiB）、fsmn-vad（跑 CPU）；回傳 None
    2026-11-17 開發需求（之前是 SenseVoiceSmall＋fsmn-vad）。載法照官方 demo1.py；VAD 分開載：
    這版 funasr 把 vad_model 接在 Nano 上會多傳一個 fs，官方 model.py 會出錯（2026-11-17 實測）"""
    global ears, vad
    from funasr import AutoModel
    print("載入 Fun-ASR-Nano（聽）…", flush=True)
    ears = AutoModel(model=f"{NANO}/Fun-ASR-Nano-2512", trust_remote_code=True, remote_code=f"{NANO}/Fun-ASR-main/model.py",
                     device="cuda:0", bf16=True, disable_update=True, disable_pbar=True, log_level="ERROR")
    vad = AutoModel(model="fsmn-vad", max_single_segment_time=30000, device="cpu", hub="ms", disable_update=True, disable_pbar=True, log_level="ERROR")
    global sv
    print("載入 CAM++（聲紋）…", flush=True)
    sv = AutoModel(model="iic/speech_campplus_sv_zh-cn_16k-common", device="cpu", hub="ms", disable_update=True, disable_pbar=True, log_level="ERROR")


def embed(path):
    """一段 wav 的聲紋向量（長度 1）；回傳 np.ndarray"""
    with sv_lock:
        e = np.asarray(sv.generate(input=path)[0]["spk_embedding"], np.float32).reshape(-1)
    return e / (np.linalg.norm(e) + 1e-9)


def owner_print():
    """讀星夢的聲紋；沒錄過回 None"""
    try:
        with open(VOICEPRINT, encoding="utf-8") as f:
            return np.asarray(json.load(f)["embedding"], np.float32)
    except Exception:
        return None


def wav_seconds(path):
    """wav 有幾秒；回傳 float"""
    with wave.open(path, "rb") as w:
        return w.getnframes() / w.getframerate()


def speaker_of(path):
    """這段聲音像不像星夢：沒錄聲紋回 None；太短回 {sim: None, owner: None}；否則 {sim, owner}"""
    ref = owner_print()
    if ref is None:
        return None
    if wav_seconds(path) < SV_SHORT_S:
        return {"sim": None, "owner": None}
    sim = float(embed(path) @ ref)
    return {"sim": round(sim, 3), "owner": sim >= SV_MIN}


def transcribe(path, names):
    """fsmn-vad 切出有人講話的段（一段最長 30 秒），每段交給 Fun-ASR-Nano（names 當熱詞）；回傳簡體字，沒人講話是空字串"""
    with wave.open(path, "rb") as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (16000, 1, 2):
            raise ValueError("要 16 kHz 單聲道 16-bit 的 wav")
        pcm = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    with ears_lock:
        parts = [torch.from_numpy(pcm[b * 16:e * 16]) for b, e in vad.generate(input=path)[0]["value"]]  # 毫秒 × 16 = 樣本；Nano 只收檔名或 tensor
        if not parts:
            return ""
        with torch.autocast("cuda", dtype=torch.bfloat16):  # 編碼器前的位置編碼是 fp32，進 bf16 的層要自動轉型
            res = ears.generate(input=parts, cache={}, batch_size=1, hotwords=[zh_convert(n, "zh-cn") for n in names], language="中文", itn=True)
    return "".join(r["text"] for r in res)


def heard_lines(raw, more_names=()):
    """聽寫的字拆成每段 {emotion, event, text}（SenseVoice 的語氣、聲音標記；2026-11-17 換成 Fun-ASR-Nano 之後沒有標記，整句一段、emotion 和 event 是空的），文字轉繁體、同音／音近的名字標出來（more_names：這次多比的名字，語音頻道裡的人）；回傳 list"""
    names = sorted(set(read_names()) | set(more_names), key=len, reverse=True)
    out = []
    for tags, words in re.findall(r"((?:<\|[^|]*\|>)+)([^<]*)", raw) or [("", raw)]:
        t = TAG.findall(tags)
        text = zh_convert(words.strip(), "zh-tw")
        try:
            text = mark_sound_alikes(text, names)
        except Exception:
            pass
        out.append({"emotion": t[1] if len(t) > 1 else "", "event": t[2] if len(t) > 2 else "", "text": text})
    return [s for s in out if s["text"] or s["event"] not in ("", "Speech")]


app = FastAPI()


@app.post("/listen")
async def listen(request: Request):
    """聽一段 wav：回傳 {ok, segments, text, speaker, voice}；text 是給她看的「（開心，有笑聲）文字」，沒聽到說話是空字串；
    voice 是聲紋資料庫聽出來的 {id, label, sim, sure}（請求帶了 x-speaker-id 才有；太短、雜音是 None）"""
    body = await request.body()
    if len(body) < 1000:
        return JSONResponse({"ok": False, "error": "聲音太短"}, status_code=400)

    # 這句是哪個 Discord 帳號講的（語音頻道那邊帶來的；沒帶就不記聲音）、這一句的記號
    who_id = request.headers.get("x-speaker-id", "").strip()
    who_name = unquote(request.headers.get("x-speaker-name", ""))
    who_key = request.headers.get("x-utterance", "").strip()
    # 語音頻道裡的人的名字（那邊帶來的，逗號分開）：跟名單一起拿來標音同／音近
    more_names = [n.strip() for n in unquote(request.headers.get("x-names", "")).split(",") if n.strip()][:30]

    def run():
        with tempfile.TemporaryDirectory(prefix="xiaxi-ears-") as d:
            p = os.path.join(d, "in.wav")
            with open(p, "wb") as f:
                f.write(body)
            # 聲紋跟聽寫同時算（聲紋跑處理器、約 0.05～0.1 秒；聽寫跑顯示卡），不多等
            vec, th = [None], None
            if who_id and sv is not None and wav_seconds(p) >= VOICE_MIN_S:
                def job():
                    try:
                        vec[0] = embed(p)
                    except Exception:
                        pass
                th = threading.Thread(target=job, daemon=True)
                th.start()
            segs = heard_lines(transcribe(p, set(read_names()) | set(more_names)), more_names)  # 名單和頻道裡的人名當熱詞
            voice = None
            if th:
                th.join()
                if vec[0] is not None and any(s["text"] for s in segs):  # 聽不出字的（雜音）不記
                    try:
                        voice = book.hear(who_id, who_name, vec[0], wav_seconds(p), who_key)
                    except Exception:
                        voice = None
            return segs, speaker_of(p), voice

    try:
        segs, speaker, voice = await asyncio.get_running_loop().run_in_executor(None, run)
    except Exception as e:
        return JSONResponse({"ok": False, "error": f"{type(e).__name__}: {e}"}, status_code=500)
    lines = []
    for s in segs:
        how = "，".join(x for x in (EMO_ZH.get(s["emotion"]), EVENT_ZH.get(s["event"])) if x)
        lines.append(f"（{how}）{s['text']}" if how else s["text"])
    return {"ok": True, "segments": segs, "text": "\n".join(l for l in lines if l.strip()), "speaker": speaker, "voice": voice}


def saved_wav(body):
    """收到的 wav 存成暫存檔（呼叫的人要刪）；回傳路徑"""
    fd, p = tempfile.mkstemp(prefix="xiaxi-sv-", suffix=".wav")
    with os.fdopen(fd, "wb") as f:
        f.write(body)
    return p


@app.post("/verify")
async def verify(request: Request):
    """只比聲紋：回傳 {ok, sim, owner}；沒錄聲紋 owner 是 None"""
    body = await request.body()
    p = saved_wav(body)
    try:
        sp = await asyncio.get_running_loop().run_in_executor(None, speaker_of, p)
    except Exception as e:
        return JSONResponse({"ok": False, "error": f"{type(e).__name__}: {e}"}, status_code=500)
    finally:
        os.remove(p)
    return {"ok": True, **(sp or {"sim": None, "owner": None})}


ENROLL_PAGE = """<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>星夢的聲紋</title><style>
:root{--bg:#f7f6f3;--fg:#222;--muted:#666;--card:#fff;--line:#ddd;--accent:#7c5cbf}
@media (prefers-color-scheme:dark){:root{--bg:#1b1b1d;--fg:#eee;--muted:#aaa;--card:#26262a;--line:#3a3a40;--accent:#a58ae0}}
body{background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,"Microsoft JhengHei",sans-serif;margin:0}
main{max-width:600px;margin:0 auto;padding:24px 16px}p{color:var(--muted)}blockquote{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:12px 0;padding:12px}
button{padding:10px 18px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:inherit;cursor:pointer}button:disabled{opacity:.5}
#s{margin-top:12px;white-space:pre-wrap}</style></head><body><main>
<h1>錄星夢的聲紋</h1><p>用平常跟她講話的麥克風，按「開始」後照平常的音量念下面這段（或隨便講），錄 20 秒自動停。錄好後語音頻道裡不像你的聲音就不會當成你說的，也不能打斷她。</p>
<blockquote>今天天氣還不錯，我剛吃完飯，等一下要去打遊戲。汀晚，你在幹嘛？昨天說的那件事我想了一下，還是覺得先不要急，慢慢來就好。對了，晚上要不要一起聽歌？</blockquote>
<button id="go">開始（20 秒）</button><div id="s"></div></main><script>
const S=document.getElementById('s'),B=document.getElementById('go'),SEC=20;
function wav(f,sr){const b=new DataView(new ArrayBuffer(44+f.length*2));const w=(o,t)=>{for(let i=0;i<t.length;i++)b.setUint8(o+i,t.charCodeAt(i))};
 w(0,'RIFF');b.setUint32(4,36+f.length*2,true);w(8,'WAVE');w(12,'fmt ');b.setUint32(16,16,true);b.setUint16(20,1,true);b.setUint16(22,1,true);
 b.setUint32(24,sr,true);b.setUint32(28,sr*2,true);b.setUint16(32,2,true);b.setUint16(34,16,true);w(36,'data');b.setUint32(40,f.length*2,true);
 for(let i=0;i<f.length;i++)b.setInt16(44+i*2,Math.max(-1,Math.min(1,f[i]))*32767,true);return b.buffer}
B.onclick=async()=>{B.disabled=true;try{const st=await navigator.mediaDevices.getUserMedia({audio:true});const ctx=new AudioContext({sampleRate:16000});
 const src=ctx.createMediaStreamSource(st),pr=ctx.createScriptProcessor(4096,1,1),buf=[];pr.onaudioprocess=e=>buf.push(new Float32Array(e.inputBuffer.getChannelData(0)));
 src.connect(pr);pr.connect(ctx.destination);for(let i=SEC;i>0;i--){S.textContent=`錄音中…還有 ${i} 秒`;await new Promise(r=>setTimeout(r,1000))}
 pr.disconnect();st.getTracks().forEach(t=>t.stop());const n=buf.reduce((a,b)=>a+b.length,0),all=new Float32Array(n);let o=0;for(const b of buf){all.set(b,o);o+=b.length}
 await ctx.close();S.textContent='存聲紋中…';const r=await(await fetch('/enroll',{method:'POST',headers:{'content-type':'audio/wav'},body:wav(all,16000)})).json();
 S.textContent=r.ok?`✅ 存好了（${r.pieces} 段，彼此相似度最低 ${r.consistency}；0.6 以上算穩）`:'❌ '+r.error}catch(e){S.textContent='❌ '+e}B.disabled=false};
</script></body></html>"""


@app.get("/enroll")
def enroll_page():
    """錄聲紋的網頁；回傳 HTML"""
    from fastapi.responses import HTMLResponse
    return HTMLResponse(ENROLL_PAGE)


@app.post("/enroll")
async def enroll(request: Request):
    """收星夢念的一段 wav（8 秒以上）：切成 4 秒一段各算聲紋、平均後存起來；回傳 {ok, pieces, consistency}"""
    body = await request.body()

    def run():
        p = saved_wav(body)
        try:
            with wave.open(p, "rb") as w:
                sr, x = w.getframerate(), np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
            if len(x) < sr * 8:
                raise ValueError("太短了，要 8 秒以上")

            if float(np.sqrt((x ** 2).mean())) < 0.005:
                raise ValueError("幾乎沒錄到聲音：檢查瀏覽器用的是不是你講話的那支麥克風，要在這台電腦前面錄")
            step = sr * 4
            embs = []
            for i in range(0, len(x) - step + 1, step):
                q = saved_wav(wav_bytes(x[i:i + step], sr))
                try:
                    embs.append(embed(q))
                finally:
                    os.remove(q)
            mean = np.mean(embs, axis=0)
            mean /= np.linalg.norm(mean) + 1e-9
            cons = min(float(e @ mean) for e in embs)
            if cons > 0.995:
                raise ValueError("每一段的聲音一模一樣，不像是人在講話（可能錄到的是靜音或雜訊），沒有存")
            os.makedirs(os.path.dirname(VOICEPRINT), exist_ok=True)
            with open(VOICEPRINT, "w", encoding="utf-8") as f:
                json.dump({"embedding": [round(float(v), 6) for v in mean], "pieces": len(embs), "consistency": round(cons, 3),
                           "at": time.strftime("%Y-%m-%d %H:%M:%S")}, f)
            return {"ok": True, "pieces": len(embs), "consistency": round(cons, 3)}
        finally:
            os.remove(p)

    try:
        return await asyncio.get_running_loop().run_in_executor(None, run)
    except Exception as e:
        return JSONResponse({"ok": False, "error": f"{type(e).__name__}: {e}"}, status_code=400)


@app.get("/health")
def health():
    """有沒有準備好；回傳 JSON"""
    voice, error = cosy_status if TTS == "cosyvoice" else (tts_ready.is_set() and rvc_ready.is_set(), "")
    return {"ok": True, "ready": voice and ears is not None, "listen": ears is not None, "speak": voice, "speakError": error, "tts": TTS, "voiceprint": owner_print() is not None, "sampleRate": AUDIO_SAMPLE_RATE, "defaults": DEFAULTS}


@app.post("/speak")
async def speak(req: dict):
    """一次性：回傳 48 kHz 單聲道 wav，標頭 X-Duration 是秒數；失敗回 JSON 錯誤"""
    text = str(req.get("text", "")).strip()
    if not text:
        return JSONResponse({"ok": False, "error": "沒有字"}, status_code=400)
    if len(text) > TEXT_MAX:
        return JSONResponse({"ok": False, "error": f"太長了，{TEXT_MAX} 字以內"}, status_code=400)
    if TTS == "cosyvoice":
        ready, error = cosy_status
        if not ready:
            return JSONResponse({"ok": False, "error": error or "合成（CosyVoice）還在開"}, status_code=503)
        return await cosy_speak({**req, "text": text})
    loop = asyncio.get_running_loop()
    fut = loop.create_future()
    job = Job("oneshot", {**req, "text": text}, lambda kind, payload: loop.call_soon_threadsafe(lambda: fut.done() or fut.set_result((kind, payload))))
    tts_jobs.put(job)
    kind, payload = await fut
    if kind == "error":
        return JSONResponse({"ok": False, "error": payload}, status_code=500)
    data, seconds = payload
    return Response(content=data, media_type="audio/wav", headers={"X-Duration": f"{seconds:.3f}", "X-Elapsed": f"{time.perf_counter() - job.t0:.2f}"})


@app.websocket("/stream")
async def stream(sock: WebSocket):
    """串流：收到 {text} 就一塊一塊回 float32 48 kHz（binary），說完回 {"type":"done"}；斷線就停；回傳 None"""
    await sock.accept()
    loop = asyncio.get_running_loop()
    try:
        while True:
            req = json.loads(await sock.receive_text())
            text = str(req.get("text", "")).strip()
            if not text:
                await sock.send_text(json.dumps({"type": "error", "message": "沒有字"}))
                continue
            if TTS == "cosyvoice":
                ready, error = cosy_status
                if not ready:
                    await sock.send_text(json.dumps({"type": "error", "message": error or "合成（CosyVoice）還在開"}, ensure_ascii=False))
                    continue
                await cosy_stream(sock, {**req, "text": text[:TEXT_MAX]})
                continue
            q: asyncio.Queue = asyncio.Queue()
            job = Job("stream", {**req, "text": text[:TEXT_MAX]}, lambda kind, payload: loop.call_soon_threadsafe(q.put_nowait, (kind, payload)))
            tts_jobs.put(job)
            try:
                while True:
                    kind, payload = await q.get()
                    if kind == "audio":
                        await sock.send_bytes(payload)
                    elif kind == "error":
                        await sock.send_text(json.dumps({"type": "error", "message": payload}, ensure_ascii=False))
                    elif kind == "done":
                        await sock.send_text(json.dumps({"type": "done", **payload}))
                        break
            except WebSocketDisconnect:
                job.cancel.set()
                raise
    except WebSocketDisconnect:
        pass


def start_cosy_bg():
    """背景開合成並監看自己開的程序。合成失敗保留聽寫，回傳 None。"""
    global cosy_status
    try:
        proc = start_cosy()
        cosy_status = (True, "")
        print(f"準備好了（cosyvoice）：http://127.0.0.1:{PORT}/health，試聽網頁 http://127.0.0.1:7863/", flush=True)
        if proc is None:
            return
        code = proc.wait()
        cosy_status = (False, exit_reason(COSY_LOG))
        print(f"{cosy_status[1]}（結束碼 {code}），聽寫照常", flush=True)
    except Exception as e:
        reason = str(e) if isinstance(e, CosyFailure) else "CosyVoice 啟動失敗"
        if isinstance(e, TimeoutError):
            reason = "CosyVoice 啟動逾時"
        cosy_status = (False, reason)
        print(f"CosyVoice 開不起來（{type(e).__name__}: {e}），只能聽、不能講", flush=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if TTS == "cosyvoice":

        # 現在先載入聽寫（約 15 秒）、開門，CosyVoice 等聽寫載完才在背景開——不同時載入：vLLM 開機時量整張顯示卡用了多少來算自己能用多少，
        # 聽寫在它量的時候載入會被算到它頭上。合成還沒好時 /stream、/speak 照實回錯，Discord／QQ 那邊改發文字
        load_ears()
        threading.Thread(target=start_cosy_bg, daemon=True).start()
        print(f"聽寫準備好了：http://127.0.0.1:{PORT}/health（合成還在開，約 1～2 分鐘）", flush=True)
    else:
        threading.Thread(target=rvc_worker, daemon=True).start()
        rvc_ready.wait()
        threading.Thread(target=tts_worker, daemon=True).start()
        tts_ready.wait()
        load_ears()
        print(f"準備好了（{TTS}）：http://127.0.0.1:{PORT}/health", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
