"""FR-32　一次驗證一個全新的暫存根，未完成的輪次僅供續練。"""
import io
import json
import hashlib
from pathlib import Path
import random
import re
import tempfile

import numpy as np
import torch

import safe_write
from . import dataset
from .learn import SETTINGS
from .model import Policy, signature
from .schema import CONTRACT, FINGERPRINT, digest


# 只為本套件的實作計指紋，回傳各原始碼的 SHA-256。
def sources():
    return {p.name: safe_write.sha256(p) for p in sorted(Path(__file__).parent.glob('*.py'))
            if not p.name.startswith('test_')}


# 驗證形狀、型別與數值，不讓載入器自動轉型，無回傳。
def tensor(t, ref):
    if (not isinstance(t, torch.Tensor) or t.device.type != 'cpu' or t.layout != torch.strided
            or t.shape != ref.shape or t.dtype != ref.dtype or not torch.isfinite(t).all()):
        raise ValueError('不相容或非有限張量')


# 驗證暫存路徑不重導至正式目錄，回傳確切的隔離根。
def isolated(root):
    temp = Path(tempfile.gettempdir()).resolve()
    project = Path(__file__).resolve().parents[3]
    if not root.is_absolute() or root.parent != temp or not re.fullmatch('policy-v1-[a-zA-Z0-9_-]+', root.name):
        raise ValueError('只能使用系統暫存下的獨立 policy-v1 目錄')
    if root.is_relative_to(project.parent) or root.resolve() != root or root.is_symlink():
        raise ValueError('拒絕正式路徑或連結')
    return root


class Storage:
    # 建立全新的隔離根，或核對既有的本期測試根後重開，無回傳。
    def __init__(self, root, *, reopen=False):
        self.root = isolated(root)
        self.runs = root/'models'/'runs'
        self.code = sources()
        self.data = dataset.audit(dataset.partitions())
        self.spec = dict(schema=FINGERPRINT, code=self.code, data=self.data, settings=SETTINGS,
                         torch=str(torch.__version__), numpy=str(np.__version__), kind='policy-v1')
        if reopen:
            if self.runs.resolve() != self.runs or not self.runs.is_dir():
                raise ValueError('找不到隔離輪次')
        else:
            if not root.exists():
                root.mkdir()
            if any(root.iterdir()):
                raise ValueError('隔離根須為全新空目錄')
            self.runs.mkdir(parents=True)

    # 以顯式根目錄建立獨立輪次，回傳路徑並記錄凍結契約。
    def run(self):
        if self.runs.resolve() != self.runs:
            raise ValueError('隔離目錄已改向')
        folder = Path(safe_write.new_run('policy-v1', root=str(self.runs)))
        self.write(folder, 'contract.json', dict(spec=self.spec, contract=CONTRACT))
        return folder

    # 限本次隔離根內這一輪的單一檔名，回傳經核對的直屬路徑。
    def path(self, run, name):
        if (run.parent != self.runs or not re.fullmatch(r'policy-v1-[0-9-]+', run.name)
                or not re.fullmatch(r'[a-z][a-z0-9_-]*[.](json|pt)', name)):
            raise ValueError('輪次或檔名錯誤')
        p = run/name
        if p.resolve() != p or p.is_symlink() or (p.exists() and (not p.is_file() or p.stat().st_nlink != 1)):
            raise ValueError('隔離檔案不可重導')
        return p

    # 排他落盤，不接受完成後追加，無回傳。
    def write(self, run, name, data):
        p = self.path(run, name)
        if self.path(run, 'run.json').exists() or name == 'run.json':
            raise ValueError('不可改寫已完成的輪次')
        with safe_write.new_file(str(p)) as f:
            json.dump(data, f, ensure_ascii=False, sort_keys=True, allow_nan=False)

    # 只讀隔離區的完整 JSON，回傳其內容。
    def read(self, run, name):
        p = self.path(run, name)
        if not p.is_file() or p.stat().st_size > 16_000_000:
            raise ValueError('輪次檔案缺少或超量')
        return json.loads(p.read_text(encoding='utf-8'))

    # 先寫張量及優化器，再以獨立清單提交檢查點，回傳供追溯的識別。
    def save(self, run, name, net, optimizer, step, rng, parent):
        path = self.path(run, name+'.pt')
        if self.path(run, 'run.json').exists():
            raise ValueError('不可追加檢查點')
        meta = dict(spec=self.spec, name=name, step=step, source=parent, model=signature(net))
        state = dict(meta=meta, model=net.state_dict(), optimizer=optimizer.state_dict(),
                     python=random.getstate(), numpy=rng.bit_generator.state, torch=torch.get_rng_state())
        with safe_write.new_file(str(path), binary=True) as f:
            torch.save(state, f)
        record = dict(meta=meta, file=path.name, sha256=safe_write.sha256(path))
        self.write(run, name+'.json', record)
        return record

    # 核對完整的版本、資料及張量，回傳新網路、優化器、進度與亂數源。只有續練允許無完成標記。
    def restore(self, run, name, *, resume=False, in_round=False):
        if in_round:
            raise ValueError('局中禁止切換')
        completed = self.path(run, 'run.json').exists()
        if completed or not resume:
            manifest = self.read(run, 'run.json')
            if manifest['saved'] is not True or manifest['kind'] != 'policy-v1' or name not in manifest['checkpoints']:
                raise ValueError('不是完整版本')
        record = self.read(run, name+'.json')
        if completed and digest(record) != manifest['checkpoints'][name]:
            raise ValueError('版本清單不符')
        meta = record['meta']
        if (meta['spec'] != self.spec or meta['name'] != name or record['file'] != name+'.pt'
                or type(meta['step']) is not int or not 0 <= meta['step'] <= 1000000
                or not re.fullmatch('[a-f0-9]{64}', meta['source'])):
            raise ValueError('資料、來源或版本不相容')
        path = self.path(run, record['file'])
        if path.stat().st_size > 16_000_000:
            raise ValueError('檢查點過大')
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != record['sha256']:
            raise ValueError('檢查點損毀')
        state = torch.load(io.BytesIO(raw), map_location='cpu', weights_only=True)
        if state['meta'] != meta:
            raise ValueError('檢查點來源不符')
        with torch.random.fork_rng(devices=[]):
            net = Policy()
        for key, expected in net.state_dict().items():
            tensor(state['model'][key], expected)
        net.load_state_dict(state['model'], strict=True)
        if signature(net) != meta['model']:
            raise ValueError('張量指紋錯誤')
        optim = torch.optim.Adam(net.parameters(), lr=SETTINGS['lr'])
        opt = state['optimizer']
        if opt['param_groups'] != optim.state_dict()['param_groups']:
            raise ValueError('優化器規格不符')
        params = list(net.parameters())
        for i, entry in opt['state'].items():
            if type(i) is not int or not 0 <= i < len(params) or set(entry) != {'step', 'exp_avg', 'exp_avg_sq'}:
                raise ValueError('優化器目錄不符')
            tensor(entry['step'], torch.tensor(0.))
            if not 0 <= entry['step'].item() <= meta['step'] or (entry['exp_avg_sq'] < 0).any():
                raise ValueError('優化器進度錯誤')
            for key in ('exp_avg', 'exp_avg_sq'):
                tensor(entry[key], params[i])
        if meta['step'] and not opt['state']:
            raise ValueError('缺優化器狀態')
        optim.load_state_dict(opt)
        rng = np.random.default_rng(0)
        rng.bit_generator.state = state['numpy']
        random.Random().setstate(state['python'])
        tensor(state['torch'], torch.get_rng_state())
        torch.Generator().set_state(state['torch'])
        if resume:
            random.setstate(state['python'])
            torch.set_rng_state(state['torch'])
        return net, optim, meta['step'], rng

    # 所有階段驗證結束後才提交完成標記，回傳標記位置。
    def finish(self, run, records, **metrics):
        self.path(run, 'run.json')
        keys = {r['meta']['name']: digest(r) for r in records}
        if not keys:
            raise ValueError('沒有已提交的權重')
        for name in keys:
            record = self.read(run, name+'.json')
            if digest(record) != keys[name] or safe_write.sha256(self.path(run, name+'.pt')) != record['sha256']:
                raise ValueError('完成前檢查點已變動')
        return safe_write.finish(str(run), kind='policy-v1', saved=True, checkpoints=keys,
                                 file=records[-1]['file'], **metrics)
