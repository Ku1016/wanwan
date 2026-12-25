// FR-32：只在
using System;
using System.Collections.Generic;
using System.Text.Json;
using Il2CppInterop.Runtime.Attributes;
using Reactor.Utilities.Attributes;
using UnityEngine;

namespace Neuro.Goals;

[RegisterInIl2Cpp]
public sealed class Vitals : MonoBehaviour
{
    private const float Width = 296, Header = 51;
    private static readonly Color32 Ink = new(244, 243, 240, 255), Muted = new(191, 190, 198, 255);
    private static readonly Color32 Purple = new(169, 155, 245, 255), Amber = new(223, 167, 95, 255), Mint = new(116, 205, 162, 255);
    private static readonly string[] Keys = { "fear", "impulse", "bored" };
    private static readonly int[] Points = new int[3];
    private static readonly string[] Reasons = new string[3];
    private const int Columns = 60, Rows = 20;
    private static readonly int[,] Samples = new int[3, Columns];
    private static readonly bool[] HasTrend = new bool[3];
    private static int _revision;
    private int _drawn = -1;
    private readonly Texture2D[] _traces = new Texture2D[3];
    private readonly GUIStyle[] _plots = new GUIStyle[3];
    private static readonly List<string> Estimates = new();
    private static string _round = "", _meeting = "", _phase = "", _goal = "", _suspect = "", _target = "";
    private static bool _imp, _model;
    private static float _last = -100;
    private Font _font;
    private readonly List<Texture2D> _textures = new();
    private GUIStyle _surface, _card, _dot, _badge, _rail, _hint, _text, _title, _number, _tag;
    private GUIStyle[] _bars;
    private float _scale;
    private bool _visible = true, _placed, _drag;
    private Rect _at;
    private Vector2 _grab;

    public Vitals(IntPtr ptr) : base(ptr) { }

    // 讀取單一快照，不把舊局、前一場會議或失聯前的資料畫成現況。
    [HideFromIl2Cpp]
    public static void Take(JsonElement hud)
    {
        JsonElement Get(JsonElement e, string k) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(k, out var v) ? v : default;
        string Text(JsonElement e, string k) => Get(e, k).ValueKind == JsonValueKind.String ? Get(e, k).GetString() ?? "" : "";
        int Num(JsonElement e, string k) => Get(e, k).ValueKind == JsonValueKind.Number && Get(e, k).TryGetInt32(out var n) ? Mathf.Clamp(n, 0, 100) : 0;
        string Value(JsonElement e) => Text(e, "name") + "   " + Num(e, "v");
        _last = -100; // 先讓舊畫面失效：拆到一半出錯時不畫新舊混在一起的數字，全部拆完才在最後重新標成可顯示
        _round = Text(hud, "round");
        _meeting = Text(hud, "mtg");
        _phase = Text(hud, "phase");
        _goal = Text(hud, "goal");
        _imp = Get(hud, "impostor").ValueKind == JsonValueKind.True;
        var reasons = Get(hud, "reasons");
        var trend = Get(hud, "trend");
        bool changed = false;
        for (int i = 0; i < Keys.Length; i++)
        {
            Points[i] = Num(hud, Keys[i]);
            Reasons[i] = Text(reasons, Keys[i]);
            var series = Get(trend, Keys[i]);
            bool valid = series.ValueKind == JsonValueKind.Array && series.GetArrayLength() == Columns;
            if (HasTrend[i] != valid) changed = true;
            HasTrend[i] = valid;
            if (!valid) continue;
            for (int x = 0; x < Columns; x++)
            {
                var e = series[x];
                int n = e.ValueKind == JsonValueKind.Number && e.TryGetInt32(out int value) && value >= 0 && value <= 100 ? value : -1;
                if (Samples[i, x] == n) continue;
                Samples[i, x] = n;
                changed = true;
            }
        }
        if (changed) _revision++;
        var sus = Get(hud, "sus");
        var kill = Get(hud, "kill");
        _suspect = Text(sus, "name") == "" ? "—" : Value(sus);
        _target = !_imp || _meeting != "" || _phase == "已死亡" ? "—"
            : Text(kill, "name") != "" ? Value(kill)
            : Num(hud, "targets") > 0 ? "可見目標   0" : $"時間壓力   {Num(kill, "v")}";
        var learned = Get(hud, "learned");
        var on = Get(hud, "learnedOn");
        _model = learned.ValueKind == JsonValueKind.Object;
        Estimates.Clear();
        // 缺模型或按鍵尚未亮起時留空。真正估計為零時才顯示 0%。
        void Add(string key, string label)
        {
            if (Get(on, key).ValueKind == JsonValueKind.True && Get(learned, key).ValueKind == JsonValueKind.Number)
                Estimates.Add($"{label} {Num(learned, key)}%");
        }
        Add("report", "報告");
        if (_imp)
        {
            Add("kill", "擊殺"); Add("vent", "鑽管"); Add("sabotage", "破壞"); Add("shift", "變身"); Add("vanish", "隱形");
        }
        var age = Get(hud, "age");
        _last = Time.unscaledTime - (age.ValueKind == JsonValueKind.Number ? age.GetSingle() : 0f);
    }

    // 收起面板時也結束拖曳。
    private void Update()
    {
        if (!Input.GetKeyDown(KeyCode.F2)) return;
        _visible = !_visible;
        _drag = false;
    }

    // IL2CPP 的 RectOffset 沒有四參數建構子，回傳四邊相同的邊距。
    private static RectOffset Pad(int n) => new() { left = n, right = n, top = n, bottom = n };

    // 以九宮格背景畫圓角與細邊，避開遊戲移除的 GUI.DrawTexture。貼圖只在建置樣式時產生。
    private GUIStyle Shape(Color fill, int radius, bool border = false)
    {
        int r = Math.Max(1, Mathf.RoundToInt(radius * _scale)), size = r * 2 + 3;
        Texture2D tex = new(size, size) { hideFlags = HideFlags.HideAndDontSave, wrapMode = TextureWrapMode.Clamp };
        for (int y = 0; y < size; y++)
        for (int x = 0; x < size; x++)
        {
            float dx = Mathf.Max(0, Mathf.Abs(x - r - 1) - 1);
            float dy = Mathf.Max(0, Mathf.Abs(y - r - 1) - 1);
            float edge = r + 0.5f - Mathf.Sqrt(dx * dx + dy * dy);
            Color color = border && edge < 1.5f ? Color.Lerp(fill, Ink, 0.14f) : fill;
            color.a *= Mathf.Clamp01(edge);
            tex.SetPixel(x, y, color);
        }
        tex.Apply();
        _textures.Add(tex);
        GUIStyle style = new() { padding = Pad(0), margin = Pad(0), border = Pad(r + 1) };
        style.normal.background = tex;
        return style;
    }

    // 回傳不解讀玩家名字中標籤、固定單行的文字樣式。
    private GUIStyle Label(int size, Color ink, bool bold = false, bool right = false)
    {
        GUIStyle style = new(GUI.skin.label)
        {
            font = _font, fontSize = Mathf.Max(1, Mathf.RoundToInt(size * _scale)),
            richText = false, wordWrap = false, clipping = TextClipping.Clip, padding = Pad(0), margin = Pad(0),
            fontStyle = bold ? FontStyle.Bold : FontStyle.Normal,
            alignment = right ? TextAnchor.MiddleRight : TextAnchor.MiddleLeft
        };
        style.normal.textColor = ink;
        return style;
    }

    // 釋放本面板自己建立的背景貼圖。
    private void Release()
    {
        foreach (var texture in _textures) if (texture) Destroy(texture);
        _textures.Clear();
    }

    // 預留線寬，回傳實際分數在趨勢圖上的高度。
    private static int TraceY(int value) => Mathf.RoundToInt((Rows - 2) * value / 100f);

    // 每次數值改變才更新三張小貼圖。
    private void UpdateTraces()
    {
        if (_drawn == _revision) return;
        for (int i = 0; i < Keys.Length; i++)
        {
            if (!HasTrend[i]) continue;
            Color ink = i == 0 ? Purple : i == 1 ? Amber : Mint;
            var tex = _traces[i];
            // 每兩秒一格。缺格不補值也不連線，端點即使在零分仍看得到。
            for (int x = 0; x < Columns; x++)
            {
                int value = Samples[i, x];
                int prev = x > 0 ? Samples[i, x - 1] : -1;
                int top = TraceY(value);
                int start = prev < 0 ? top : TraceY(prev);
                for (int y = 0; y < Rows; y++)
                {
                    bool line = value >= 0 && y >= Math.Min(top, start) && y <= Math.Max(top, start) + 1;
                    tex.SetPixel(x, y, line ? ink : Color.clear);
                }
            }
            tex.Apply();
        }
        _drawn = _revision;
    }

    // 換解析度時重建樣式，使用和工作台一致的色票。
    private void Prepare(float scale)
    {
        Release();
        _scale = scale;
        if (!_font)
        {
            _font = Font.CreateDynamicFontFromOSFont(new[] { "Microsoft JhengHei UI", "Microsoft JhengHei", "Microsoft YaHei UI", "Arial" }, 14);
            if (_font) _font.hideFlags = HideFlags.HideAndDontSave;
        }
        _surface = Shape(new Color32(22, 22, 24, 239), 15, true);
        _card = Shape(new Color32(36, 36, 40, 244), 10);
        _dot = Shape(Mint, 3);
        _badge = Shape(new Color32(54, 50, 74, 255), 7);
        _rail = Shape(new Color32(62, 61, 69, 255), 1);
        _bars = new[] { Shape(Purple, 1), Shape(Amber, 1), Shape(Mint, 1) };
        for (int i = 0; i < Keys.Length; i++)
        {
            var tex = _traces[i] = new Texture2D(Columns, Rows) { hideFlags = HideFlags.HideAndDontSave, filterMode = FilterMode.Point };
            _textures.Add(tex);
            var plot = _plots[i] = new GUIStyle { padding = Pad(0), margin = Pad(0) };
            plot.normal.background = tex;
        }
        _drawn = -1;
        _title = Label(15, Ink, true);
        _tag = Label(12, Purple, true);
        _text = Label(13, Ink);
        _hint = Label(11, Muted);
        _number = Label(15, Ink, true, true);
    }

    // 遊戲卸載面板時釋放資源。
    private void OnDestroy()
    {
        Release();
        if (_font) Destroy(_font);
    }

    // 面板內的座標換成螢幕上的矩形。要寫成 static、位置和比例明傳：寫成 OnGUI 裡的區域函式會同時抓 this 和 scale，
    // 被編成帶閉包結構的
    private static Rect Box(Rect at, float scale, float x, float y, float w, float h) => new(at.x + x * scale, at.y + y * scale, w * scale, h * scale);

    // 按視窗大小限制比例，拖曳後仍將整張卡留在可視範圍。
    private void OnGUI()
    {
        float age = Time.unscaledTime - _last;
        if (!_visible || age >= 5f || !GoalHandler.Instance || _round != Meeting.Round || _meeting != Meeting.Id) return;
        float height = 305 + (_imp ? 26 : 0) + (_model ? 26 + Math.Max(1, (Estimates.Count + 2) / 3) * 20 : 0);
        float scale = Mathf.Min(Mathf.Max(0.85f, Screen.height / 870f), Mathf.Min(Screen.width / (Width + 16), Screen.height / (height + 16)));
        if (scale <= 0) return;
        if (_surface == null || !_font || !_surface.normal.background || !Mathf.Approximately(scale, _scale)) Prepare(scale);
        UpdateTraces();
        _at.width = Width * scale;
        _at.height = height * scale;
        if (!_placed) { _at.x = Screen.width - _at.width - 12 * scale; _at.y = Screen.height * 0.18f; _placed = true; }
        Event ev = Event.current;
        if (ev.type == EventType.MouseDown && ev.button == 0 && Box(_at, scale, 0, 0, Width, Header).Contains(ev.mousePosition))
        { _drag = true; _grab = ev.mousePosition - _at.position; ev.Use(); }
        else if (ev.type == EventType.MouseDrag && _drag) { _at.position = ev.mousePosition - _grab; ev.Use(); }
        else if (ev.type == EventType.MouseUp) _drag = false;
        _at.x = Mathf.Clamp(_at.x, 0, Screen.width - _at.width);
        _at.y = Mathf.Clamp(_at.y, 0, Screen.height - _at.height);
        Color saved = GUI.color;
        try
        {
            if (age > 2.5f) GUI.color = new Color(1, 1, 1, 0.78f);
            GUI.Label(_at, "", _surface);
            GUI.Label(Box(_at, scale, 16, 18, 8, 8), "", age > 2.5f ? _rail : _dot);
            GUI.Label(Box(_at, scale, 32, 10, 40, 24), "汀晚", _title);
            GUI.Label(Box(_at, scale, 76, 11, 47, 22), "", _badge);
            GUI.Label(Box(_at, scale, 87, 11, 36, 22), _imp ? "內鬼" : "船員", _tag);
            GUI.Label(Box(_at, scale, 132, 10, 148, 24), _phase, _number);
            GUI.Label(Box(_at, scale, 16, 33, 264, 18), age > 2.5f ? $"等待更新 · {(int)age} 秒前" : _goal == "" ? (_phase == "待命" ? "等候下一個目標" : "對局狀態") : "目前目標  ·  " + _goal, _hint);
            float y = 57;
            for (int i = 0; i < 3; i++, y += 60)
            {
                string label = i == 0 ? (_imp ? "怕被發現" : "害怕") : i == 1 ? "衝動" : "想做別的";
                GUI.Label(Box(_at, scale, 10, y, 276, 54), "", _card);
                GUI.Label(Box(_at, scale, 20, y + 3, 64, 20), label, _text);
                GUI.Label(Box(_at, scale, 84, y + 3, 32, 20), Points[i].ToString(), _number);
                GUI.Label(Box(_at, scale, 120, y + 4, 36, 20), "/ 100", _hint);
                GUI.Label(Box(_at, scale, 20, y + 25, 132, 3), "", _rail);
                if (Points[i] > 0) GUI.Label(Box(_at, scale, 20, y + 25, Math.Max(3f, 132 * Points[i] / 100f), 3), "", _bars[i]);
                if (HasTrend[i]) GUI.Label(Box(_at, scale, 164, y + 7, 110, Rows), "", _plots[i]);
                GUI.Label(Box(_at, scale, 20, y + 30, 254, 20), Reasons[i], _hint);
            }
            GUI.Label(Box(_at, scale, 16, y, 80, 21), "最懷疑", _hint);
            GUI.Label(Box(_at, scale, 96, y, 184, 21), _suspect, _number);
            y += 26;
            if (_imp)
            {
                GUI.Label(Box(_at, scale, 16, y, 80, 21), "殺意", _hint);
                GUI.Label(Box(_at, scale, 96, y, 184, 21), _target, _number);
                y += 26;
            }
            if (_model)
            {
                GUI.Label(Box(_at, scale, 16, y, 264, 22), "實況估計  ·  下一秒按鍵機率", _hint);
                y += 26;
                if (Estimates.Count == 0) GUI.Label(Box(_at, scale, 16, y, 264, 20), "—", _text);
                for (int i = 0; i < Estimates.Count; i++)
                    GUI.Label(Box(_at, scale, 16 + i % 3 * 90, y + i / 3 * 20, 88, 20), Estimates[i], _text);
            }
            GUI.Label(Box(_at, scale, 16, height - 30, 264, 18), HasTrend[0] ? "近 2 分鐘走勢   ·   F2 顯示 / 隱藏   ·   拖曳標題" : "F2 顯示 / 隱藏     拖曳標題移動", _hint);
        }
        finally { GUI.color = saved; }
    }
}
