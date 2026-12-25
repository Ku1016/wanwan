"""FR-32　Windows 單次隔離驗證。無參數不建立權重、預算帳或驗收題。"""
from pathlib import Path
import ctypes
import hashlib
import json
import os
import stat
import sys
import tempfile
import time

from policy_v1.__main__ import limits,ledger_path,bounded

NAME='policy-v1-walk-890-65bf26144a85'
LABEL='walk-v13'
CAP=250
FIRST='policy-v1-walk-889-7f19ff5d853b'
FIRST_HASH='28e256f96d590ea73b3423995d89078634d71c3d2a98b33daf3e163e336ad742'
FIRST_SECONDS=31.610
WALL=262


# 由 Windows 的本機應用程式資料夾錨定根，拒絕環境改向、目錄接合點及符號連結。
def trial_root():
    if sys.platform!='win32':
        raise RuntimeError('只支援 Windows 隔離驗證')
    value=ctypes.create_unicode_buffer(32768)
    if ctypes.WinDLL('shell32').SHGetFolderPathW(None,0x1c,None,0,value)!=0 or not value.value:
        raise RuntimeError('無法核對 Windows 暫存根')
    local=Path(value.value)
    temp=local/'Temp'
    if (not local.is_absolute() or Path(os.environ.get('LOCALAPPDATA',''))!=local
            or any(os.environ.get(k) and Path(os.environ[k])!=temp for k in ('TMPDIR','TEMP','TMP'))
            or temp.resolve()!=temp or Path(tempfile.gettempdir())!=temp
            or any(p.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT for p in (local,temp))):
        raise ValueError('暫存根與 Windows 實際路徑不符')
    root=temp/NAME
    ledger_path(root)
    return root


# 修正批只接受本次另行核准的執行。首輪的排他票據及原始結案帳均不可更改。
def require_approval():
    if os.environ.get('WANWAN_FR32_APPROVED_RUN')!=NAME:
        raise PermissionError('第十六期修正批須另行授權')
    first=trial_root().with_name(FIRST)
    ledger=ledger_path(first)
    ticket=first.with_suffix('.once')
    if (any(not p.is_file() or p.resolve()!=p or p.stat().st_nlink!=1 for p in (ledger,ticket))
            or ticket.read_text(encoding='ascii')!=LABEL):
        raise RuntimeError('缺少首輪票據或結案帳')
    raw=ledger.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=FIRST_HASH:
        raise RuntimeError('首輪總帳有異動')
    start,end=map(json.loads,raw.splitlines())
    if (start['label']!=LABEL or end['event']!='end' or end['status']!=1
            or not 0<end['elapsed']<=FIRST_SECONDS or not CAP<WALL or WALL+FIRST_SECONDS>300):
        raise RuntimeError('原始結案或剩餘時間核對失敗')


# 正式票據排他建立，即使尚未產生模型或工作提前中止也禁止重試。
def claim():
    require_approval()
    root=trial_root()
    if any(os.path.lexists(p) for p in (root,root.with_suffix('.budget.jsonl'),root.with_suffix('.budget.lock'))):
        raise ValueError('隔離根或帳已存在')
    with root.with_suffix('.once').open('x',encoding='ascii') as f:
        f.write(LABEL)
        f.flush()
        os.fsync(f.fileno())
    return root


# 查核目前程序是否已納入 Windows 工作物件，回傳布林值。
def in_job():
    job=ctypes.c_int()
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    return bool(kernel.IsProcessInJob(ctypes.c_void_p(-1),None,ctypes.byref(job)) and job.value)


# 只接受本次監督程序持鎖、已入帳並納入工作物件的 Windows 子程序。
def authorized(root,owner):
    require_approval()
    if root!=trial_root() or os.path.lexists(root):
        raise RuntimeError('不是全新的第十六期根')
    ledger=ledger_path(root)
    lock=ledger.with_suffix('.lock')
    ticket=root.with_suffix('.once')
    if any(not p.is_file() or p.resolve()!=p or p.stat().st_nlink!=1 for p in (ledger,lock,ticket)):
        raise RuntimeError('單次驗證依據不足')
    events=ledger.read_text(encoding='utf8').splitlines()
    entry=json.loads(events[0]) if len(events)==1 else {}
    if (not in_job()
            or int(lock.read_text())!=owner or ticket.read_text(encoding='ascii')!=LABEL
            or entry.get('event')!='start' or entry.get('label')!=LABEL or entry.get('cap')!=CAP
            or not 0<=time.monotonic()-entry['start']<CAP or entry.get('gpu') is not False
            or entry.get('priority')!='BelowNormal' or not 1<=entry['cores']<=4 or entry['mask'].bit_count()!=entry['cores'] or entry['threads']!=1):
        raise RuntimeError('限額或識別不一致')


# 資源限制先於數值庫，驗證一次後只輸出摘要，不在同一工作重選或重跑。
def worker(owner):
    limits()
    root=trial_root()
    authorized(root,owner)
    from .experiment import verify
    print(json.dumps(verify(root,owner),allow_nan=False),flush=True)


# 保留十二秒供外層啟動及結束，工作物件另有五秒收尾保留。
def main():
    if sys.argv[1:]!=['verify-once']:
        print('第十六期離線走位。verify-once 僅供已另行核准的一次驗證。')
        return
    require_approval()
    limits()
    root=claim()
    return bounded(root,CAP,LABEL,['-c','import sys; from walk_v13.__main__ import worker; worker(int(sys.argv[1]))',
                                    str(os.getpid())])


if __name__=='__main__':
    raise SystemExit(main())
