"""FR-32　標準輸入輸出的隔離推論或一次性限時驗證。"""
from pathlib import Path
import ctypes
import json
import os
import struct
import sys
import tempfile

from policy_v1.__main__ import limits, bounded, ledger_path

NAME = 'policy-v1-walk-875-a97524c85e36'


# 只准本機用戶原本的暫存根，拒絕用改動 TEMP 的方式另開預算帳。
def trial_root():
    temp=Path(tempfile.gettempdir())
    if temp!=Path(os.environ['LOCALAPPDATA'])/'Temp':
        raise RuntimeError('暫存根已改變')
    return temp/NAME


# 預算帳或單次票據存在就拒絕。啟動失敗仍保留票據。
def claim(root):
    if root.name!=NAME or root.exists() or root.is_symlink() or root.with_suffix('.budget.jsonl').exists():
        raise ValueError('本次驗證已使用或路徑不符')
    with root.with_suffix('.once').open('x',encoding='ascii') as f:
        f.write('walk-v2')
        f.flush()
        os.fsync(f.fileno())


# 從匿名管道收齊一份資料，截斷一律中止。
def exact(stream, n):
    data=bytearray()
    while len(data)<n:
        part=stream.read(n-len(data))
        if not part:
            raise ValueError('走位封包截斷')
        data.extend(part)
    return bytes(data)


# 隔離推論使用未訓練策略，只能回傳一個當幀合法方向。跳幀與切換目標重設記憶。
def serve(source, sink):
    import torch
    from .motion import Policy, choose
    torch.set_num_threads(1)
    torch.random.default_generator.manual_seed(875)
    net=Policy().eval()
    previous=None
    last=0
    h=None
    sink.write(bytes([2]))
    sink.flush()
    while True:
        first=source.read(1)
        if not first:
            return
        if struct.unpack('>i',first+exact(source,3))[0]!=56:
            raise ValueError('走位長度不符')
        w=struct.unpack('>14i',exact(source,56))
        scope,seq=w[2:6],w[6]
        if (w[:2]!=(2,3) or min(scope)<=0 or seq<=last or
                previous and (scope[:3]!=previous[:3] or scope[3]<previous[3])):
            raise ValueError('版本、代次或序號不符')
        if previous!=scope or seq!=last+1:
            h=None
        action,_,_,h=choose(net,w[7:],h)
        sink.write(struct.pack('>9i',32,2,4,*scope,seq,action))
        sink.flush()
        previous,last=scope,seq


# 僅允許被 Windows 監督程序建立且已入帳的本次工作執行一次更新。
def authorized(root, owner):
    if root!=trial_root() or root.exists():
        raise RuntimeError('不是本次隔離驗證')
    ledger=ledger_path(root)
    lines=ledger.read_text(encoding='utf8').splitlines()
    # Windows venv 會插入啟動器，受管身分按監督者鎖與工作物件核對，不能猜直屬父程序。
    job=ctypes.c_int()
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    if (not kernel.IsProcessInJob(ctypes.c_void_p(-1),None,ctypes.byref(job)) or not job.value
            or len(lines)!=1 or json.loads(lines[0]).get('event')!='start'
            or json.loads(lines[0]).get('label')!='walk-v2'
            or root.with_suffix('.once').read_text(encoding='ascii')!='walk-v2'
            or int(ledger.with_suffix('.lock').read_text())!=owner):
        raise RuntimeError('缺少本次受管驗證')


# 進入數值庫前重查計時者、資源限制與全新根。
def worker(owner):
    limits()
    root=trial_root()
    authorized(root,owner)
    from .training import verify
    print(json.dumps(verify(root,owner),allow_nan=False),flush=True)


# 不接受外部的模型、資料或輸出路徑，無參數只印出用法。
def main():
    if sys.argv[1:]==['infer']:
        limits()
        serve(sys.stdin.buffer,sys.stdout.buffer)
    elif sys.argv[1:]==['verify-once']:
        limits()
        root=trial_root()
        ledger_path(root)
        claim(root)
        return bounded(root, 295, 'walk-v2',
                       ['-c','import sys; from walk_v2.__main__ import worker; worker(int(sys.argv[1]))',str(os.getpid())])
    else:
        print('infer 為隔離推論。verify-once 僅限本次已另行核准的隔離驗證。')


if __name__=='__main__':
    raise SystemExit(main())
