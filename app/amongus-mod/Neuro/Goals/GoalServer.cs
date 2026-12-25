// 她下目標的入口（汀晚專案加的，SPEC FR-32）：本機 127.0.0.1 的 TCP，一行一個 JSON。
// 進來：{"id":1,"do":"state"}、{"id":2,"do":"goal","goal":"go","room":"MedBay"}、{"id":4,"do":"goal","goal":"task","task":3}、{"id":3,"do":"stop"}
// 回去：{"id":1,"ok":true,...}；目標做完、失敗、被打斷時主動送 {"event":"goal",...}
// 只聽本機；設了環境變數 WANWAN_AU_TOKEN 的話每個要求都要帶一樣的 token。埠號預設 6970（WANWAN_AU_PORT 可改）。
// 同時只服務一個連線（Node 的身體 src/au.js），新的連進來就換掉舊的。
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using Il2CppInterop.Runtime.Attributes;
using Reactor.Utilities.Attributes;
using UnityEngine;

namespace Neuro.Goals;

[RegisterInIl2Cpp]
public sealed class GoalServer : MonoBehaviour
{
    public static GoalServer Instance { get; private set; }

    // 入口現在有沒有人連著：有的話模組不自己挑目標、不自己開任務，全聽她的
    public static bool HasClient => Instance && Instance._client is { Connected: true };

    public GoalServer(IntPtr ptr) : base(ptr)
    {
    }

    private static readonly string Token = Environment.GetEnvironmentVariable("WANWAN_AU_TOKEN") ?? "";
    private static readonly int Port = int.TryParse(Environment.GetEnvironmentVariable("WANWAN_AU_PORT"), out int p) ? p : 6970;
    private static readonly HashSet<string> HudErrors = new(); // 這一串失敗裡已經完整記過的原因
    private static int _hudFails;                                // 面板資料連續拆不開幾次

    private readonly ConcurrentQueue<(TcpClient from, string line)> _inbox = new();
    private volatile TcpClient _client;
    private TcpListener _listener;

    private void Awake()
    {
        if (Instance)
        {
            Destroy(this);
            return;
        }

        Instance = this;

        try
        {
            _listener = new TcpListener(IPAddress.Loopback, Port);
            _listener.Start();
            new Thread(AcceptLoop) { IsBackground = true, Name = "Wanwan goal server" }.Start();
            Info($"[目標] 入口開在 127.0.0.1:{Port}{(Token == "" ? "" : "（要 token）")}");
        }
        catch (Exception e)
        {
            Error($"[目標] 入口開不起來（127.0.0.1:{Port}）：{e.Message}");
        }
    }

    // 背景執行緒：等連線；每條連線一條執行緒讀一行一行的要求，丟進佇列給主執行緒處理
    [HideFromIl2Cpp]
    private void AcceptLoop()
    {
        while (true)
        {
            try
            {
                TcpClient client = _listener.AcceptTcpClient();
                _client?.Close();
                _client = client;
                new Thread(() => ReadLoop(client)) { IsBackground = true, Name = "Wanwan goal client" }.Start();
            }
            catch (Exception e)
            {
                System.Console.WriteLine("[GOAL] accept: " + e.Message);
                Thread.Sleep(1000);
            }
        }
    }

    [HideFromIl2Cpp]
    private void ReadLoop(TcpClient client)
    {
        try
        {
            using StreamReader reader = new(client.GetStream(), new UTF8Encoding(false));
            while (reader.ReadLine() is { } line)
            {
                if (line.Length > 0) _inbox.Enqueue((client, line));
            }
        }
        catch (Exception)
        {
            // 對方斷線
        }

        client.Close();
        if (_client == client) _client = null;
    }

    // 主執行緒：處理要求（要碰遊戲裡的東西，只能在這裡做）
    private void Update()
    {
        while (_inbox.TryDequeue(out (TcpClient from, string line) item))
        {
            Dictionary<string, object> reply;
            object id = null;
            try
            {
                using JsonDocument doc = JsonDocument.Parse(item.line);
                JsonElement req = doc.RootElement;
                if (req.TryGetProperty("id", out JsonElement idElement)) id = idElement.Clone();
                // 自動離場是原連線上的一次接續，換連線後不執行排隊中的舊請求。
                if (Str(req, "goal") == "depart" && (item.from != _client || !HasClient)) continue;
                reply = Handle(req);
            }
            catch (Exception e)
            {
                Error($"[目標] 處理要求出錯：{e}");
                reply = Fail($"模組處理這個要求時出錯：{e.Message}");
            }

            reply["round"] = Meeting.Round;
            reply["mtg"] = Meeting.Id;
            reply["goalId"] = GoalHandler.GoalId;
            if (id != null) reply["id"] = id;
            Send(item.from, reply);
        }
    }

    // 處理一個要求，回傳要送回去的東西
    [HideFromIl2Cpp]
    private static Dictionary<string, object> Handle(JsonElement req)
    {
        if (Token != "" && Str(req, "token") != Token) return Fail("token 不對");

        if (req.TryGetProperty("round", out _) && (Str(req, "round") != Meeting.Round || !GoalHandler.Instance))
            return Fail("這一局已經結束");
        if (req.TryGetProperty("mtg", out _) && Str(req, "mtg") != Meeting.Id)
            return Fail("會議已經切換");
        string what = Str(req, "do");
        switch (what)
        {
            case "state":
                if (req.TryGetProperty("hud", out JsonElement hud) && hud.ValueKind == JsonValueKind.Object)
                {
                    // 她的數值與實際走勢只給
                    try
                    {
                        Vitals.Take(hud);
                        if (_hudFails > 0) Info($"[面板] 數值資料恢復正常，之前連續 {_hudFails} 次拆不開");
                        _hudFails = 0;
                        HudErrors.Clear();
                    }
                    catch (Exception e)
                    {
                        // 每秒問一次：每一種原因只完整記一次（最多 8 種，帶著現在連續第幾次），其餘每滿 60 次（約一分鐘）記一行次數，免得洗紀錄
                        _hudFails++;
                        if (HudErrors.Count < 8 && HudErrors.Add(e.Message)) Error($"[面板] 數值資料拆不開（連續第 {_hudFails} 次），這次不顯示、現況照常回：{e}");
                        else if (_hudFails % 60 == 0) Warning($"[面板] 數值資料連續 {_hudFails} 次拆不開：{e.Message}");
                    }
                }
                return GoalHandler.Instance ? GoalHandler.Instance.State() : OutsideState();

            case "goal":
                if (!GoalHandler.Instance) return Fail("現在不在一局裡（在主選單或大廳），不能下目標");
                return GoalHandler.Instance.Set(req);

            case "chat": // 她在遊戲聊天室說一句（開會、大廳、死了之後才能）
                return Meeting.Say(Str(req, "text"));

            case "vote": // 她投票：player 給名字，skip 跳過
                return Meeting.Vote(Str(req, "player"));

            case "practice": // 自由練習裡換職業來練（她說要練哪個）
                if (!GoalHandler.Instance) return Fail("現在不在一局裡");
                return GoalHandler.Instance.Practice(Str(req, "role"));

            case "give_body": // 測試用：自由練習裡讓一個假人倒下
                if (!GoalHandler.Instance) return Fail("現在不在一局裡");
                return GoalHandler.Instance.GiveBody();

            case "give_task": // 測試用：自由練習裡指定發一個任務
                if (!GoalHandler.Instance) return Fail("現在不在一局裡");
                return GoalHandler.Instance.GiveTask(Str(req, "type"), Str(req, "system"));

            case "dump_map": // 測試用：把整張地圖畫成一張圖（從 YouTube 影片找位置用）
                return MapDump.Dump(Str(req, "dir"));

            case "walk_inputs": // 測試用：替 YouTube 真人的走路軌跡算走路神經網路的輸入（WalkInputs.cs）
                return WalkInputs.Compute(req);

            case "stop":
                if (GoalHandler.Instance) GoalHandler.Instance.Clear();
                return new Dictionary<string, object> { ["ok"] = true, ["note"] = "停下來了，現在沒有目標" };

            default:
                return Fail($"不認得的 do：{what}（有 state、goal、stop、chat、vote、practice；自由練習測試用 give_task、give_body）");
        }
    }

    // 不在一局裡時的現況：只說在哪個畫面
    [HideFromIl2Cpp]
    private static Dictionary<string, object> OutsideState()
    {
        return new Dictionary<string, object>
        {
            ["ok"] = true,
            ["scene"] = LobbyBehaviour.Instance ? "lobby" : "menu",
        };
    }

    // 主動送一件事給連著的那一端（目標做完、失敗、被打斷）
    [HideFromIl2Cpp]
    public static void Push(Dictionary<string, object> ev)
    {
        if (!HasClient) return;
        var message = new Dictionary<string, object>(ev) { ["round"] = Meeting.Round, ["mtg"] = Meeting.Id };
        if (ev.TryGetValue("event", out object type) && type as string == "goal") message["goalId"] = GoalHandler.GoalId;
        Instance.Send(Instance._client, message);
    }

    [HideFromIl2Cpp]
    private void Send(TcpClient to, Dictionary<string, object> message)
    {
        try
        {
            byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message) + "\n");
            to.GetStream().Write(bytes, 0, bytes.Length);
        }
        catch (Exception)
        {
            // 對方斷線了：ReadLoop 會收尾
        }
    }

    [HideFromIl2Cpp]
    public static Dictionary<string, object> Fail(string note) => new() { ["ok"] = false, ["note"] = note };

    // 從要求裡拿一個欄位當字串（字串或數字都收）；沒有回空字串
    [HideFromIl2Cpp]
    public static string Str(JsonElement req, string key)
    {
        if (!req.TryGetProperty(key, out JsonElement value)) return "";
        return value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : value.GetRawText();
    }

    // 從要求裡拿一個數字；沒有或不是數字回 fallback
    [HideFromIl2Cpp]
    public static float Num(JsonElement req, string key, float fallback)
    {
        if (!req.TryGetProperty(key, out JsonElement value)) return fallback;
        if (value.ValueKind == JsonValueKind.Number) return value.GetSingle();
        return float.TryParse(value.GetString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float n) ? n : fallback;
    }
}
