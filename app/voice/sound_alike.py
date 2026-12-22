# -*- coding: utf-8 -*-
"""依本機詞表標註音同或音近的字詞，保留聽寫原文。使用 --selftest 可執行合成案例。"""
import os
import sys

NAMES_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "names.txt")
_cache = {}


def read_names(path=NAMES_FILE):
    """讀名單；回傳字串 list（長的在前；讀不到回 []，就什麼都不標）"""
    try:
        with open(path, encoding="utf-8") as f:
            names = [l.strip() for l in f if l.strip() and not l.lstrip().startswith("#")]
        return sorted(set(names), key=len, reverse=True)
    except OSError:
        return []


def _han(ch):
    """是不是漢字；回傳 bool"""
    return "一" <= ch <= "鿿"


def _sound(ch):
    """一個漢字的讀音（拼音、不分聲調）；沒裝 pypinyin 回 None"""
    if ch not in _cache:
        try:
            from pypinyin import lazy_pinyin
            _cache[ch] = lazy_pinyin(ch)[0]
        except Exception:
            _cache[ch] = None
    return _cache[ch]


def _loose(py):
    """拼音放寬成聽起來差不多的：前後鼻音不分（ang→an、eng→en、ing→in）、捲舌不分（zh→z、ch→c、sh→s）；回傳字串"""
    if py[:2] in ("zh", "ch", "sh"):
        py = py[0] + py[2:]
    return py[:-1] if py.endswith(("ang", "eng", "ing")) else py


def mark_sound_alikes(text, names):
    """text 裡跟名單某個詞讀音一樣、字不同的地方，後面加「（音同：那個詞）」，鼻音、捲舌不分才一樣的加「（音近：那個詞）」；
    本來就寫對的、名單是空的、沒裝 pypinyin 都原樣回傳；回傳字串"""
    text = str(text or "")
    if not text or not names:
        return text
    used = [False] * len(text)  # 已經對到的位置（寫對的名字、標過的）不再標
    marks = {}
    for name in names:
        n = len(name)
        if n < 2 or not all(_han(c) for c in name):
            continue
        want = [_sound(c) for c in name]
        if None in want:
            return text
        near = [_loose(s) for s in want]
        for i in range(len(text) - n + 1):
            piece = text[i:i + n]
            if any(used[i:i + n]) or not all(_han(c) for c in piece):
                continue
            if piece == name:
                used[i:i + n] = [True] * n
            elif (got := [_sound(c) for c in piece]) == want or [_loose(s) for s in got] == near:
                used[i:i + n] = [True] * n
                marks[i + n] = f"{'音同' if got == want else '音近'}：{name}"
    if not marks:
        return text
    out = []
    for i, ch in enumerate(text):
        if i in marks:
            out.append(f"（{marks[i]}）")
        out.append(ch)
    if len(text) in marks:
        out.append(f"（{marks[len(text)]}）")
    return "".join(out)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if "--selftest" in sys.argv:
        names = sorted(["汀晚", "晚晚", "小雨", "星夢"], key=len, reverse=True)
        m = lambda t: mark_sound_alikes(t, names)  # noqa: E731
        assert m("玩婉，你說句話。") == "玩婉（音同：晚晚），你說句話。", m("玩婉，你說句話。")
        assert m("我聽完能識別曉羽的聲音") == "我聽完（音同：汀晚）能識別曉羽（音同：小雨）的聲音", m("我聽完能識別曉羽的聲音")
        assert m("晚晚你在嗎") == "晚晚你在嗎", "寫對的不標"
        assert m("汀晚晚安") == "汀晚晚安", "寫對的名字佔掉的字不再拿去對別的"
        assert m("王玩。往婉說句話") == "王玩（音近：晚晚）。往婉（音近：晚晚）說句話", m("王玩。往婉說句話")
        assert m("王文是哪位") == "王文是哪位", "讀音差更多的抓不到"
        assert m("叫小宇") == "叫小宇（音同：小雨）", "在句尾也標得到"
        assert m("hello 你好") == "hello 你好" and m("") == "" and mark_sound_alikes("玩婉", []) == "玩婉"
        assert read_names("/沒有這個檔") == []
        assert all(len(x) >= 2 for x in read_names()), "名單裡每個詞至少兩個字"
        print("sound_alike 自我檢查通過；名單：", "、".join(read_names()))
