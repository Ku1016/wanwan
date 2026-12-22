# -*- coding: utf-8 -*-
"""desktop-mcp 的 Mac 版（SPEC FR-28，2026-11-12）：給她看螢幕、點滑鼠、打字、管視窗的 MCP 伺服器（stdio，JSON-RPC 一行一則）。

改寫自 Jestions-dev/desktop-mcp（MIT，見同資料夾 LICENSE）。工具名稱和參數照原版，拿掉的：
真人軌跡點擊（為了騙過網站風控）、畫框的 Electron 觀察框、分數座標 fx/fy。
DSH 用內建的 dsh-mcp-client 啟動它，只掛在她私訊那段的預設（dsh-bridge/cordis.patch.yml 的 preset-xiaxi），群組那段沒有。
用法：python3 server.py
2026-11-12 搬到 Windows：在 Windows 上改載同資料夾的 win.py（函式一樣，用 Windows API），工具名稱和參數不變。
"""
from __future__ import annotations

import base64
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
if sys.platform == 'win32':
    import win as mac
else:
    import mac  # noqa: E402

# 平台不同的字：權限在哪開、視窗縮到哪
_HINTS = getattr(mac, 'PERMISSION_HINTS', ('系統設定 → 隱私權與安全性 → 輔助使用', '系統設定 → 隱私權與安全性 → 螢幕與系統錄音'))
_DOCK = getattr(mac, 'DOCK', 'Dock')

VERSION = '1.0.0'
PROTOCOLS = ('2025-06-18', '2025-03-26', '2024-11-05')
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))  # D:\wanwan（舊的是 D:\xiaxi）

BRIDGE = os.path.join(ROOT, 'runtime') if os.path.isdir(os.path.join(ROOT, 'runtime')) else os.path.join(os.path.expanduser('~'), '.xiaxi-bridge')
SHOT_DIR = os.path.join(BRIDGE, 'pics')  # see_image 開得了這個資料夾
SHOT_KEEP_S = 24 * 3600


def _save_shot(png: bytes) -> str:
    """截圖另存一份給 see_image 開（工具結果帶的圖萬一沒傳到她那裡）；順手清掉一天前的；回傳路徑，存不了回空字串"""
    try:
        os.makedirs(SHOT_DIR, mode=0o700, exist_ok=True)
        now = time.time()
        for f in os.listdir(SHOT_DIR):
            p = os.path.join(SHOT_DIR, f)
            if f.startswith('desktop-') and now - os.path.getmtime(p) > SHOT_KEEP_S:
                os.remove(p)
        path = os.path.join(SHOT_DIR, f'desktop-{int(now * 1000)}.png')
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'wb') as fh:
            fh.write(png)
        return path
    except OSError:
        return ''


def _shot(args: dict, note: str = ''):
    """照參數截圖；回傳 (文字, False, [PNG])"""
    win = args.get('window')
    target = None
    if args.get('id') is not None:
        target = mac.find_window(wid=int(args['id']))
    elif isinstance(win, str) and win.strip() and win.strip() != 'screen':
        target = mac.find_window(win)
    elif win is None and not args.get('region'):
        front, ws = mac.windows()
        target = next((w for w in ws if w['pid'] == front and w.get('onScreen', True)), None)
    region = tuple(args['region']) if args.get('region') else None
    png, info = mac.capture(window=target, region=region, max_width=int(args.get('max_width') or 1600))
    ox, oy = info['origin']
    what = mac.describe(target) if target else ('螢幕上這一塊' if region else '整個螢幕')
    scale = info['scale']
    how = ('圖上的 (x, y) 加上原點就是螢幕座標，直接給 desktop_click。' if scale >= 0.999
           else f'這張圖縮成 {scale:.2f} 倍：圖上的 (x, y) 先除以 {scale:.2f} 再加原點，才是螢幕座標。')
    path = _save_shot(png)
    text = '\n'.join(filter(None, [note, f'截了：{what}', f'原點 ({ox}, {oy})，大小 {info["width"]}×{info["height"]} 點。{how}',
                                   f'圖也存在 {path}（看不到圖時用 see_image 打開）' if path else '']))
    return text, False, [png]


def _maybe_shot(args: dict, text: str, default: bool, wait: float = 0.35):
    """動作做完要不要附截圖；回傳 (文字, False, [PNG…])"""
    if not args.get('screenshot', default):
        return text, False, []
    time.sleep(max(0.0, float(args.get('wait', wait))))
    return _shot({}, text)


def _xy(args: dict, p: str = '') -> tuple[float, float]:
    """從參數拿座標；沒給就丟錯；回傳 (x, y)"""
    if args.get(f'{p}x') is None or args.get(f'{p}y') is None:
        raise mac.DesktopError(f'要給 {p}x 和 {p}y（螢幕座標，單位是點）')
    return float(args[f'{p}x']), float(args[f'{p}y'])


def t_screenshot(a):
    """截圖"""
    return _shot(a)


def t_click(a):
    """點一下"""
    x, y = _xy(a)
    mac.click(x, y, a.get('button', 'left'), int(a.get('clicks', 1)))
    return _maybe_shot(a, f'點了 ({int(x)}, {int(y)})', True)


def t_type(a):
    """打字"""
    if a.get('x') is not None and a.get('y') is not None:
        mac.click(*_xy(a))
        time.sleep(0.15)
    n = mac.type_text(str(a.get('text', '')), float(a.get('per_char', 0.01)))
    return _maybe_shot(a, f'打了 {n} 個字', False, 0.2)


def t_press(a):
    """按組合鍵"""
    names = mac.press(a.get('keys'))
    time.sleep(float(a.get('wait', 0)))
    return f'按了 {"+".join(names)}', False, []


def t_move(a):
    """只移滑鼠"""
    x, y = _xy(a)
    mac.move(x, y)
    return f'滑鼠移到 ({int(x)}, {int(y)})', False, []


def t_drag(a):
    """拖"""
    x1, y1 = _xy(a, 'from_')
    x2, y2 = _xy(a, 'to_')
    mac.drag(x1, y1, x2, y2, a.get('button', 'left'), float(a.get('duration', 0.35)))
    return _maybe_shot(a, f'從 ({int(x1)}, {int(y1)}) 拖到 ({int(x2)}, {int(y2)})', True)


def t_scroll(a):
    """捲動"""
    lines = int(a.get('amount', -3))
    mac.scroll(lines, a.get('x'), a.get('y'), bool(a.get('horizontal')))
    return _maybe_shot(a, f'捲了 {lines} 行', False, 0.3)


def t_list_windows(a):
    """列視窗"""
    front, ws = mac.windows()
    q = str(a.get('query') or '').strip().lower()
    if q:
        ws = [w for w in ws if q in w['title'].lower() or q in w['app'].lower()]
    ws = ws[: int(a.get('limit') or 40)]
    if not ws:
        return '沒有符合的視窗', False, []
    lines = [mac.describe(w) + (' [前台]' if w['pid'] == front and i == 0 else '') for i, w in enumerate(ws)]
    if not any(w['title'] for w in ws):
        lines.append('（標題都是空的：沒有螢幕錄製權限時系統不給標題）')
    return '\n'.join(lines), False, []


def t_foreground(a):
    """看前台"""
    front, ws = mac.windows()
    w = next((x for x in ws if x['pid'] == front), None)
    text = f'前台：{mac.describe(w)}' if w else f'前台程式 pid {front}，沒有一般視窗'
    return _shot({}, text) if a.get('screenshot', True) else (text, False, [])


def t_focus(a):
    """切視窗"""
    w = mac.find_window(a.get('query', ''), a.get('id'))
    action = a.get('action', 'activate')
    if action == 'minimize':
        mac.minimize(w)
        return f'縮到 {_DOCK} 了：{mac.describe(w)}', False, []
    if action not in ('activate', 'restore'):
        raise mac.DesktopError('action 只能是 activate、restore、minimize')
    mac.activate(w)
    return _maybe_shot(a, f'切到前面了：{mac.describe(w)}', True, 0.4)


def t_measure(a):
    """量視窗"""
    w = mac.find_window(a.get('query', ''), a.get('id'))
    x, y, ww, h = int(w['x']), int(w['y']), int(w['w']), int(w['h'])
    return f'{mac.describe(w)}\n左上 ({x}, {y})　右下 ({x + ww}, {y + h})　中心 ({x + ww // 2}, {y + h // 2})', False, []


def t_wait(a):
    """等"""
    s = min(60.0, max(0.0, float(a.get('seconds', 1))))
    time.sleep(s)
    return _maybe_shot(a, f'等了 {s:g} 秒', True, 0)


def t_permissions(a):
    """看權限"""
    p = mac.permissions(ask=bool(a.get('ask')))
    yes = lambda b: '有' if b else '沒有'
    return (f'控制滑鼠鍵盤：{yes(p["control"])}（{_HINTS[0]}）\n'
            f'截圖：{yes(p["capture"])}（{_HINTS[1]}）\n'
            f'螢幕大小：{"×".join(map(str, mac.screen_size()))} 點'), False, []


_XY = {'x': {'type': 'number', 'description': '螢幕座標 X（點，原點在主螢幕左上角）'}, 'y': {'type': 'number', 'description': '螢幕座標 Y'}}
_SHOT = {'screenshot': {'type': 'boolean', 'description': '做完要不要截圖給你看'}, 'wait': {'type': 'number', 'description': '做完等幾秒再截圖'}}
_WIN = {'id': {'type': 'number', 'description': '視窗編號（desktop_list_windows 給的 #）'}, 'query': {'type': 'string', 'description': '標題或程式名的一部分'}}
_COORD = '座標單位是「點」，跟截圖上的一樣（截圖有縮的話工具會告訴你怎麼換算）。'

TOOLS = [
    ('desktop_screenshot', t_screenshot, '看星夢電腦的螢幕。預設截前台那個視窗（被擋住也截得到）；window 給標題或程式名截別的視窗，window="screen" 截整個螢幕，region 截一塊。結果寫了怎麼把圖上的位置換成點擊座標。',
     {'window': {'type': 'string', 'description': '要截的視窗（標題或程式名的一部分），"screen" 是整個螢幕'}, 'id': _WIN['id'],
      'region': {'type': 'array', 'items': {'type': 'number'}, 'description': '[x, y, 寬, 高]，截螢幕上這一塊'},
      'max_width': {'type': 'number', 'description': '圖最寬幾點，預設 1600'}}, []),
    ('desktop_click', t_click, '點一下（先移過去再點）。clicks=2 是雙擊。預設點完截圖。' + _COORD,
     {**_XY, 'button': {'type': 'string', 'enum': ['left', 'right', 'middle']}, 'clicks': {'type': 'number'}, **_SHOT}, ['x', 'y']),
    ('desktop_type', t_type, '打字（中文也行，不經輸入法）。給 x、y 會先點那裡再打。打之前最好先確認前台是對的視窗，免得打到別的地方。',
     {'text': {'type': 'string'}, **_XY, 'per_char': {'type': 'number', 'description': '每個字間隔幾秒，預設 0.01；程式收亂了就調大'}, **_SHOT}, ['text']),
    ('desktop_press', t_press, '按組合鍵，例如 "cmd+c"、"cmd+tab"、"return"、["cmd","shift","t"]。系統截圖鍵不按，要截圖用 desktop_screenshot。',
     {'keys': {'description': '"cmd+s" 這種字串，或 ["cmd","s"]'}, 'wait': {'type': 'number'}}, ['keys']),
    ('desktop_move', t_move, '只移滑鼠不點（讓選單展開、提示跳出來，或把滑鼠移開）。' + _COORD, {**_XY}, ['x', 'y']),
    ('desktop_drag', t_drag, '按住拖過去（分 20 步，滑桿、畫布、拖檔案收得到中間的動作）。' + _COORD,
     {'from_x': {'type': 'number'}, 'from_y': {'type': 'number'}, 'to_x': {'type': 'number'}, 'to_y': {'type': 'number'},
      'button': {'type': 'string', 'enum': ['left', 'right', 'middle']}, 'duration': {'type': 'number', 'description': '幾秒拖完，預設 0.35'}, **_SHOT},
     ['from_x', 'from_y', 'to_x', 'to_y']),
    ('desktop_scroll', t_scroll, '捲動，amount 是行數：正數往上、負數往下（預設 -3）。給 x、y 會先把滑鼠移過去，捲的是滑鼠底下那塊。',
     {'amount': {'type': 'number'}, 'horizontal': {'type': 'boolean'}, **_XY, **_SHOT}, []),
    ('desktop_list_windows', t_list_windows, '列出視窗（前面的排前面），每行有編號、程式、標題、位置大小；query 篩標題或程式名。',
     {'query': {'type': 'string'}, 'limit': {'type': 'number'}}, []),
    ('desktop_foreground_window', t_foreground, '看現在前台是哪個視窗，預設順便截圖。打字之前先看一下。', {'screenshot': {'type': 'boolean'}}, []),
    ('desktop_focus_window', t_focus, f'把一個視窗叫到前面（action=activate，預設），或縮到 {_DOCK}（minimize）。找到好幾個會列出來，給 id 指定。',
     {**_WIN, 'action': {'type': 'string', 'enum': ['activate', 'restore', 'minimize']}, **_SHOT}, []),
    ('desktop_measure_window', t_measure, '量一個視窗的位置：左上、右下、中心的螢幕座標。', {**_WIN}, []),
    ('desktop_wait', t_wait, '等幾秒（0～60，等畫面載入），預設等完截圖。', {'seconds': {'type': 'number'}, 'screenshot': {'type': 'boolean'}}, []),
    ('desktop_permissions', t_permissions, '看有沒有控制滑鼠鍵盤和截圖的權限、螢幕多大。工具說沒權限時用這個確認；權限要星夢自己在系統設定打開。',
     {'ask': {'type': 'boolean', 'description': 'true 會跳出系統的詢問視窗給星夢按'}}, []),
]
_BY_NAME = {name: fn for name, fn, *_ in TOOLS}


def list_tools() -> list[dict]:
    """工具清單（MCP 格式）；回傳清單"""
    return [{'name': n, 'description': d, 'inputSchema': {'type': 'object', 'properties': p, **({'required': r} if r else {})}} for n, _, d, p, r in TOOLS]


def call_tool(name: str, args: dict) -> dict:
    """執行一個工具；失敗用 isError 回給她（要說得出原因）；回傳 MCP 的 result"""
    fn = _BY_NAME.get(name)
    if fn is None:
        return {'content': [{'type': 'text', 'text': f'沒有這個工具：{name}'}], 'isError': True}
    if not isinstance(args, dict):
        return {'content': [{'type': 'text', 'text': 'arguments 要是物件'}], 'isError': True}
    try:
        text, err, images = fn(args)
    except (mac.DesktopError, ValueError, TypeError) as e:
        return {'content': [{'type': 'text', 'text': str(e)}], 'isError': True}
    except Exception as e:  # 不讓伺服器掛掉
        return {'content': [{'type': 'text', 'text': f'{type(e).__name__}: {e}'}], 'isError': True}
    content = [{'type': 'text', 'text': text}] + [{'type': 'image', 'data': base64.b64encode(p).decode('ascii'), 'mimeType': 'image/png'} for p in images]
    return {'content': content, **({'isError': True} if err else {})}


def _write(obj: dict) -> None:
    """送一行 JSON 給 DSH；回傳 None"""
    # 全部寫成 ASCII（中文變 \uXXXX，JSON 照樣解得回來）：繁中 Windows 的 stdout 是 cp950，原本中文到 DSH 那邊變亂碼、

    sys.stdout.write(json.dumps(obj, ensure_ascii=True) + '\n')
    sys.stdout.flush()


def main() -> int:
    """讀 stdin 一行一則 JSON-RPC，回 stdout；回傳結束碼"""
    print(f'[desktop-mac] v{VERSION} 就緒（{len(TOOLS)} 個工具）', file=sys.stderr, flush=True)
    sys.stdin.reconfigure(encoding='utf-8')
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue
        rid, method, params = msg.get('id'), msg.get('method'), msg.get('params') or {}
        try:
            if method == 'initialize':
                asked = str(params.get('protocolVersion') or '')
                _write({'jsonrpc': '2.0', 'id': rid, 'result': {'protocolVersion': asked if asked in PROTOCOLS else PROTOCOLS[0],
                        'capabilities': {'tools': {}}, 'serverInfo': {'name': 'desktop-mac', 'version': VERSION}}})
            elif method == 'tools/list':
                _write({'jsonrpc': '2.0', 'id': rid, 'result': {'tools': list_tools()}})
            elif method == 'tools/call':
                _write({'jsonrpc': '2.0', 'id': rid, 'result': call_tool(params.get('name', ''), params.get('arguments') or {})})
            elif method == 'ping':
                _write({'jsonrpc': '2.0', 'id': rid, 'result': {}})
            elif rid is not None and not str(method).startswith('notifications/'):
                _write({'jsonrpc': '2.0', 'id': rid, 'error': {'code': -32601, 'message': 'Method not found'}})
        except Exception as e:
            if rid is not None:
                _write({'jsonrpc': '2.0', 'id': rid, 'error': {'code': -32603, 'message': f'{type(e).__name__}: {e}'}})
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
