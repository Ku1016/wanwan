"""FR-32　只有內建生成器能提供合成局。舊回放不進資料集。"""
from dataclasses import asdict, dataclass
from enum import Enum
import json
from itertools import product
from pathlib import Path

from .schema import digest


class Source(Enum):
    DEMO = 'demo'
    DEV = 'dev'
    SELECT = 'select'
    REGRESSION = 'regression'
    FIXTURE = 'fixture'
    SEALED = 'sealed'


# 正式配對至少一條長度一的支線。預檢、開發及舊批次的每條支線都至少長二。
HELD_SHAPES = tuple(d for d in product(range(1, 5), repeat=3) if min(d) == 1 and max(d) >= 3)
WAIT = (0, 5, 12, 17)


@dataclass(frozen=True)
class Receipt:
    press: int
    death: int
    done_at: int
    ready_at: int
    observed: int
    grant_at: int
    planner_ms: int | None
    branch: str
    then: str
    room: int | None
    destination: int | None


@dataclass(frozen=True)
class Case:
    seed: int
    origin: str
    template: str
    split: str
    source: Source
    layout: str
    family: str
    role: str
    rival: str
    intent: str
    distances: tuple
    weather: tuple
    mirrored: bool
    meeting: int
    door: int
    receipt: Receipt | None


# 回傳可真正改變轉移的內容，識別碼、種子與切分名稱不參與去重。
def content(s):
    return digest([s.layout, s.family, s.role, s.rival, s.intent, s.distances, s.weather,
                   s.mirrored, s.meeting, s.door, asdict(s.receipt) if s.receipt else None])


# 用時槽獨立生成外部事件，回傳同一局不同策略共用的數值。
def draw(seed, source, slot):
    return int(digest([seed, source, slot])[:12], 16)


# 依獨立生成配方建立一整局，回傳不可變條件。局號不傳入網路。
def case(i=0, split='dev', seed=32, *, shape=None):
    source = Source(split)
    held = source in (Source.SEALED, Source.FIXTURE)
    origin = digest([split, i, seed])
    layout = 'islands' if held and i % 3 == 0 else ('fork', 'loop')[i % 2]
    role = ('crew', 'impostor')[i % 2]
    family = ('service', 'relay')[(i//2) % 2]
    if held and i % 3 == 1:
        family = 'inspection'
    if held and i in (11, 22):
        family = 'unknown'
    intent = 'depart' if i % 4 == 3 else 'tasks'
    rival = ('script', 'frozen', 'shared')[i % 3]
    if held:
        layout = ('islands', 'fork', 'loop')[i % 3]
        rival = ('examiner', 'examiner_slow')[(i//3) % 2]
        if i in WAIT:
            intent = 'task' if role == 'crew' else 'depart'
    distances = [(2, 4, 3), (4, 2, 3), (4, 3, 2), (3, 2, 4)][i % 4]
    # 示範、選模與回歸用不同的實際支線長度。模板主鍵不含用途、局號、種子或鏡像。
    banks = {'demo': [(2, 3, 3), (3, 2, 3), (3, 3, 2), (2, 4, 2)],
             'select': [(3, 3, 4), (3, 4, 3), (4, 3, 3), (4, 2, 4)],
             'regression': [(2, 2, 4), (4, 2, 2), (2, 2, 3), (3, 4, 2)]}
    if split in banks:
        distances = banks[split][i % 4]
    if held:
        if source is Source.SEALED:
            if shape not in HELD_SHAPES:
                raise ValueError('缺正式批專用幾何')
            distances = shape
        else:
            distances = [(2, 4, 3), (3, 2, 4), (4, 3, 2), (4, 2, 3),
                         (3, 2, 3), (4, 3, 3)][i//4]
    local = draw(seed, split, i)
    meeting, door = (3 if i % 5 == 1 else -1), (6 if i % 6 == 4 else 0)
    if held:
        door = 6 if i in WAIT else 0
        meeting = 3 if i % 5 == 1 and not door else -1
    receipt = None
    if intent == 'depart':
        # 由高階生成器分別給出同代按鍵、核實死亡、完成、可動、當下觀察及核可時刻。
        death = 100 + draw(local, 'confirmation', 0) % 401
        room = 3 if i == 7 else None
        receipt = Receipt(0, death, death+10, death+40, death+50, death+60,
                          (0, 5000, 15000, None)[i//4 % 4], 'go' if room else 'depart',
                          'go' if room else 'none', room, room)
    key = digest([layout, family, role, rival, intent, distances, meeting, door])
    return Case(local, origin, key, split, source, layout, family, role, rival, intent, distances,
                tuple(draw(local, 'flow', t) % 4 for t in range(12)), bool(i % 5 == 2), meeting, door, receipt)


# 查核整局、來源、模板與內容均未重複，回傳各組指紋明細。
def audit(parts):
    seen = set()
    manifest = {}
    for split, games in parts.items():
        if not games:
            raise ValueError('缺少整局')
        manifest[split] = []
        for s in games:
            key = content(s)
            template = digest([s.layout, s.family, s.role, s.rival, s.intent, s.distances, s.meeting, s.door])
            if s.template != template:
                raise ValueError('模板內容不一致')
            keys = {('origin', s.origin), ('template', template), ('content', key)}
            if seen & keys or s.split != split or s.source is not Source(split):
                raise ValueError('局或同源片段重疊')
            seen.update(keys)
            manifest[split].append([s.origin, s.template, key])
    for held in ('sealed', 'fixture'):
        if held not in parts or len(parts) == 1:
            continue
        dev = [s for name, games in parts.items() if name not in ('sealed', 'fixture') for s in games]
        for columns in [('layout',), ('family',), ('role', 'rival')]:
            train = {tuple(getattr(s, k) for k in columns) for s in dev}
            if not any(s.family != 'unknown' and tuple(getattr(s, k) for k in columns) not in train
                       for s in parts[held]):
                raise ValueError('留出條件不足')
    return manifest


# 回傳四組固定的非封存樣本，同源內容在切窗前檢查。
def partitions():
    parts = {split: [case(i, split) for i in range(n)]
             for split, n in [('demo', 8), ('dev', 12), ('select', 4), ('regression', 6)]}
    audit(parts)
    return parts


# 回傳專供測試的替身，刻意不重用正式批的幾何。
def fixture(seed):
    return [case(i, 'fixture', seed) for i in range(24)]


# 只供正式評估，在鎖定之後用新的環境種子從未曝光的幾何池不放回抽樣。
def sealed(seed):
    shapes = sorted(HELD_SHAPES, key=lambda s: draw(seed, 'shape', s))
    # 等門題在抽樣前就保留足夠通行時間。單一任務的第一個端點近，離場題有四步的選擇。
    chosen = {}
    for i in WAIT:
        shape = next(d for d in shapes if (d[0] <= 2 if i % 2 == 0 else max(d) == 4))
        chosen[i] = shape
        shapes.remove(shape)
    return [case(i, 'sealed', seed, shape=chosen[i] if i in chosen else shapes.pop()) for i in range(24)]


# 只准與生成器、授權、用途及原始指紋完全相符的非封存局，無回傳。
def require(s, purpose):
    if purpose not in ('demo', 'dev', 'select', 'regression') or s.source is not Source(purpose):
        raise ValueError('禁止封存或不明來源')
    if s not in partitions()[purpose]:
        raise ValueError('資料指紋或意圖不符')


# 回傳第一期固定合成題，沒有外來路徑或任意匯入入口。
def events():
    file = Path(__file__).resolve().parents[3] / 'src/au/replay-synthetic.json'
    return json.loads(file.read_text(encoding='utf-8-sig'))


# 檢查同一局的順序、重送和既有合成來源，回傳能證明的一維事實。
def adapt(rows):
    clean = []
    for event in rows:
        seq = event['seq']
        if type(seq) is int and 1 <= seq <= len(clean) and event == clean[seq-1]:
            continue
        if seq != len(clean)+1 or len(clean) >= 256:
            raise ValueError('缺包或異文')
        clean.append(event)
    if digest(clean) not in {digest(group) for group in events().values()}:
        raise ValueError('僅接受固定第一期合成題')
    known = dict(trainable=False, y=None, branch=None, wait_ms=0, steps=0, locked=False, observations=[])
    for row in clean:
        kind, data = row['type'], row['data']
        if kind == 'door' and not data['open']:
            known['wait_ms'] = row['at']
        elif kind == 'task' and data['open']:
            known.update(steps=data['step'], locked=True)
        elif kind == 'grant':
            known['branch'] = data['branch']
        known['observations'].append((row['at'], row['goal'], kind, data))
    return known


# 回傳三組相容性檢查，不增加任何示範或訓練標籤。
def legacy():
    return {name: adapt(rows) for name, rows in events().items()}
