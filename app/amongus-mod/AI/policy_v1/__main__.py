"""FR-32　預設只顯示說明。Windows 監督程序在任何數值庫載入前限制子程序。"""
import argparse
import ctypes as c
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time


# 驗證使用者明示的全新隔離根名，回傳獨立於各次產物的預算帳路徑。
def ledger_path(root):
    temp = Path(tempfile.gettempdir()).resolve()
    if (root.parent != temp or not root.is_absolute() or root.resolve() != root
            or root.is_relative_to(Path(__file__).resolve().parents[4])
            or not re.fullmatch('policy-v1-[A-Za-z0-9_-]+', root.name)):
        raise ValueError('須用系統暫存根直屬的全新 policy-v1-名稱')
    return root.with_suffix('.budget.jsonl')


# 設好 Windows 低優先序、最多四個可用核心和數值庫環境，回傳實際限制。
def limits():
    if sys.platform != 'win32':
        raise RuntimeError('目前只有 Windows 監督程序')
    k, own = c.WinDLL('kernel32', use_last_error=True), c.c_void_p(-1)
    current, system = c.c_size_t(), c.c_size_t()
    if not k.GetProcessAffinityMask(own, c.byref(current), c.byref(system)):
        raise c.WinError(c.get_last_error())
    mask = current.value
    while mask.bit_count() > 4:
        mask &= mask-1
    if not k.SetPriorityClass(own, 0x4000) or not k.SetProcessAffinityMask(own, c.c_size_t(mask)):
        raise c.WinError(c.get_last_error())
    if (not k.GetProcessAffinityMask(own, c.byref(current), c.byref(system))
            or current.value != mask or k.GetPriorityClass(own) != 0x4000):
        raise RuntimeError('無法落實資源限制')
    for key in ('OMP_NUM_THREADS', 'MKL_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'NUMEXPR_NUM_THREADS'):
        os.environ[key] = '1'
    for key in ('CUDA_VISIBLE_DEVICES', 'HIP_VISIBLE_DEVICES', 'ROCR_VISIBLE_DEVICES'):
        os.environ[key] = ''
    return dict(mask=mask, cores=mask.bit_count(), priority='BelowNormal', threads=1, gpu=False)


# 只控制本次新建的 Windows 工作物件。先暫停建立再納管才執行，回傳結束碼。
def child(command, deadline):
    import _winapi
    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.CreateJobObjectW.restype = c.c_void_p
    job = c.c_void_p(kernel.CreateJobObjectW(None, None))
    if not job:
        raise c.WinError(c.get_last_error())
    process = thread = None
    assigned = False
    try:
        # JOBOBJECT_EXTENDED_LIMIT_INFORMATION 的 LimitFlags，關閉最後一個把手即停子樹。
        limits_buf = c.create_string_buffer(144 if c.sizeof(c.c_void_p) == 8 else 112)
        c.c_uint32.from_buffer(limits_buf, 16).value = 0x2000
        if not kernel.SetInformationJobObject(job, 9, limits_buf, len(limits_buf)):
            raise c.WinError(c.get_last_error())
        cmd = subprocess.list2cmdline([sys.executable, '-B', *command])
        process, thread, _, _ = _winapi.CreateProcess(sys.executable, cmd, None, None, True,
                                                       0x4000 | 4, None, None, subprocess.STARTUPINFO())
        assigned = bool(kernel.AssignProcessToJobObject(job, c.c_void_p(process)))
        if not assigned or kernel.ResumeThread(c.c_void_p(thread)) == -1:
            raise c.WinError(c.get_last_error())
        milliseconds = max(0, int((deadline-time.monotonic())*1000))
        if _winapi.WaitForSingleObject(process, milliseconds) != 0:
            raise TimeoutError('驗證超時，停止本次子程序')
        return _winapi.GetExitCodeProcess(process)
    finally:
        if process is not None:
            if assigned:
                kernel.TerminateJobObject(job, 124)
            else:
                _winapi.TerminateProcess(process, 124)
            _winapi.WaitForSingleObject(process, _winapi.INFINITE)
            _winapi.CloseHandle(thread)
            _winapi.CloseHandle(process)
        kernel.CloseHandle(job)


# 逐筆寫入、同步落盤，回傳無。未結案的帳不准再啟動。
def record(log, item):
    log.write(json.dumps(item, ensure_ascii=False, allow_nan=False)+'\n')
    log.flush()
    os.fsync(log.fileno())


# 共用不可重置的時限。先鎖、先入帳、事後扣完整牆鐘，回傳子程序結束碼。
def bounded(root, seconds, label, command):
    limits_used = limits()
    ledger = ledger_path(root)
    if not 1 <= seconds <= 300 or ledger.is_symlink() or ledger.resolve() != ledger:
        raise ValueError('驗證預算或路徑不合法')
    lock = ledger.with_suffix('.lock')
    with lock.open('x') as owner:
        owner.write(str(os.getpid()))
    try:
        with ledger.open('a+', encoding='utf-8') as log:
            log.seek(0)
            items = [json.loads(line) for line in log]
            if len(items) % 2 or any(event['event'] != ('end' if i % 2 else 'start')
                                    for i, event in enumerate(items)):
                raise RuntimeError('預算帳未結案，禁止繼續')
            used = sum(x['elapsed'] for x in items[1::2])
            allowed = min(seconds, 300.-used)
            if not 0 <= used < 300 or allowed <= 5 or not (used+allowed <= 300.000001):
                raise RuntimeError('剩餘驗證額度不足')
            start = time.monotonic()
            record(log, dict(event='start', label=label, start=start, cap=allowed, **limits_used))
            status = 'interrupted'
            try:
                status = child(command, start+allowed-5.)
                return status
            finally:
                duration = time.monotonic()-start
                end = dict(event='end', label=label, status=status, elapsed=duration,
                           used=used+duration, remaining=300.-used-duration)
                record(log, end)
                print(json.dumps(end), flush=True)
    finally:
        lock.unlink()


# 受管子程序先覆核環境再載入數值庫，回傳無。
def worker(root, seconds, account=None):
    print(json.dumps(limits()), flush=True)
    from .pipeline import verify
    report = verify(Path(root), dict(limit_seconds=seconds, total_cap=300, ledger=ledger_path(Path(account or root)).name))
    print(json.dumps(report, ensure_ascii=False, allow_nan=False), flush=True)


# CLI 僅允許純合成的限時驗證，回傳結束碼。
def main():
    parser = argparse.ArgumentParser(description='FR-32 離線合成管線。更新測試權重前須獲明確授權。')
    verify = parser.add_subparsers(dest='action').add_parser('verify', help='隔離驗證一次，不採用結果')
    verify.add_argument('--root', type=Path, required=True, help='暫存目錄下全新 policy-v1-名稱')
    verify.add_argument('--seconds', type=int, choices=range(6, 301), metavar='6..300', required=True)
    args = parser.parse_args()
    if not args.action:
        parser.print_help()
        return 0
    ledger_path(args.root)
    if args.root.exists():
        parser.error('根目錄已存在，拒絕重用')
    return bounded(args.root, args.seconds, 'policy-v1',
                   ['-c', 'import sys; from policy_v1.__main__ import worker; worker(sys.argv[1], int(sys.argv[2]))',
                    str(args.root), str(args.seconds)])


if __name__ == '__main__':
    raise SystemExit(main())
