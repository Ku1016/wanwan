"""FR-28：CosyVoice 的快取配置與啟動檢查，兩邊只用 Python 標準庫。"""
import math
import os
import subprocess
import time


class CosyFailure(RuntimeError):
    """只裝可以顯示在工作台的合成失敗原因。"""


def cache_options(env):
    """回傳 vLLM 的快取參數。指定比例或另選模型時沿用原本的估算方式。"""
    length = int(env.get("CV_VLLM_MAXLEN", "0"))
    opts = {"max_model_len": length} if length else {}
    if "CV_VLLM_FRAC" in env or "CV_MODEL" in env:
        return {**opts, "gpu_memory_utilization": float(env.get("CV_VLLM_FRAC", "0.2"))}
    # 一次只念一句。預設模型每 token 的 K、V 各佔 24 層 × 2 頭 × 64 維 × 2 bytes。

    blocks = math.ceil((length or 32768) / 16 / 0.99)
    return {**opts, "block_size": 16, "num_gpu_blocks_override": blocks}


def exit_reason(log_path):
    """只從這次合成的紀錄尾端辨認已知錯誤，回傳可公開的簡短原因。"""
    try:
        with open(log_path, "rb") as log:
            end = log.seek(0, os.SEEK_END)
            log.seek(max(0, end - 16384))
            tail = log.read().lower()
        if b"no available memory for the cache blocks" in tail or b"stored in kv cache" in tail:
            return "合成的顯存快取不足"
        if b"cuda out of memory" in tail or b"cuda error: out of memory" in tail:
            return "合成時顯存不足"
    except OSError:
        pass
    return "CosyVoice 程序已退出"


def wait_for_cosy(process, healthy, log_path, wait_s):
    """等到合成就緒回傳 None。子程序一退出就報錯，仍在執行才等下一次檢查。"""
    deadline = time.monotonic() + wait_s
    while process.poll() is None:
        if healthy() and process.poll() is None:
            return
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("CosyVoice 啟動逾時")
        try:
            process.wait(timeout=min(2, remaining))
            break
        except subprocess.TimeoutExpired:
            continue
    raise CosyFailure(exit_reason(log_path))
