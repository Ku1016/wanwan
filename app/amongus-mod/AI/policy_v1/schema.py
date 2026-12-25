"""FR-32　資料邊界。幾何用當前位置為原點，尺度由公開靜態包絡給定。"""
import hashlib
import json
import math

import torch

LOCAL = 'vx vy dt prev_x prev_y grant target_visible goal_x goal_y wall minigame_open task_step control_source ui_active role time_left'.split()
COLUMNS = {
    'local': LOCAL,
    'entity': 'dx dy vx vy color track body target visible_age changed teammate confused'.split(),
    'node': 'dx dy here available done steps cost door_known blocked explored'.split(),
    'edge': 'from to kind dx dy known blocked conditional traversable unsupported'.split(),
    'ui': 'x y width height kind phase enabled visible'.split(),
}
LIMITS = dict(entity=16, node=32, edge=64, ui=16)
RESETS = ('start', 'meeting', 'resume', 'death', 'reconnect')
GESTURES = ('click', 'drag', 'order', 'timing', 'wait', 'cancel')
CONTRACT = dict(version='policy-v1.0', columns=COLUMNS, limits=LIMITS, reset=RESETS,
                unit='相對位移除以靜態跨度，速度除以每步上限，時間除以各自上限，距離及狀態比例在 0 到 1',
                signed=['dx', 'dy', 'vx', 'vy', 'prev_x', 'prev_y', 'goal_x', 'goal_y'],
                flags='here available done door_known blocked explored known conditional traversable unsupported '
                      'body target changed teammate confused enabled visible target_visible wall minigame_open ui_active role',
                missing='零填充加逐列有效位。動態門未知時 known 與 blocked 都為零',
                actions=['task_step', 'confirmed_continuation'], target='當幀節點 0..31，無可行建議時停用',
                gesture=[GESTURES, '相對起迄位置各兩格、時長比例、當幀元件索引 0..15'],
                dt_ms=500, ticks=12, task_steps=3, kinds=7, grant=['none','task','tasks','depart','go'],
                control=['policy','navigation','operator','wait','meeting','manual','stopped'],
                outside='unsupported，整筆拒收')


# 回傳跨程序穩定的純資料指紋，不接受非有限值。
def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, allow_nan=False, separators=(',', ':')).encode()).hexdigest()


FINGERPRINT = digest(CONTRACT)


# 對照欄寬、正規化與離散語意，欄位錯誤立即拒收，無回傳。
def check_row(key, row, count):
    if len(row) != len(COLUMNS[key]):
        raise ValueError('unsupported_width')
    for col, v in zip(COLUMNS[key], row):
        if type(v) not in (int, float, bool) or not math.isfinite(v):
            raise ValueError('unsupported_number')
        if col in ('from', 'to', 'kind', 'grant', 'control_source'):
            top = {'from': count, 'to': count, 'kind': CONTRACT['kinds'],
                   'grant': len(CONTRACT['grant']), 'control_source': len(CONTRACT['control'])}[col]
            if type(v) is not int or not 0 <= v < top:
                raise ValueError('unsupported_' + col)
        elif col in CONTRACT['flags'].split():
            if v not in (0, 1):
                raise ValueError('unsupported_flag')
        elif not (-1 if col in CONTRACT['signed'] else 0) <= v <= 1:
            raise ValueError('unsupported_range')


# 驗證整個可見畫面才建立固定形狀張量，回傳欄位與遮罩。
def pack(obs, *, gestures=False):
    if set(obs) != set(COLUMNS) | {'legal', 'reset'} or obs['reset'] not in (None, *RESETS):
        raise ValueError('unsupported_frame')
    n = len(obs['node'])
    check_row('local', obs['local'], n)
    local = dict(zip(LOCAL, obs['local']))
    if local['ui_active'] or (obs['ui'] and not gestures):
        raise ValueError('unsupported_ui')
    out = {'local': torch.tensor(obs['local'], dtype=torch.float32)}
    for key, limit in LIMITS.items():
        rows = obs[key]
        if len(rows) > limit:
            raise ValueError('unsupported_' + key)
        for row in rows:
            check_row(key, row, n)
        out[key] = torch.zeros(limit, len(COLUMNS[key]))
        if rows:
            out[key][:len(rows)] = torch.tensor(rows, dtype=torch.float32)
        out[key+'_mask'] = torch.arange(limit) < len(rows)
    legal = obs['legal']
    if len(set(legal)) != len(legal) or any(type(i) is not int or not 0 <= i < n or
                                            not obs['node'][i][3] or obs['node'][i][4] for i in legal):
        raise ValueError('unsupported_target')
    if legal and (not local['grant'] or local['control_source'] or local['minigame_open']):
        raise ValueError('unsupported_control')
    out['legal'] = torch.zeros(LIMITS['node'], dtype=torch.bool)
    out['legal'][legal] = True
    out['gesture_mask'] = out['ui_mask'] & out['ui'][:, 6].bool() & out['ui'][:, 7].bool() & gestures
    return out
