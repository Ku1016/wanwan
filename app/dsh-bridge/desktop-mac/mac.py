# -*- coding: utf-8 -*-
"""Mac 的底層動作（SPEC FR-28，2026-11-12 主人要 desktop-mcp 的 Mac 版）：滑鼠、鍵盤、截圖、視窗。

改寫自 Jestions-dev/desktop-mcp（MIT，Windows 版）：Win32 SendInput 換成 Quartz 的 CGEvent，
PrintWindow 換成系統的 screencapture，視窗清單換成 CGWindowListCopyWindowInfo（用 JXA 呼叫）。
只用標準庫和 macOS 內建指令，不加套件。

座標一律用「點」（螢幕設定裡看到的解析度，Retina 的實際像素是兩倍）：截圖會縮成點的大小，
所以圖上的座標直接就是點擊的座標。
沒有移植原版的「真人軌跡點擊」：它是為了讓網站的行為風控認不出是程式在點。
"""
from __future__ import annotations

import ctypes
import json
import os
import subprocess
import tempfile
import time

_CG = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
_CF = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')


class Point(ctypes.Structure):
    _fields_ = [('x', ctypes.c_double), ('y', ctypes.c_double)]


class _Size(ctypes.Structure):
    _fields_ = [('w', ctypes.c_double), ('h', ctypes.c_double)]


class _Rect(ctypes.Structure):
    _fields_ = [('o', Point), ('s', _Size)]


def _fn(name, restype, *argtypes):
    """設定一個 CoreGraphics 函式的型別；回傳那個函式"""
    f = getattr(_CG, name)
    f.restype = restype
    f.argtypes = list(argtypes)
    return f


_vp, _u32, _i32, _bool, _dbl = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int32, ctypes.c_bool, ctypes.c_double
_main_display = _fn('CGMainDisplayID', _u32)
_display_bounds = _fn('CGDisplayBounds', _Rect, _u32)
_event_create = _fn('CGEventCreate', _vp, _vp)
_event_location = _fn('CGEventGetLocation', Point, _vp)
_mouse_event = _fn('CGEventCreateMouseEvent', _vp, _vp, _u32, Point, _u32)
_key_event = _fn('CGEventCreateKeyboardEvent', _vp, _vp, ctypes.c_uint16, _bool)
_set_flags = _fn('CGEventSetFlags', None, _vp, ctypes.c_uint64)
_set_unicode = _fn('CGEventKeyboardSetUnicodeString', None, _vp, ctypes.c_ulong, ctypes.POINTER(ctypes.c_uint16))
_set_int = _fn('CGEventSetIntegerValueField', None, _vp, _u32, ctypes.c_int64)
_scroll_event = _fn('CGEventCreateScrollWheelEvent2', _vp, _vp, _u32, _u32, _i32, _i32, _i32)
_post = _fn('CGEventPost', None, _u32, _vp)
_can_post = _fn('CGPreflightPostEventAccess', _bool)
_can_capture = _fn('CGPreflightScreenCaptureAccess', _bool)
_ask_post = _fn('CGRequestPostEventAccess', _bool)
_ask_capture = _fn('CGRequestScreenCaptureAccess', _bool)
_CF.CFRelease.argtypes = [_vp]

HID = 0  # kCGHIDEventTap
_BUTTONS = {'left': (1, 2, 6, 0), 'right': (3, 4, 7, 1), 'middle': (25, 26, 27, 2)}  # 按下、放開、拖、按鈕編號
_MOVED = 5
_CLICK_STATE = 1  # kCGMouseEventClickState：雙擊要告訴系統這是第幾下


class DesktopError(Exception):
    """工具失敗的原因（給她看的，要說得出缺什麼）"""


def permissions(ask: bool = False) -> dict:
    """看 DSH 有沒有「輔助使用」（控制滑鼠鍵盤）和「螢幕錄製」（截圖）權限；ask=True 會跳出系統詢問；回傳 {control, capture}"""
    if ask:
        _ask_post()
        _ask_capture()
    return {'control': bool(_can_post()), 'capture': bool(_can_capture())}


def _need(kind: str) -> None:
    """沒有權限就丟出說得清楚的錯；回傳 None"""
    p = permissions()
    if kind == 'control' and not p['control']:
        raise DesktopError('還沒有控制滑鼠鍵盤的權限：要星夢到「系統設定 → 隱私權與安全性 → 輔助使用」打開 DeepSeek Harness。')
    if kind == 'capture' and not p['capture']:
        raise DesktopError('還沒有截圖的權限：要星夢到「系統設定 → 隱私權與安全性 → 螢幕與系統錄音」打開 DeepSeek Harness。')


def screen_size() -> tuple[int, int]:
    """主螢幕的大小（點）；回傳 (寬, 高)"""
    r = _display_bounds(_main_display())
    return int(r.s.w), int(r.s.h)


def cursor() -> tuple[int, int]:
    """滑鼠現在在哪（點）；回傳 (x, y)"""
    e = _event_create(None)
    try:
        p = _event_location(e)
        return int(p.x), int(p.y)
    finally:
        _CF.CFRelease(e)


def _send(e) -> None:
    """送出一個事件再釋放；回傳 None"""
    if not e:
        raise DesktopError('系統沒有建出這個事件')
    try:
        _post(HID, e)
    finally:
        _CF.CFRelease(e)


def _clamp(x: float, y: float) -> Point:
    """座標夾在主螢幕內；回傳 Point"""
    w, h = screen_size()
    return Point(min(max(0.0, float(x)), w - 1.0), min(max(0.0, float(y)), h - 1.0))


def move(x: float, y: float) -> None:
    """把滑鼠移到 (x, y)；回傳 None"""
    _need('control')
    _send(_mouse_event(None, _MOVED, _clamp(x, y), 0))


def click(x: float, y: float, button: str = 'left', clicks: int = 1) -> None:
    """移過去再點 clicks 下（雙擊會告訴系統是第幾下，才認得出是雙擊）；回傳 None"""
    _need('control')
    if button not in _BUTTONS:
        raise DesktopError(f'button 只能是 left、right、middle，收到 {button!r}')
    down, up, _, num = _BUTTONS[button]
    p = _clamp(x, y)
    _send(_mouse_event(None, _MOVED, p, 0))
    time.sleep(0.05)
    for i in range(1, max(1, int(clicks)) + 1):
        for kind in (down, up):
            e = _mouse_event(None, kind, p, num)
            _set_int(e, _CLICK_STATE, i)
            _send(e)
        time.sleep(0.04)


def drag(x1: float, y1: float, x2: float, y2: float, button: str = 'left', duration: float = 0.35) -> None:
    """按住從 (x1,y1) 分 20 步拖到 (x2,y2) 再放開（畫布、滑桿要中間的事件才收得到）；回傳 None"""
    _need('control')
    if button not in _BUTTONS:
        raise DesktopError(f'button 只能是 left、right、middle，收到 {button!r}')
    down, up, dragged, num = _BUTTONS[button]
    a, b = _clamp(x1, y1), _clamp(x2, y2)
    _send(_mouse_event(None, _MOVED, a, 0))
    _send(_mouse_event(None, down, a, num))
    steps = 20
    for i in range(1, steps + 1):
        _send(_mouse_event(None, dragged, Point(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps), num))
        time.sleep(max(0.0, float(duration)) / steps)
    _send(_mouse_event(None, up, b, num))


def scroll(lines: int, x: float | None = None, y: float | None = None, horizontal: bool = False) -> None:
    """捲動幾行（正數往上／往左，負數往下／往右）；給了座標先把滑鼠移過去，捲的是滑鼠底下那個；回傳 None"""
    _need('control')
    if x is not None and y is not None:
        move(x, y)
        time.sleep(0.05)
    n = int(lines)
    _send(_scroll_event(None, 1, 2, 0 if horizontal else n, n if horizontal else 0, 0))


# 按鍵名 → Mac 的虛擬鍵碼（ANSI 鍵盤）
_KEYS = {
    **{c: k for c, k in zip('asdfhgzxcv', (0, 1, 2, 3, 4, 5, 6, 7, 8, 9))},
    **{c: k for c, k in zip('bqweryt', (11, 12, 13, 14, 15, 16, 17))},
    '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25, '7': 26, '-': 27, '8': 28, '0': 29,
    ']': 30, 'o': 31, 'u': 32, '[': 33, 'i': 34, 'p': 35, 'l': 37, 'j': 38, "'": 39, 'k': 40, ';': 41, '\\': 42,
    ',': 43, '/': 44, 'n': 45, 'm': 46, '.': 47, '`': 50,
    'return': 36, 'enter': 36, 'tab': 48, 'space': 49, 'delete': 51, 'backspace': 51, 'escape': 53, 'esc': 53,
    'forwarddelete': 117, 'home': 115, 'end': 119, 'pageup': 116, 'pagedown': 121,
    'left': 123, 'right': 124, 'down': 125, 'up': 126,
    **{f'f{i}': k for i, k in zip(range(1, 13), (122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111))},
}
_MODS = {  # 修飾鍵：鍵碼和旗標
    'cmd': (55, 1 << 20), 'command': (55, 1 << 20), 'shift': (56, 1 << 17), 'option': (58, 1 << 19), 'alt': (58, 1 << 19),
    'ctrl': (59, 1 << 18), 'control': (59, 1 << 18), 'fn': (63, 1 << 23),
}


def parse_keys(keys) -> list[str]:
    """「cmd+s」或 ["cmd","s"] 拆成小寫的鍵名；系統截圖鍵（cmd+shift+3/4/5/6）直接拒絕：要截圖用 desktop_screenshot；回傳鍵名清單"""
    parts = keys if isinstance(keys, list) else str(keys or '').replace(' ', '').split('+')
    names = [str(k).strip().lower() for k in parts if str(k).strip()]
    if not names:
        raise DesktopError('keys 是空的')
    for n in names:
        if n not in _KEYS and n not in _MODS:
            raise DesktopError(f'不認得的鍵：{n!r}（可用 cmd、shift、option、ctrl、return、tab、escape、方向鍵 up/down/left/right、f1–f12、字母數字）')
    if {'cmd', 'command'} & set(names) and 'shift' in names and {'3', '4', '5', '6'} & set(names):
        raise DesktopError('系統截圖鍵不按（會跳出截圖工具把畫面弄亂）；要截圖用 desktop_screenshot。')
    return names


def press(keys) -> list[str]:
    """按一組鍵：修飾鍵先按住、最後一個鍵按下放開、修飾鍵反過來放開；回傳按了哪些"""
    names = parse_keys(keys)
    _need('control')
    flags = 0
    mods = [n for n in names if n in _MODS]
    rest = [n for n in names if n not in _MODS]
    for m in mods:
        code, flag = _MODS[m]
        flags |= flag
        e = _key_event(None, code, True)
        _set_flags(e, flags)
        _send(e)
    for n in rest:
        for down in (True, False):
            e = _key_event(None, _KEYS[n], down)
            _set_flags(e, flags)
            _send(e)
    for m in reversed(mods):
        code, flag = _MODS[m]
        flags &= ~flag
        e = _key_event(None, code, False)
        _set_flags(e, flags)
        _send(e)
    return names


def type_text(text: str, per_char: float = 0.01) -> int:
    """直接打出文字（中文也行，不經輸入法）；一字一個事件，留一點間隔免得程式收亂；回傳打了幾個字"""
    _need('control')
    n = 0
    for ch in str(text):
        units = ch.encode('utf-16-le')
        buf = (ctypes.c_uint16 * (len(units) // 2)).from_buffer_copy(units)
        for down in (True, False):
            e = _key_event(None, 0, down)
            _set_unicode(e, len(buf), buf)
            _send(e)
        n += 1
        if per_char > 0:
            time.sleep(per_char)
    return n


_JXA_WINDOWS = r'''
ObjC.import("CoreGraphics"); ObjC.import("AppKit");
const list = (opt) => ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(opt, 0))) || [];
const shown = list(1 | 16); // 畫面上的，前面的排前面
const ids = new Set(shown.map((w) => w.kCGWindowNumber));
const all = shown.concat(list(16).filter((w) => !ids.has(w.kCGWindowNumber))); // 再接最小化、在別的桌面的
const front = $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
JSON.stringify({ front, windows: all.filter((w) => w.kCGWindowLayer === 0 && w.kCGWindowBounds && w.kCGWindowBounds.Width >= 100 && w.kCGWindowBounds.Height >= 60).map((w) => ({
  id: w.kCGWindowNumber, app: w.kCGWindowOwnerName || "", pid: w.kCGWindowOwnerPID, title: w.kCGWindowName || "",
  onScreen: Boolean(w.kCGWindowIsOnscreen), x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, w: w.kCGWindowBounds.Width, h: w.kCGWindowBounds.Height })) });
'''


def _jxa(script: str, timeout: float = 10.0) -> str:
    """跑一段 JXA（macOS 內建的 JavaScript）；回傳它印出的字"""
    r = subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', script], capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise DesktopError(f'系統指令失敗：{(r.stderr or "").strip()[:200]}')
    return r.stdout.strip()


def windows() -> tuple[int, list[dict]]:
    """所有一般視窗（前面的排前面；最小化或在別的桌面的 onScreen=False；沒有截圖權限時標題會是空的）；回傳 (前台程式的 pid, 視窗清單)"""
    d = json.loads(_jxa(_JXA_WINDOWS) or '{}')
    return int(d.get('front') or 0), d.get('windows') or []


def find_window(query: str = '', wid: int | None = None) -> dict:
    """用視窗編號或標題／程式名的一部分找一個視窗；找到多個就列出來要她指定編號；回傳那個視窗"""
    _, ws = windows()
    if wid is not None:
        for w in ws:
            if int(w['id']) == int(wid):
                return w
        raise DesktopError(f'沒有編號 {wid} 的視窗（desktop_list_windows 看得到現在有哪些）')
    q = str(query or '').strip().lower()
    if not q:
        raise DesktopError('要給 id 或 query')
    hits = [w for w in ws if q in w['title'].lower() or q in w['app'].lower()]
    if not hits:
        raise DesktopError(f'找不到標題或程式名有「{query}」的視窗')
    if len(hits) > 1 and len({h['pid'] for h in hits}) > 1:
        raise DesktopError('找到好幾個，給 id 指定一個：\n' + '\n'.join(describe(h) for h in hits[:10]))
    return hits[0]


def describe(w: dict) -> str:
    """一個視窗寫成一行；回傳字串"""
    tag = '' if w.get('onScreen', True) else ' [不在畫面上]'
    return f"#{w['id']} {w['app']}「{w['title'] or '（沒有標題）'}」 位置 ({int(w['x'])},{int(w['y'])}) 大小 {int(w['w'])}×{int(w['h'])}{tag}"


def activate(w: dict) -> None:
    """把那個程式叫到前面，再試著把那個視窗拉到最上面（拉不上去就只到程式）；回傳 None"""
    _jxa(f'ObjC.import("AppKit"); const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier({int(w["pid"])}); '
         f'if (a.isNil()) throw new Error("那個程式已經關了"); a.unhide; a.activateWithOptions(1 << 1); "ok"')
    if w.get('title'):
        try:
            _jxa('const se = Application("System Events"); const p = se.processes.whose({ unixId: %d })[0]; '
                 'const w = p.windows.whose({ name: %s })[0]; try { w.attributes["AXMinimized"].value = false } catch (e) {} w.actions["AXRaise"].perform(); "ok"'
                 % (int(w['pid']), json.dumps(w['title'])), timeout=5)
        except Exception:  # 拉單一視窗要輔助使用權限，沒有就停在程式那層
            pass


def minimize(w: dict) -> None:
    """把那個視窗縮到 Dock；回傳 None"""
    _jxa('const se = Application("System Events"); const p = se.processes.whose({ unixId: %d })[0]; '
         'const w = %s ? p.windows.whose({ name: %s })[0] : p.windows[0]; w.attributes["AXMinimized"].value = true; "ok"'
         % (int(w['pid']), json.dumps(bool(w.get('title'))), json.dumps(w.get('title') or '')))


def _sips_width(path: str, width: int) -> None:
    """用 macOS 內建的 sips 把圖縮成某個寬；回傳 None"""
    subprocess.run(['/usr/bin/sips', '--resampleWidth', str(int(width)), path], capture_output=True, timeout=30, check=True)


def capture(window: dict | None = None, region: tuple[int, int, int, int] | None = None, max_width: int = 1600) -> tuple[bytes, dict]:
    """截圖並縮成「點」的大小（圖上座標＋原點＝螢幕座標）；window 給了只截那個視窗（被擋住也截得到），region 是 (x, y, 寬, 高)；
    比 max_width 寬就再縮，scale 會寫出來；回傳 (PNG, {origin, width, height, scale})"""
    _need('capture')
    fd, path = tempfile.mkstemp(prefix='xiaxi-shot-', suffix='.png')
    os.close(fd)
    try:
        args = ['/usr/sbin/screencapture', '-x', '-t', 'png']
        if window is not None:
            args += ['-o', '-l', str(int(window['id']))]
            ox, oy, w, h = int(window['x']), int(window['y']), int(window['w']), int(window['h'])
        elif region is not None:
            rx, ry, rw, rh = (int(v) for v in region)
            if rw <= 0 or rh <= 0:
                raise DesktopError('region 的寬高要大於 0')
            args += ['-R', f'{rx},{ry},{rw},{rh}']
            ox, oy, w, h = rx, ry, rw, rh
        else:
            args += ['-m']
            ox, oy = 0, 0
            w, h = screen_size()
        r = subprocess.run(args + [path], capture_output=True, text=True, timeout=30)
        if r.returncode != 0 or os.path.getsize(path) == 0:
            raise DesktopError(f'截圖失敗：{(r.stderr or "").strip()[:200] or "沒有產生圖"}')
        out_w = min(w, int(max_width)) if max_width else w
        _sips_width(path, out_w)
        with open(path, 'rb') as f:
            png = f.read()
        return png, {'origin': (ox, oy), 'width': w, 'height': h, 'scale': out_w / w if w else 1.0}
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
