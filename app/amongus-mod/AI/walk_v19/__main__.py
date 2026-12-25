"""FR-32　Windows 單次隔離驗證。無參數不建立權重、預算帳或驗收題。"""
from pathlib import Path
import ctypes
import json
import os
import stat
import sys
import tempfile
import time

from policy_v1.__main__ import limits,ledger_path,bounded,child

NAME='policy-v1-walk-897-12f0117d82ca'
LABEL='walk-v19'
CAP=285
WALL=297
OPTIONS=('standard','strict')


# 審核條件必須事先選定，沒有預設值，也不在驗證後重選。
def selection():
    mode=os.environ.get('WANWAN_FR32_GATE')
    if mode not in OPTIONS:
        raise PermissionError('未指定核可的第二十二期門檻')
    return mode


# 只接受事前明示的線索，缺項時不退回預設值。
def cue():
    value=os.environ.get('WANWAN_FR32_CUE')
    if value not in ('time','history'):
        raise PermissionError('未指定第二十二期的可用線索')
    return value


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


# 專用識別碼只用於本期，不讀取前期票據或模型。
def require_approval():
    if os.environ.get('WANWAN_FR32_APPROVED_RUN')!=NAME:
        raise PermissionError('第二十二期須單次授權')
    selection()
    cue()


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
        raise RuntimeError('不是全新的第二十二期根')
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


# 內層只准在外層的工作物件中領一次票據，預算帳保留五秒收尾。
def supervise():
    if not in_job():
        raise RuntimeError('缺少外層時限監督')
    limits()
    root=claim()
    return bounded(root,CAP,LABEL,['-c','import sys; from walk_v19.__main__ import worker; worker(int(sys.argv[1]))',
                                    str(os.getpid())])


# 外層從入口計時，超時只停止本次工作物件及其子程序。
def main():
    deadline=time.monotonic()+WALL
    if sys.argv[1:]!=['verify-once']:
        print('第二十二期離線走位。verify-once 僅供已另行核准的一次驗證。')
        return
    require_approval()
    limits()
    return child(['-c','from walk_v19.__main__ import supervise; raise SystemExit(supervise())'],deadline)


if __name__=='__main__':
    raise SystemExit(main())
