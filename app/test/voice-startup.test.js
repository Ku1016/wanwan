
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';


function check(t, script) {
  const cwd = fileURLToPath(new URL('../voice/', import.meta.url));
  const run = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-B', '-X', 'utf8', '-'], {
    cwd, input: script, encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  if (run.error?.code === 'ENOENT') return t.skip('這台沒有 Python');
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
}

test('FR-28：CosyVoice 以完整上下文配置快取，保留精度和手動比例', t => check(t, String.raw`
from cosy_startup import cache_options
opts = cache_options({})
assert opts.keys() == {"num_gpu_blocks_override", "block_size"}
n = opts["num_gpu_blocks_override"]
assert opts["block_size"] == 16 and (n - int(n * 0.01)) * 16 >= 32768
assert n * 16 * 12288 < 400 * 1024**2
assert cache_options({"CV_VLLM_FRAC":"0.22", "CV_VLLM_MAXLEN":"4096"}) == {"gpu_memory_utilization":0.22, "max_model_len":4096}
assert cache_options({"CV_VLLM_FRAC":"0.2"}) == {"gpu_memory_utilization":0.2}
assert cache_options({"CV_VLLM_MAXLEN":"4096"})["max_model_len"] == 4096
`));

test('FR-28：合成啟動中退出立即報錯，只公開固定原因，仍在跑才等到逾時', t => check(t, String.raw`
import tempfile, subprocess
from pathlib import Path
from unittest.mock import Mock
from cosy_startup import wait_for_cosy
with tempfile.TemporaryDirectory() as folder:
    log = Path(folder) / "fake.log"
    for error, expected in [("No available memory for the cache blocks.", "顯存快取不足"),
                            ("CUDA out of memory", "顯存不足"), ("unrelated", "退出")]:
        log.write_text("private " + error, encoding="utf-8")
        p = Mock()
        p.poll.return_value = 1
        check = Mock(return_value=False)
        try:
            wait_for_cosy(p, check, log, 600)
            assert False
        except RuntimeError as e:
            assert expected in str(e) and "private" not in str(e)
        check.assert_not_called()
        p.wait.assert_not_called()
    p.poll.return_value = None
    p.wait.return_value = 0
    try:
        wait_for_cosy(p, lambda: False, log, 600)
        assert False
    except RuntimeError as e:
        assert "退出" in str(e)
    p.wait.side_effect = subprocess.TimeoutExpired("cosy", 2)
    wait_for_cosy(p, Mock(side_effect=[False, True]), log, 600)
    try:
        wait_for_cosy(p, lambda: False, log, 0)
        assert False
    except TimeoutError as e:
        assert "逾時" in str(e)
`));

test('FR-28：合成失敗後健康檢查、整段和串流都報同一原因，聽寫不中斷', t => check(t, String.raw`
import asyncio, json, os, sys, tempfile
from pathlib import Path
from unittest.mock import AsyncMock, Mock
os.environ["XIAXI_TTS"] = "cosyvoice"
for name in ["numpy", "torch", "soxr", "uvicorn", "zhconv", "voices", "sound_alike", "fastapi", "fastapi.responses"]:
    sys.modules[name] = Mock()
app = sys.modules["fastapi"].FastAPI.return_value
app.get = app.post = app.websocket = lambda route: lambda fn: fn
import server as s
s.ears = object()
s.owner_print = lambda: None
s.JSONResponse = lambda body, status_code: (status_code, body)
s.WebSocketDisconnect = EOFError
assert s.health()["listen"] and not s.health()["speak"] and not s.health()["speakError"]
with tempfile.TemporaryDirectory() as folder:
    s.COSY_LOG = Path(folder) / "test.log"
    s.cosy_health = lambda: False
    p = Mock()
    p.poll.return_value = 1
    # 模擬合成載入失敗，只有暫存的紀錄會被開啟。
    def launch(*args, stdout, **kwargs):
        stdout.write("No available memory for the cache blocks.")
        return p
    s.subprocess.Popen = launch
    s.start_cosy_bg()
    h = s.health()
    assert h["listen"] and not h["ready"] and not h["speak"]
    assert "顯存快取不足" in h["speakError"]
    status, reply = asyncio.run(s.speak({"text":"測試"}))
    assert status == 503 and reply["error"] == h["speakError"]
    sock = AsyncMock()
    sock.receive_text.side_effect = ['{"text":"測試"}', EOFError()]
    asyncio.run(s.stream(sock))
    assert json.loads(sock.send_text.call_args.args[0])["message"] == h["speakError"]
    # 模擬就緒後退出，等待期間應該能說話。
    def exit_after_ready():
        assert s.health()["ready"] and not s.health()["speakError"]
        return 1
    s.start_cosy = lambda: p
    p.wait.side_effect = exit_after_ready
    s.start_cosy_bg()
    assert not s.health()["speak"] and s.health()["listen"] and s.health()["speakError"]
    s.start_cosy = Mock(side_effect=RuntimeError("private data"))
    s.start_cosy_bg()
    assert s.health()["speakError"] == "CosyVoice 啟動失敗"
`));
