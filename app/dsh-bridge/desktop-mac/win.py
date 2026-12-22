# -*- coding: utf-8 -*-
"""Windows 的底層動作（SPEC FR-28，2026-11-12 從 Mac 搬到 Windows）：滑鼠、鍵盤、截圖、視窗。

函式名稱、參數、回傳格式跟 mac.py 一模一樣；server.py 在 Windows 上改載這個檔。
原版 Jestions-dev/desktop-mcp（MIT）本來就是 Windows 版：SendInput 點滑鼠打字、PrintWindow 截視窗、EnumWindows 列視窗。
只用標準庫（ctypes 呼叫 Windows API、zlib 寫 PNG），不加套件。

座標是螢幕像素：程式一開始宣告「每個螢幕各自的 DPI」，系統不會再幫忙縮放，所以截圖沒縮時圖上的座標就是點擊座標。
跟 Mac 版一樣只管主螢幕。沒有移植原版的「真人軌跡點擊」（為了騙網站風控）。
cmd 當成 ctrl 用：她在 Mac 上習慣的 cmd+c、cmd+v 照樣能按。
"""
from __future__ import annotations

import ctypes
import os
import struct
import time
import zlib
from ctypes import wintypes as W

_user = ctypes.WinDLL('user32', use_last_error=True)
_gdi = ctypes.WinDLL('gdi32', use_last_error=True)
_kernel = ctypes.WinDLL('kernel32', use_last_error=True)
try:
    _dwm = ctypes.WinDLL('dwmapi')
except OSError:  # 沒有 DWM 就用一般的視窗大小
    _dwm = None

_vp, _int, _uint, _bool = ctypes.c_void_p, ctypes.c_int, ctypes.c_uint, W.BOOL


def _fn(dll, name, restype, *argtypes):
    """設定一個 Windows API 的型別（64 位元的 handle 不設會被截斷）；回傳那個函式"""
    f = getattr(dll, name)
    f.restype = restype
    f.argtypes = list(argtypes)
    return f


# 每個螢幕各自的 DPI：要在其他 user32 呼叫之前設；舊版 Windows 退回 shcore 的寫法，都不行就照系統預設
try:
    _fn(_user, 'SetProcessDpiAwarenessContext', _bool, _vp)(_vp(-4))
except (AttributeError, OSError):
    try:
        ctypes.WinDLL('shcore').SetProcessDpiAwareness(2)
    except (AttributeError, OSError):
        pass


class RECT(ctypes.Structure):
    _fields_ = [('left', W.LONG), ('top', W.LONG), ('right', W.LONG), ('bottom', W.LONG)]


class WINDOWPLACEMENT(ctypes.Structure):
    _fields_ = [('length', W.UINT), ('flags', W.UINT), ('showCmd', W.UINT), ('ptMin', W.POINT), ('ptMax', W.POINT), ('rcNormal', RECT)]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [('dx', W.LONG), ('dy', W.LONG), ('mouseData', W.DWORD), ('dwFlags', W.DWORD), ('time', W.DWORD), ('dwExtraInfo', ctypes.c_size_t)]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [('wVk', W.WORD), ('wScan', W.WORD), ('dwFlags', W.DWORD), ('time', W.DWORD), ('dwExtraInfo', ctypes.c_size_t)]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [('uMsg', W.DWORD), ('wParamL', W.WORD), ('wParamH', W.WORD)]


class _INPUTUNION(ctypes.Union):
    _fields_ = [('mi', MOUSEINPUT), ('ki', KEYBDINPUT), ('hi', HARDWAREINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [('type', W.DWORD), ('u', _INPUTUNION)]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [('biSize', W.DWORD), ('biWidth', W.LONG), ('biHeight', W.LONG), ('biPlanes', W.WORD), ('biBitCount', W.WORD),
                ('biCompression', W.DWORD), ('biSizeImage', W.DWORD), ('biXPelsPerMeter', W.LONG), ('biYPelsPerMeter', W.LONG),
                ('biClrUsed', W.DWORD), ('biClrImportant', W.DWORD)]


_ENUMPROC = ctypes.WINFUNCTYPE(_bool, W.HWND, W.LPARAM)
_metrics = _fn(_user, 'GetSystemMetrics', _int, _int)
_get_cursor = _fn(_user, 'GetCursorPos', _bool, ctypes.POINTER(W.POINT))
_send_input = _fn(_user, 'SendInput', _uint, _uint, ctypes.POINTER(INPUT), _int)
_enum_windows = _fn(_user, 'EnumWindows', _bool, _ENUMPROC, W.LPARAM)
_is_visible = _fn(_user, 'IsWindowVisible', _bool, W.HWND)
_is_window = _fn(_user, 'IsWindow', _bool, W.HWND)
_is_iconic = _fn(_user, 'IsIconic', _bool, W.HWND)
_ex_style = _fn(_user, 'GetWindowLongW', W.LONG, W.HWND, _int)
_text_len = _fn(_user, 'GetWindowTextLengthW', _int, W.HWND)
_get_text = _fn(_user, 'GetWindowTextW', _int, W.HWND, W.LPWSTR, _int)
_class_name = _fn(_user, 'GetClassNameW', _int, W.HWND, W.LPWSTR, _int)
_window_rect = _fn(_user, 'GetWindowRect', _bool, W.HWND, ctypes.POINTER(RECT))
_placement = _fn(_user, 'GetWindowPlacement', _bool, W.HWND, ctypes.POINTER(WINDOWPLACEMENT))
_thread_pid = _fn(_user, 'GetWindowThreadProcessId', W.DWORD, W.HWND, ctypes.POINTER(W.DWORD))
_foreground = _fn(_user, 'GetForegroundWindow', W.HWND)
_set_foreground = _fn(_user, 'SetForegroundWindow', _bool, W.HWND)
_to_top = _fn(_user, 'BringWindowToTop', _bool, W.HWND)
_show = _fn(_user, 'ShowWindow', _bool, W.HWND, _int)
_attach = _fn(_user, 'AttachThreadInput', _bool, W.DWORD, W.DWORD, _bool)
_get_dc = _fn(_user, 'GetDC', _vp, W.HWND)
_release_dc = _fn(_user, 'ReleaseDC', _int, W.HWND, _vp)
_print_window = _fn(_user, 'PrintWindow', _bool, W.HWND, _vp, _uint)
_this_thread = _fn(_kernel, 'GetCurrentThreadId', W.DWORD)
_open_process = _fn(_kernel, 'OpenProcess', _vp, W.DWORD, _bool, W.DWORD)
_close_handle = _fn(_kernel, 'CloseHandle', _bool, _vp)
_image_name = _fn(_kernel, 'QueryFullProcessImageNameW', _bool, _vp, W.DWORD, W.LPWSTR, ctypes.POINTER(W.DWORD))
_new_dc = _fn(_gdi, 'CreateCompatibleDC', _vp, _vp)
_new_bitmap = _fn(_gdi, 'CreateCompatibleBitmap', _vp, _vp, _int, _int)
_select = _fn(_gdi, 'SelectObject', _vp, _vp, _vp)
_delete_obj = _fn(_gdi, 'DeleteObject', _bool, _vp)
_delete_dc = _fn(_gdi, 'DeleteDC', _bool, _vp)
_stretch = _fn(_gdi, 'StretchBlt', _bool, _vp, _int, _int, _int, _int, _vp, _int, _int, _int, _int, W.DWORD)
_stretch_mode = _fn(_gdi, 'SetStretchBltMode', _int, _vp, _int)
_brush_org = _fn(_gdi, 'SetBrushOrgEx', _bool, _vp, _int, _int, _vp)
_dib_bits = _fn(_gdi, 'GetDIBits', _int, _vp, _vp, _uint, _uint, _vp, ctypes.POINTER(BITMAPINFOHEADER), _uint)
_dwm_attr = _fn(_dwm, 'DwmGetWindowAttribute', ctypes.c_long, W.HWND, W.DWORD, _vp, W.DWORD) if _dwm else None

_MOUSE, _KEYBOARD = 0, 1
_MOVE, _ABSOLUTE, _WHEEL, _HWHEEL = 0x0001, 0x8000, 0x0800, 0x1000
_BUTTONS = {'left': (0x0002, 0x0004), 'right': (0x0008, 0x0010), 'middle': (0x0020, 0x0040)}  # 按下、放開
_KEYUP, _UNICODE, _EXTENDED = 0x0002, 0x0004, 0x0001
_WHEEL_DELTA = 120
PERMISSION_HINTS = ('Windows 不用另外開；鎖定畫面時、或前台是「以系統管理員身分執行」的視窗時點不到',
                    'Windows 不用另外開')
DOCK = '工作列'


class DesktopError(Exception):
    """工具失敗的原因（給她看的，要說得出缺什麼）"""


def permissions(ask: bool = False) -> dict:
    """Windows 沒有 macOS 那種權限開關，一律回有；ask 不做事；回傳 {control, capture}"""
    return {'control': True, 'capture': True}


def screen_size() -> tuple[int, int]:
    """主螢幕的大小（像素）；回傳 (寬, 高)"""
    return int(_metrics(0)), int(_metrics(1))


def cursor() -> tuple[int, int]:
    """滑鼠現在在哪；回傳 (x, y)"""
    p = W.POINT()
    _get_cursor(ctypes.byref(p))
    return int(p.x), int(p.y)


def _send(*items: INPUT) -> None:
    """一次送出幾個輸入事件；系統沒全收就丟錯；回傳 None"""
    arr = (INPUT * len(items))(*items)
    if _send_input(len(items), arr, ctypes.sizeof(INPUT)) != len(items):
        raise DesktopError('系統擋下了模擬的滑鼠鍵盤（可能在鎖定畫面，或前台是以系統管理員身分執行的視窗）')


def _mouse(flags: int, x: int = 0, y: int = 0, data: int = 0) -> INPUT:
    """做一個滑鼠事件；回傳 INPUT"""
    return INPUT(type=_MOUSE, u=_INPUTUNION(mi=MOUSEINPUT(dx=x, dy=y, mouseData=data & 0xFFFFFFFF, dwFlags=flags)))


def _key(vk: int = 0, up: bool = False, scan: int = 0, unicode: bool = False) -> INPUT:
    """做一個鍵盤事件（方向鍵這類要標「延伸鍵」）；回傳 INPUT"""
    flags = (_KEYUP if up else 0) | (_UNICODE if unicode else 0) | (_EXTENDED if vk in _EXTENDED_VK else 0)
    return INPUT(type=_KEYBOARD, u=_INPUTUNION(ki=KEYBDINPUT(wVk=vk, wScan=scan, dwFlags=flags)))


def _clamp(x: float, y: float) -> tuple[int, int]:
    """座標夾在主螢幕內；回傳 (x, y)"""
    w, h = screen_size()
    return min(max(0, int(round(float(x)))), w - 1), min(max(0, int(round(float(y)))), h - 1)


def _move_event(x: int, y: int) -> INPUT:
    """移到主螢幕的 (x, y)（絕對座標要換成 0～65535）；回傳 INPUT"""
    w, h = screen_size()
    return _mouse(_MOVE | _ABSOLUTE, round(x * 65535 / max(1, w - 1)), round(y * 65535 / max(1, h - 1)))


def move(x: float, y: float) -> None:
    """把滑鼠移到 (x, y)；回傳 None"""
    _send(_move_event(*_clamp(x, y)))


def click(x: float, y: float, button: str = 'left', clicks: int = 1) -> None:
    """移過去再點 clicks 下（連點夠快系統就認成雙擊）；回傳 None"""
    if button not in _BUTTONS:
        raise DesktopError(f'button 只能是 left、right、middle，收到 {button!r}')
    down, up = _BUTTONS[button]
    _send(_move_event(*_clamp(x, y)))
    time.sleep(0.05)
    for _ in range(max(1, int(clicks))):
        _send(_mouse(down), _mouse(up))
        time.sleep(0.04)


def drag(x1: float, y1: float, x2: float, y2: float, button: str = 'left', duration: float = 0.35) -> None:
    """按住從 (x1,y1) 分 20 步拖到 (x2,y2) 再放開（畫布、滑桿要中間的事件才收得到）；回傳 None"""
    if button not in _BUTTONS:
        raise DesktopError(f'button 只能是 left、right、middle，收到 {button!r}')
    down, up = _BUTTONS[button]
    (ax, ay), (bx, by) = _clamp(x1, y1), _clamp(x2, y2)
    _send(_move_event(ax, ay))
    _send(_mouse(down))
    steps = 20
    for i in range(1, steps + 1):
        _send(_move_event(round(ax + (bx - ax) * i / steps), round(ay + (by - ay) * i / steps)))
        time.sleep(max(0.0, float(duration)) / steps)
    _send(_mouse(up))


def scroll(lines: int, x: float | None = None, y: float | None = None, horizontal: bool = False) -> None:
    """捲動幾行（正數往上／往左，負數往下／往右，跟 Mac 版一樣）；給了座標先把滑鼠移過去；回傳 None"""
    if x is not None and y is not None:
        move(x, y)
        time.sleep(0.05)
    n = int(lines)
    # 直的：正數往上；橫的：Windows 正數是往右，Mac 版正數往左，所以反過來
    _send(_mouse(_HWHEEL, data=-n * _WHEEL_DELTA) if horizontal else _mouse(_WHEEL, data=n * _WHEEL_DELTA))


# 按鍵名 → Windows 的虛擬鍵碼；鍵名照 Mac 版（delete 是退格，forwarddelete 才是 Del）
_KEYS = {
    **{c: ord(c.upper()) for c in 'abcdefghijklmnopqrstuvwxyz0123456789'},
    ';': 0xBA, '=': 0xBB, ',': 0xBC, '-': 0xBD, '.': 0xBE, '/': 0xBF, '`': 0xC0, '[': 0xDB, '\\': 0xDC, ']': 0xDD, "'": 0xDE,
    'return': 0x0D, 'enter': 0x0D, 'tab': 0x09, 'space': 0x20, 'delete': 0x08, 'backspace': 0x08, 'escape': 0x1B, 'esc': 0x1B,
    'forwarddelete': 0x2E, 'insert': 0x2D, 'home': 0x24, 'end': 0x23, 'pageup': 0x21, 'pagedown': 0x22,
    'left': 0x25, 'up': 0x26, 'right': 0x27, 'down': 0x28,
    **{f'f{i}': 0x6F + i for i in range(1, 13)},
}
_MODS = {'ctrl': 0xA2, 'control': 0xA2, 'cmd': 0xA2, 'command': 0xA2, 'shift': 0xA0, 'alt': 0xA4, 'option': 0xA4, 'win': 0x5B, 'windows': 0x5B}
_EXTENDED_VK = {0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0x5B}
_SHOT_KEYS = {'printscreen', 'prtsc', 'prtscn', 'snapshot'}


def parse_keys(keys) -> list[str]:
    """「ctrl+s」或 ["ctrl","s"] 拆成小寫的鍵名；系統截圖鍵（PrintScreen、win+shift+s）直接拒絕：要截圖用 desktop_screenshot；回傳鍵名清單"""
    parts = keys if isinstance(keys, list) else str(keys or '').replace(' ', '').split('+')
    names = [str(k).strip().lower() for k in parts if str(k).strip()]
    if not names:
        raise DesktopError('keys 是空的')
    if _SHOT_KEYS & set(names) or ({'win', 'windows'} & set(names) and 'shift' in names and 's' in names):
        raise DesktopError('系統截圖鍵不按（會跳出截圖工具把畫面弄亂）；要截圖用 desktop_screenshot。')
    for n in names:
        if n not in _KEYS and n not in _MODS:
            raise DesktopError(f'不認得的鍵：{n!r}（可用 ctrl（cmd 也當 ctrl）、shift、alt、win、return、tab、escape、方向鍵 up/down/left/right、f1–f12、字母數字）')
    return names


def press(keys) -> list[str]:
    """按一組鍵：修飾鍵先按住、其他鍵按下放開、修飾鍵反過來放開；回傳按了哪些"""
    names = parse_keys(keys)
    mods = [_MODS[n] for n in names if n in _MODS]
    rest = [_KEYS[n] for n in names if n not in _MODS]
    events = [_key(m) for m in mods]
    for k in rest:
        events += [_key(k), _key(k, up=True)]
    events += [_key(m, up=True) for m in reversed(mods)]
    _send(*events)
    return names


def type_text(text: str, per_char: float = 0.01) -> int:
    """直接打出文字（中文也行，不經輸入法）；換行按 Enter；一字一組事件，留一點間隔免得程式收亂；回傳打了幾個字"""
    n = 0
    for ch in str(text):
        if ch == '\r':
            continue
        if ch == '\n':
            _send(_key(0x0D), _key(0x0D, up=True))
        else:
            units = struct.unpack(f'<{len(ch.encode("utf-16-le")) // 2}H', ch.encode('utf-16-le'))
            _send(*[e for u in units for e in (_key(scan=u, unicode=True), _key(scan=u, up=True, unicode=True))])
        n += 1
        if per_char > 0:
            time.sleep(per_char)
    return n


def _frame(h) -> tuple[int, int, int, int]:
    """視窗看得到的外框（不含系統加的透明陰影邊）；回傳 (x, y, 寬, 高)"""
    r = RECT()
    if not (_dwm_attr and _dwm_attr(h, 9, ctypes.addressof(r), ctypes.sizeof(r)) == 0):  # DWMWA_EXTENDED_FRAME_BOUNDS
        _window_rect(h, ctypes.byref(r))
    return r.left, r.top, r.right - r.left, r.bottom - r.top


def _cloaked(h) -> bool:
    """被系統藏起來的視窗（別的虛擬桌面、還沒開好的 UWP）；回傳 True/False"""
    v = ctypes.c_int(0)
    return bool(_dwm_attr and _dwm_attr(h, 14, ctypes.addressof(v), ctypes.sizeof(v)) == 0 and v.value)  # DWMWA_CLOAKED


def _app_name(pid: int) -> str:
    """程式的執行檔名（不含 .exe）；拿不到回空字串"""
    hp = _open_process(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not hp:
        return ''
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = W.DWORD(len(buf))
        if not _image_name(hp, 0, buf, ctypes.byref(size)):
            return ''
        return os.path.splitext(os.path.basename(buf.value))[0]
    finally:
        _close_handle(hp)


def _pid_of(h) -> int:
    """視窗屬於哪個程式；回傳 pid"""
    pid = W.DWORD(0)
    _thread_pid(h, ctypes.byref(pid))
    return int(pid.value)


def windows() -> tuple[int, list[dict]]:
    """所有一般視窗（前面的排前面；縮小的 onScreen=False）；回傳 (前台程式的 pid, 視窗清單)"""
    found: list[dict] = []
    names: dict[int, str] = {}

    def visit(h, _):
        if not _is_visible(h) or _cloaked(h):
            return True
        ex = _ex_style(h, -20)  # GWL_EXSTYLE
        if ex & 0x80 and not ex & 0x40000:  # 工具視窗（浮動工具列這類），除非它說自己是一般程式視窗
            return True
        cls = ctypes.create_unicode_buffer(256)
        _class_name(h, cls, 256)
        if cls.value in ('Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd'):  # 桌面和工作列
            return True
        iconic = bool(_is_iconic(h))
        if iconic:  # 縮小的視窗位置是假的，改用還原後的大小
            wp = WINDOWPLACEMENT(length=ctypes.sizeof(WINDOWPLACEMENT))
            _placement(h, ctypes.byref(wp))
            r = wp.rcNormal
            x, y, w, hh = r.left, r.top, r.right - r.left, r.bottom - r.top
        else:
            x, y, w, hh = _frame(h)
        if w < 100 or hh < 60:
            return True
        title = ctypes.create_unicode_buffer(_text_len(h) + 1)
        _get_text(h, title, len(title))
        pid = _pid_of(h)
        if pid not in names:
            names[pid] = _app_name(pid)
        found.append({'id': int(h), 'app': names[pid], 'pid': pid, 'title': title.value, 'onScreen': not iconic,
                      'x': x, 'y': y, 'w': w, 'h': hh})
        return True

    _enum_windows(_ENUMPROC(visit), 0)
    fg = _foreground()
    return (_pid_of(fg) if fg else 0), found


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
    tag = '' if w.get('onScreen', True) else ' [縮小了]'
    return f"#{w['id']} {w['app']}「{w['title'] or '（沒有標題）'}」 位置 ({int(w['x'])},{int(w['y'])}) 大小 {int(w['w'])}×{int(w['h'])}{tag}"


def activate(w: dict) -> None:
    """把那個視窗叫到最前面（縮小的先還原）；Windows 不讓背景程式隨便搶前台，所以先借前台那條執行緒的輸入；回傳 None"""
    h = W.HWND(int(w['id']))
    if not _is_window(h):
        raise DesktopError('那個視窗已經關了')
    if _is_iconic(h):
        _show(h, 9)  # SW_RESTORE
    fg = _foreground()
    them, me = (_thread_pid(fg, None) if fg else 0), _this_thread()
    attached = bool(them and them != me and _attach(me, them, True))
    try:
        _set_foreground(h)
        _to_top(h)
    finally:
        if attached:
            _attach(me, them, False)
    if _foreground() != h.value:  # 還是被擋：按放一下 Alt 解鎖再試一次
        _send(_key(0x12), _key(0x12, up=True))
        _set_foreground(h)


def minimize(w: dict) -> None:
    """把那個視窗縮到工作列；回傳 None"""
    h = W.HWND(int(w['id']))
    if not _is_window(h):
        raise DesktopError('那個視窗已經關了')
    _show(h, 6)  # SW_MINIMIZE


def _png(bgra: bytes, w: int, h: int) -> bytes:
    """把由上往下的 BGRA 像素寫成 PNG（RGB，zlib 壓縮）；回傳 PNG"""
    rgb = bytearray(w * h * 3)
    rgb[0::3], rgb[1::3], rgb[2::3] = bgra[2::4], bgra[1::4], bgra[0::4]
    stride = w * 3
    raw = b''.join(b'\x00' + rgb[i * stride:(i + 1) * stride] for i in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(bytes(raw), 6)) + chunk(b'IEND', b''))


def capture(window: dict | None = None, region: tuple[int, int, int, int] | None = None, max_width: int = 1600) -> tuple[bytes, dict]:
    """截圖（圖上座標＋原點＝螢幕座標）；window 給了只截那個視窗（被擋住也截得到），region 是 (x, y, 寬, 高)；
    比 max_width 寬就縮，scale 會寫出來；回傳 (PNG, {origin, width, height, scale})"""
    screen = _get_dc(None)
    if not screen:
        raise DesktopError('拿不到螢幕（可能在鎖定畫面）')
    made: list = []  # 要收掉的 (dc, 舊 bitmap, bitmap)
    try:
        def canvas(cw: int, ch: int):
            """開一張 cw×ch 的空白畫布；回傳它的 DC"""
            dc = _new_dc(screen)
            bmp = _new_bitmap(screen, cw, ch)
            if not dc or not bmp:
                raise DesktopError('系統沒有記憶體開截圖畫布')
            made.append((dc, _select(dc, bmp), bmp))
            return dc

        if window is not None:
            h = W.HWND(int(window['id']))
            if not _is_window(h):
                raise DesktopError('那個視窗已經關了')
            if _is_iconic(h):
                raise DesktopError('那個視窗縮小了，先用 desktop_focus_window 叫出來再截')
            wr = RECT()
            _window_rect(h, ctypes.byref(wr))
            ox, oy, w, hh = _frame(h)
            src = canvas(wr.right - wr.left, wr.bottom - wr.top)
            if not _print_window(h, src, 2):  # PW_RENDERFULLCONTENT：硬體加速畫的內容也截得到
                raise DesktopError('這個視窗不給截（PrintWindow 失敗）')
            sx, sy = ox - wr.left, oy - wr.top
        elif region is not None:
            ox, oy, w, hh = (int(v) for v in region)
            if w <= 0 or hh <= 0:
                raise DesktopError('region 的寬高要大於 0')
            src, sx, sy = screen, ox, oy
        else:
            ox, oy = 0, 0
            w, hh = screen_size()
            src, sx, sy = screen, 0, 0
        if w <= 0 or hh <= 0:
            raise DesktopError('那個視窗大小是 0，截不到')
        out_w = min(w, int(max_width)) if max_width else w
        out_h = max(1, round(hh * out_w / w))
        dst = canvas(out_w, out_h)
        _stretch_mode(dst, 4)  # HALFTONE：縮圖比較不會糊成一團
        _brush_org(dst, 0, 0, None)
        rop = 0x00CC0020 | (0x40000000 if src == screen else 0)  # SRCCOPY；截螢幕時加 CAPTUREBLT 連半透明視窗一起截
        if not _stretch(dst, 0, 0, out_w, out_h, src, sx, sy, w, hh, rop):
            raise DesktopError('截圖失敗（StretchBlt）')
        # 讀像素前要先把畫布從 DC 拿下來（GetDIBits 的規定）
        dc, old, bmp = made[-1]
        _select(dc, old)
        made[-1] = (dc, None, bmp)
        info = BITMAPINFOHEADER(biSize=ctypes.sizeof(BITMAPINFOHEADER), biWidth=out_w, biHeight=-out_h, biPlanes=1, biBitCount=32)
        buf = ctypes.create_string_buffer(out_w * out_h * 4)
        if _dib_bits(dst, bmp, 0, out_h, ctypes.addressof(buf), ctypes.byref(info), 0) != out_h:
            raise DesktopError('讀不出截圖的像素（GetDIBits）')
        return _png(buf.raw, out_w, out_h), {'origin': (ox, oy), 'width': w, 'height': hh, 'scale': out_w / w}
    finally:
        for dc, old, bmp in reversed(made):
            if old:
                _select(dc, old)
            _delete_obj(bmp)
            _delete_dc(dc)
        _release_dc(None, screen)
