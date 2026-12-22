using System;
using System.Collections.Generic;
using System.Linq;
using Il2CppInterop.Runtime.Attributes;
using Neuro.Events;
using Neuro.Pathfinding.DataStructures;
using Neuro.Recording.Common;
using Reactor.Utilities.Attributes;
using Reactor.Utilities.Extensions;
using UnityEngine;
using Vector2 = UnityEngine.Vector2;

namespace Neuro.Pathfinding;

[RegisterInIl2Cpp, ShipStatusComponent]
public sealed class PathfindingHandler : MonoBehaviour
{
    public float GridDensity { get; set; }
    public int GridBaseWidth { get; set; }

    public int GridSize => (int) (GridBaseWidth * GridDensity);
    public int GridLowerBounds => Mathf.RoundToInt(GridSize / -2f);
    public int GridUpperBounds => Mathf.RoundToInt(GridSize / 2f);

    public GameObject VisualPointParent { get; private set; }

    public static PathfindingHandler Instance { get; private set; }

    private static Vector2 _localPlayerPosition => (Vector2) PlayerControl.LocalPlayer.transform.position + PlayerControl.LocalPlayer.Collider.offset / 2;

    public PathfindingHandler(IntPtr ptr) : base(ptr)
    {
    }

    private PathfindingThread _thread;

    // 汀晚：true 時路線馬上算好（PathfindingThread.Immediate；WalkInputs.cs 用）
    public bool Immediate { get => _thread.Immediate; set => _thread.Immediate = value; }

    // 汀晚：這個路點是不是梯子、移動平台的搭乘點（PathfindingThread.IsTransport）
    public bool IsTransport(Vector2 node) => _thread.IsTransport(node);

    private void Awake()
    {
        if (Instance)
        {
            Destroy(this);
            return;
        }

        Instance = this;

        InitializeGridSizes();
        InitializeThread();
    }

    private void OnDestroy()
    {
        System.Console.WriteLine("[PATHFINDING] Trying to shut down (destroyed)...");
        _thread.Stop();
    }

    private void OnApplicationQuit()
    {
        System.Console.WriteLine("[PATHFINDING] Trying to shut down...");
        _thread.Stop();
    }

    public void InitializeGridSizes()
    {
        switch (ShipStatus.Instance.GetTypeForMessage())
        {
            case MapType.Dleks:
            case MapType.Skeld:
                GridDensity = 4.489812374114990234375f;
                GridBaseWidth = 58;
                break;

            case MapType.MiraHq:
                GridDensity = 4.404010295867919921875f;
                GridBaseWidth = 80;
                break;

            case MapType.Polus:
                GridDensity = 4.5252170562744140625f;
                GridBaseWidth = 96;
                break;

            case MapType.Airship:
                GridDensity = 4.333333f;
                GridBaseWidth = 100;
                break;

            default:
                Warning("The map requested lacks fine-tuned grid sizes! Defaulting to backup values.");
                GridDensity = 4.5f;
                GridBaseWidth = 100;
                break;
        }
    }

    public void InitializeThread()
    {
        if (VisualPointParent) VisualPointParent.Destroy();
        VisualPointParent = new GameObject("Visual Point Parent");

        List<Vector2> accessiblePositions = new()
        {
            ShipStatus.Instance.MeetingSpawnCenter + Vector2.down * ShipStatus.Instance.SpawnRadius
        };

        if (ShipStatus.Instance.GetTypeForMessage() == MapType.Airship)
        {
            accessiblePositions.Add(ShipStatus.Instance.AllConsoles.First(c => c.TaskTypes.Contains(TaskTypes.EnterIdCode)).transform.position + new Vector3(0, -0.5f));
            accessiblePositions.Add(ShipStatus.Instance.AllConsoles.First(c => c.TaskTypes.Contains(TaskTypes.StopCharles) && c.ConsoleId == 1).transform.position + new Vector3(0, -0.5f));
        }

        _thread?.Stop();
        _thread = new PathfindingThread(GenerateNodeGrid(), accessiblePositions, VisualPointParent.transform);
        _thread.Start();

        // 查問題用：WANWAN_AU_APPROACH 設了，開圖時就把名字符合的控制台周圍的格子都印出來（不用等走到那裡）
        string debug = System.Environment.GetEnvironmentVariable("WANWAN_AU_APPROACH") ?? "";
        if (debug != "")
            foreach (Console c in ShipStatus.Instance.AllConsoles)
                if (c && c.name.Contains(debug, System.StringComparison.OrdinalIgnoreCase)) TargetPoint(c);

        // 消毒室：記下每個開門面板和它開的那扇門（DoorDetour 用）
        _decon.Clear();
        foreach (DeconControl panel in UnityEngine.Object.FindObjectsOfType<DeconControl>())
        {
            if (!panel.System) continue;
            bool upper = panel.OnUse.m_PersistentCalls.m_Calls._items[0].arguments.boolArgument;
            var which = upper ? panel.System.UpperDoor : panel.System.LowerDoor;
            Collider2D door = which.TryCast<PlainDoor>() is { } plain ? plain.myCollider : which.TryCast<ManualDoor>() is { } manual ? manual.myCollider : null;
            if (!door) continue;
            _decon.Add((door, panel));
            if (debug != "")
            {
                Info($"[尋路] 消毒室面板 {panel.name}（{panel.transform.position.x:F1},{panel.transform.position.y:F1}）可用距離 {panel.usableDistance:F2}，開{(upper ? "上" : "下")}門；門的範圍 x {door.bounds.min.x:F1}～{door.bounds.max.x:F1}、y {door.bounds.min.y:F1}～{door.bounds.max.y:F1}");
            }
        }
    }

    [HideFromIl2Cpp]
    private Node[,] GenerateNodeGrid()
    {
        Node[,] grid = new Node[GridSize, GridSize];

        const float OFFSET = 1 / 5f; // Must be less than 1 / 4f or it will flood fill through walls
        Vector2[] offsetCoords =
        {
            new(-OFFSET, -OFFSET), new(0, -OFFSET), new(OFFSET, -OFFSET),
            new(-OFFSET, 0), Vector2.zero, new(OFFSET, 0),
            new(-OFFSET, OFFSET), new(0, OFFSET), new(OFFSET, OFFSET)
        };

        for (int x = 0; x < GridSize; x++)
        for (int y = 0; y < GridSize; y++)
        {
            Vector2 point = Vector2.zero;
            Component transport = null;
            bool accessible = false;
            for (int i = 0; i < 9; i++)
            {
                int b = (i * 4 + 4) % 9; // Noncontinuous linear index through the array
                if (TryGetAccessiblePoint(x - GridUpperBounds + offsetCoords[b].x, y - GridUpperBounds + offsetCoords[b].y, out point, out transport))
                {
                    accessible = true;
                    break;
                }
            }

            Node node;
            switch (transport)
            {
                case Ladder ladder:
                    node = new Node(point, new Vector2Int(x, y), accessible)
                    {
                        color = Color.green,
                        transportSelfId = ladder.GetInstanceID(),
                        transportTargetId = ladder.Destination.GetInstanceID()
                    };
                    break;

                case PlatformConsole platform:
                    node = new PlatformNode(point, new Vector2Int(x, y), accessible, platform)
                    {
                        color = Color.blue,
                        transportSelfId = platform.GetInstanceID(),
                        transportTargetId = FindObjectsOfType<PlatformConsole>().First(p => p.GetInstanceID() != platform.GetInstanceID()).GetInstanceID()
                    };
                    break;

                default:
                    node = new Node(point, new Vector2Int(x, y), accessible);
                    break;
            }

            grid[x, y] = node;
        }

        return grid;
    }

    private bool TryGetAccessiblePoint(float x, float y, out Vector2 point, out Component usable)
    {
        float nodeRadius = 1 / GridDensity;
        point = new Vector2(x / GridDensity, y / GridDensity);

        // Get the colliders overlapping this point
        Collider2D[] overlappingColliders = Physics2D.OverlapCircleAll(point, nodeRadius, Constants.ShipAndAllObjectsMask);

        // OUT the ladder that it's overlapping, if any
        usable = null;
        if (overlappingColliders.Select(c => c.GetComponentInParent<Ladder>()).FirstOrDefault(l => l) is { } foundLadder) usable = foundLadder;
        if (overlappingColliders.Select(c => c.GetComponentInParent<PlatformConsole>()).FirstOrDefault(p => p) is { } foundPlatform) usable = foundPlatform;

        // Return whether or not this point is accessible
        return overlappingColliders.All(col => col.isTrigger || col.GetComponentInParent<SomeKindaDoor>());
    }

    private float GetPathLength(Vector2 start, Vector2 target, string identifier)
    {
        if (string.IsNullOrEmpty(identifier)) throw new ArgumentException("Identifier cannot be null or empty");

        _thread.RequestPath(start, target, identifier);
        if (!_thread.TryGetPath(identifier, out _, out float length)) return -1;

        return length;
    }

    public float GetPathLength(Vector2 target, string identifier) => GetPathLength(_localPlayerPosition, target, identifier);

    public float GetPathLength(Vector2 target, int identifier) => GetPathLength(target, identifier.ToString());

    public float GetPathLength(Component target) => GetPathLength(TargetPoint(target), target.GetInstanceID());

    // 汀晚：要走去控制台時的目的地。
    //
    // 改找它附近走得到、而且照遊戲的條件按得到的點（由近到遠一圈一圈找）；找不到就照原本用控制台的位置。一個控制台只算一次。
    private readonly Dictionary<int, Vector2> _approach = new();

    private readonly Dictionary<int, Vector2> _roomPoint = new();

    // 走去一個房間時的目的地：房間範圍裡、走得到、不在門上的格子當中，離範圍中心最近的那一格；一個房間只算一次。
    // 原本直接用範圍的中心，中心不在可走的格子上時尋路會改到最近的可走格子，那一格可能在房間外面
    //
    public Vector2 RoomPoint(PlainShipRoom room)
    {
        int id = room.GetInstanceID();
        if (_roomPoint.TryGetValue(id, out Vector2 cached)) return cached;

        Bounds b = room.roomArea.bounds;
        Vector2 center = b.center, best = center;
        float bestDist = float.MaxValue;
        for (int gx = Mathf.FloorToInt(b.min.x * GridDensity); gx <= Mathf.CeilToInt(b.max.x * GridDensity); gx++)
        {
            for (int gy = Mathf.FloorToInt(b.min.y * GridDensity); gy <= Mathf.CeilToInt(b.max.y * GridDensity); gy++)
            {
                Vector2 p = new(gx / GridDensity, gy / GridDensity);
                float d = Vector2.Distance(p, center);
                if (d >= bestDist || !room.roomArea.OverlapPoint(p) || !_thread.IsReachable(p)) continue;
                if (!Physics2D.OverlapCircleAll(p, 1 / GridDensity, Constants.ShipAndAllObjectsMask).All(c => c.isTrigger)) continue; // 有牆或門
                best = p;
                bestDist = d;
            }
        }

        if (Vector2.Distance(best, center) > 0.5f) Info($"[尋路] 去 {room.RoomId} 改走到 ({best.x:F1},{best.y:F1})（房間範圍的中心 ({center.x:F1},{center.y:F1}) 不在房間裡可走的格子上）");
        _roomPoint[id] = best;
        return best;
    }

    // 消毒室的門和開它的面板（一扇門兩個面板，門外一個、消毒室裡一個）
    private readonly List<(Collider2D door, DeconControl panel)> _decon = new();

    // 路線接下來要穿過一扇關著的消毒門時，回傳 true 和
    // 到了就正對著門頂過去（模組要她停著朝門頂才會按面板）。門寬比面板的可用距離大，從門的另一邊頂按不到面板
    //
    [HideFromIl2Cpp]
    private bool DoorDetour(Vector2 start, Vector2[] path, out Vector2 detour)
    {
        detour = default;
        float nearest = float.PositiveInfinity; // 沿著路線最先碰到的那扇門才算（站在上面那扇門前，路線後面還會穿過下面那扇）
        foreach ((Collider2D door, DeconControl panel) in _decon)
        {
            if (!door || !panel || !door.enabled || door.isTrigger) continue; // 門開著
            // 消毒正在進行（進去的門剛關、在噴、出去的門等一下會自己開）就不繞：站在門前等，門一開馬上出去。
            // 這時跑去按裡面的面板，等門開了再走回來會趕不上、門又關上
            if (panel.System.CurState != DeconSystem.States.Idle) continue;
            Bounds b = door.bounds;
            Vector2 at = panel.transform.position;
            bool horizontal = b.size.x > b.size.y; // 橫的門：上下穿過去
            float mine = horizontal ? start.y : start.x, mid = horizontal ? b.center.y : b.center.x, pan = horizontal ? at.y : at.x;
            if (mine > mid != pan > mid) continue; // 這個面板在門的另一邊
            float hit = HitDistance(start, path, b);
            if (hit >= nearest) continue;
            nearest = hit;

            float side = mine > mid ? 1 : -1;
            if (horizontal)
            {
                float x = Mathf.Clamp(at.x, b.min.x + 0.35f, b.max.x - 0.35f);
                detour = Mathf.Abs(start.x - x) > 0.12f ? new Vector2(x, side > 0 ? b.max.y + 0.3f : b.min.y - 0.3f) : new Vector2(start.x, mid - side);
            }
            else
            {
                float y = Mathf.Clamp(at.y, b.min.y + 0.35f, b.max.y - 0.35f);
                detour = Mathf.Abs(start.y - y) > 0.12f ? new Vector2(side > 0 ? b.max.x + 0.3f : b.min.x - 0.3f, y) : new Vector2(mid - side, start.y);
            }
        }

        return !float.IsPositiveInfinity(nearest);
    }

    // 從 start 沿著路線往前走，走多遠會碰到這個範圍；2.5 以內碰不到回傳無限大
    [HideFromIl2Cpp]
    private static float HitDistance(Vector2 start, Vector2[] path, Bounds box)
    {
        Vector2 prev = start;
        float walked = 0;
        foreach (Vector2 next in path)
        {
            float length = Vector2.Distance(prev, next);
            if (SegmentHitsBox(prev, next, box, out float t)) return walked + t * length <= 2.5f ? walked + t * length : float.PositiveInfinity;
            walked += length;
            if (walked > 2.5f) break;
            prev = next;
        }

        return float.PositiveInfinity;
    }

    // 線段 a→b 有沒有碰到這個長方形；回傳布林，t0 是從 a 算起第一次碰到的位置（0～1）
    private static bool SegmentHitsBox(Vector2 a, Vector2 b, Bounds box, out float t0)
    {
        t0 = 0;
        float t1 = 1;
        for (int axis = 0; axis < 2; axis++)
        {
            float from = axis == 0 ? a.x : a.y, d = (axis == 0 ? b.x : b.y) - from;
            float lo = axis == 0 ? box.min.x : box.min.y, hi = axis == 0 ? box.max.x : box.max.y;
            if (Mathf.Abs(d) < 1e-6f)
            {
                if (from < lo || from > hi) return false;
                continue;
            }

            float ta = (lo - from) / d, tb = (hi - from) / d;
            if (ta > tb) (ta, tb) = (tb, ta);
            t0 = Mathf.Max(t0, ta);
            t1 = Mathf.Min(t1, tb);
            if (t0 > t1) return false;
        }

        return true;
    }

    // 挑到的點離控制台還超過可用距離的那些控制台（嵌在牆上，人要頂著牆才按得到）：走到那一點後要繼續朝控制台本身走
    private readonly HashSet<int> _press = new();

    [HideFromIl2Cpp]
    public Vector2 TargetPoint(Component target)
    {
        Vector2 pos = target.transform.position;
        Console console = target.TryCast<Console>();
        if (!console) return pos;
        int id = target.GetInstanceID();
        if (_approach.TryGetValue(id, out Vector2 cached)) return cached;

        // 只挑尋路格子上走得到的格子（位置跟格子對齊，不然尋路會把目的地改到
        //
        // 那種沒碰撞但進不去的格子
        // 合條件的格子裡挑周圍最空曠的（7×7 格裡可走的格子最多），一樣空曠挑離控制台近的：緊貼控制台的格子常是進不去的小縫
        //
        // 控制台設了
        //
        // 95% 以內都沒有（控制台嵌在牆上，尋路的格子離牆要留 0.23，人其實可以再貼近一點）就挑最近的一格，記進 _press：
        // 走到那一格後繼續朝控制台本身走、頂著牆靠過去。
        Collider2D area = null;
        if (console.onlySameRoom)
            foreach (PlainShipRoom room in ShipStatus.Instance.AllRooms)
                if (room && room.RoomId == console.Room) area = room.roomArea;
        float usable = console.UsableDistance;
        int cx = Mathf.RoundToInt(pos.x * GridDensity), cy = Mathf.RoundToInt(pos.y * GridDensity), span = Mathf.CeilToInt(usable * GridDensity) + 5, size = span * 2 + 1;
        bool[,] ok = new bool[size, size], free = new bool[size, size];
        Vector2[,] at = new Vector2[size, size];
        for (int dx = 0; dx < size; dx++)
        {
            for (int dy = 0; dy < size; dy++)
            {
                free[dx, dy] = TryGetAccessiblePoint(cx + dx - span, cy + dy - span, out at[dx, dy], out _);
                ok[dx, dy] = free[dx, dy] && _thread.IsReachable(at[dx, dy]);
            }
        }

        Vector2 best = pos;
        bool found = false;
        foreach (float reach in new[] { usable * 0.75f, usable * 0.95f, float.MaxValue })
        {
            int bestScore = -1;
            float bestDist = float.MaxValue;
            for (int dx = 3; dx < size - 3; dx++)
            {
                for (int dy = 3; dy < size - 3; dy++)
                {
                    if (!ok[dx, dy]) continue;
                    Vector2 p = at[dx, dy];
                    float d = Vector2.Distance(p, pos);
                    if (d > reach) continue;
                    if (console.onlyFromBelow && p.y >= pos.y) continue;
                    if (area && !area.OverlapPoint(p)) continue;
                    if (console.checkWalls && PhysicsHelpers.AnythingBetween(p, pos, Constants.ShadowMask, false)) continue;
                    int score = 0;
                    for (int ex = -3; ex <= 3; ex++)
                        for (int ey = -3; ey <= 3; ey++)
                            if (ok[dx + ex, dy + ey]) score++;
                    // 75% 以內的挑最空曠的；放寬到 95% 才有的那一層都在邊緣，挑離控制台最近的
                    //
                    if (reach < usable * 0.9f ? score < bestScore || (score == bestScore && d >= bestDist) : d >= bestDist) continue;
                    best = p;
                    bestScore = score;
                    bestDist = d;
                    found = true;
                }
            }

            if (found) break;
        }

        if (found && Vector2.Distance(best, pos) > 0.01f) Info($"[尋路] {target.name} 改走到 ({best.x:F1},{best.y:F1})（控制台在 ({pos.x:F1},{pos.y:F1}){(console.onlyFromBelow ? "，只能從下面按" : "")}{(console.checkWalls ? "，中間不能有牆" : "")}）");
        // 查問題用：環境變數 WANWAN_AU_APPROACH 給控制台名字的一部分，就把它周圍的格子印出來（. 走得到、~ 沒碰撞但走不到、# 有碰撞、C 控制台、T 挑到的點；上面是北）
        string debug = System.Environment.GetEnvironmentVariable("WANWAN_AU_APPROACH") ?? "";
        if (debug != "" && target.name.Contains(debug, System.StringComparison.OrdinalIgnoreCase))
        {
            for (int dy = size - 1; dy >= 0; dy--)
            {
                System.Text.StringBuilder row = new();
                for (int dx = 0; dx < size; dx++)
                    row.Append(dx == span && dy == span ? 'C' : Vector2.Distance(at[dx, dy], best) < 0.01f ? 'T' : ok[dx, dy] ? '.' : free[dx, dy] ? '~' : '#');
                Info($"[尋路] {target.name} y={at[0, dy].y:F1} {row}");
            }
            Info($"[尋路] {target.name} x 從 {at[0, 0].x:F1} 到 {at[size - 1, 0].x:F1}，一格 {1 / GridDensity:F2}，可用距離 {usable:F2}，只能從下面按={console.onlyFromBelow}，檢查牆={console.checkWalls}，只能在同一個房間按={console.onlySameRoom}（{console.Room}）");
            // 站在挑到的點上，附近還有哪些能按的東西、各離多遠（遊戲只讓人按最近的那個，別的東西比較近就按不到這個控制台）
            // 細格子（一格 0.06、照人的身體半徑 0.2 量）：尋路的格子比較粗，窄的開口它會當成牆；這張看人實際擠不擠得過去
            //（o 人站得下、# 站不下、C 控制台、T 挑到的點）
            for (float fy = Mathf.Max(best.y, pos.y) + 0.6f; fy >= Mathf.Min(best.y, pos.y) - 0.6f; fy -= 0.06f)
            {
                System.Text.StringBuilder row = new();
                for (float fx = Mathf.Min(best.x, pos.x) - 1.2f; fx <= Mathf.Max(best.x, pos.x) + 1.2f; fx += 0.06f)
                {
                    Vector2 f = new(fx, fy);
                    row.Append(Vector2.Distance(f, pos) < 0.04f ? 'C' : Vector2.Distance(f, best) < 0.04f ? 'T'
                        : Physics2D.OverlapCircleAll(f, 0.2f, Constants.ShipAndAllObjectsMask).All(c => c.isTrigger) ? 'o' : '#');
                }

                Info($"[尋路] {target.name} 細 y={fy:F2} {row}");
            }

            foreach (Collider2D near in Physics2D.OverlapCircleAll(best, 2f))
                if (near.GetComponent<Console>() || near.GetComponent<SystemConsole>() || near.GetComponent<MapConsole>() || near.GetComponent<Vent>())
                    Info($"[尋路] {target.name} 附近能按的：{near.name}（{near.transform.position.x:F1},{near.transform.position.y:F1}）離挑到的點 {Vector2.Distance(best, near.transform.position):F2}");
        }

        if (found && Vector2.Distance(best, pos) > usable * 0.95f)
        {
            _press.Add(id);
            Info($"[尋路] {target.name} 可用距離 {usable:F2} 內沒有走得到的格子，最近的離 {Vector2.Distance(best, pos):F2}：走到後繼續朝控制台頂過去");
        }

        _approach[id] = best;
        return best;
    }

    private Vector2 GetFirstNodeInPath(Vector2 start, Vector2 target, string identifier)
    {
        if (string.IsNullOrEmpty(identifier)) throw new ArgumentException("Identifier cannot be null or empty");

        _thread.RequestPath(start, target, identifier);
        if (!_thread.TryGetPath(identifier, out Vector2[] path, out _)) return Vector2.zero;

        // 路徑算出來是空的＝人已經站在離目標最近的那一格：最後一小段直接朝目標走。
        // 原本回 (0,0)，神經網路會把它當成座標往地圖原點走、走開又走回來，永遠碰不到目標
        //（Skeld 導航室的規劃航線就是這樣：最近的格子離任務點比能按的距離遠）。
        if (path.Length == 0) return target;

        if (DoorDetour(start, path, out Vector2 detour)) return detour;

        return path[0];
    }

    public Vector2 GetFirstNodeInPath(Vector2 target, string identifier) => GetFirstNodeInPath(_localPlayerPosition, target, identifier);

    public Vector2 GetFirstNodeInPath(Vector2 target, int identifier) => GetFirstNodeInPath(target, identifier.ToString());

    // 往這個東西走的下一個路點。控制台嵌在牆上的（_press）：走到挑的那一點附近後，改回傳控制台本身的位置，讓人頂著牆靠過去
    public Vector2 GetFirstNodeInPath(Component target)
    {
        Vector2 point = TargetPoint(target);
        if (_press.Contains(target.GetInstanceID()) && Vector2.Distance(_localPlayerPosition, point) < 0.4f) return target.transform.position;
        return GetFirstNodeInPath(point, target.GetInstanceID());
    }

    [HideFromIl2Cpp]
    private Vector2[] GetPath(Vector2 start, Vector2 target, string identifier, bool removeCloseNodes = true)
    {
        if (string.IsNullOrEmpty(identifier)) throw new ArgumentException("Identifier cannot be null or empty");

        _thread.RequestPath(start, target, identifier);
        if (!_thread.TryGetPath(identifier, out Vector2[] path, out _, removeCloseNodes)) return Array.Empty<Vector2>();

        if (path.Length == 0) return Array.Empty<Vector2>();

        return path;
    }

    [HideFromIl2Cpp]
    public Vector2[] GetPath(Vector2 target, string identifier, bool removeCloseNodes = true) => GetPath(_localPlayerPosition, target, identifier, removeCloseNodes);

    [HideFromIl2Cpp]
    public Vector2[] GetPath(Vector2 target, int identifier, bool removeCloseNodes = true) => GetPath(target, identifier.ToString(), removeCloseNodes);

    [HideFromIl2Cpp]
    public Vector2[] GetPath(Component target, bool removeCloseNodes = true) => GetPath(TargetPoint(target), target.GetInstanceID(), removeCloseNodes);
}