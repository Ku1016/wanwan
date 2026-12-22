using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using Neuro.Caching;
using Neuro.Pathfinding.DataStructures;
using Neuro.Threading;
using UnityEngine;

namespace Neuro.Pathfinding;

public sealed class PathfindingThread : ParallelThreadWorker
{
    private readonly ConcurrentQueue<string> _queue = new();
    private readonly ConcurrentDictionary<string, (Vector2 start, Vector2 target)> _requests = new();
    private readonly ConcurrentDictionary<string, (Vector2 start, Vector2 target, Vector2[] path, float length)> _results = new();

    private readonly Node[,] _grid;
    private readonly Transform _visualPointParent;

    // 搭乘點（梯子、移動平台）所在的格子位置：路點落在這些格子上時，照舊
    private readonly HashSet<(float, float)> _transport = new();

    public PathfindingThread(Node[,] grid, IEnumerable<Vector2> accessiblePositions, Transform visualPointParent)
    {
        _grid = grid;
        _visualPointParent = visualPointParent;
        foreach (Node node in grid)
            if (node.transportSelfId != 0) _transport.Add((node.WorldPosition.x, node.WorldPosition.y));
        FloodFill(accessiblePositions);
    }

    // 這個位置所在的格子，從地圖上走不走得到（開圖時從出生點一路填過去填得到的才算；沒碰撞但被牆圍住的不算）；回傳布林
    public bool IsReachable(Vector2 position) => NodeFromWorldPoint(position).IsAccessible;

    // 汀晚：這個路點是不是搭乘點（梯子、移動平台）；回傳布林（PositionData.AddAhead 用：前方路線停在這裡，不穿過去）
    public bool IsTransport(Vector2 node) => _transport.Contains((node.x, node.y));

    // 汀晚：true 時要路線馬上在這裡算好、不排隊等背景執行緒（替 YouTube 真人軌跡算走路網路的輸入用，WalkInputs.cs）
    public bool Immediate { get; set; }

    // 背景執行緒和 Immediate 同時算路線時，格子上的暫存值（gCost、parent）會互相蓋掉，所以算的時候上鎖
    private readonly object _findLock = new();

    public void RequestPath(Vector2 start, Vector2 target, string identifier)
    {
        if (_results.TryGetValue(identifier, out (Vector2 start, Vector2 target, Vector2[], float) result) &&
            result.start == start && result.target == target)
            return;

        if (Immediate)
        {
            lock (_findLock)
            {
                Vector2[] now = FindPath(start, target);
                _results[identifier] = (start, target, now, CalculateLength(now));
            }

            return;
        }

        if (!_queue.Contains(identifier)) _queue.Enqueue(identifier);

        _requests[identifier] = (start, target);
    }

    public bool TryGetPath(string identifier, out Vector2[] path, out float length, bool removeCloseNodes = true)
    {
        bool tried = _results.TryGetValue(identifier, out (Vector2, Vector2, Vector2[] path, float length) result);
        path = result.path;
        length = result.length;
        if (removeCloseNodes && path != null)
        {
            // 離第一個路點不到 0.5 就改走下一個——但要從她現在站的地方直直走得到下一個才丟。原本只看距離，
            // 還沒過門口的轉角就把轉角那個點丟了、叫她斜著走向下一點，結果頂著牆角來回抖
            //
            // 已經踩在路點上（0.15 內）一律丟，免得停在點上不走。
            // 搭乘點（梯子、移動平台）不套這條、照舊離 0.5 內就丟：搭乘要她停在邊上、朝對面頂著才會觸發，
            // 留著那個點她會在邊上來回抖、永遠搭不上
            Vector2 me = PlayerControl.LocalPlayer.GetTruePosition();
            while (path.Length > 1)
            {
                float d = Vector2.Distance(me, path[0]);
                bool transport = _transport.Contains((path[0].x, path[0].y));
                if (d >= 0.5f || (!transport && d >= 0.15f && !CanWalkStraight(me, path[1]))) break;
                path = path[1..];
            }
            // _results[identifier] = result with { path = path };
        }

        return tried;
    }

    // 從 from 直直走到 to 會不會撞到牆：中間一條線、加上左右各偏身體半徑的兩條線，都沒有東西擋才算走得到；回傳布林
    private static bool CanWalkStraight(Vector2 from, Vector2 to)
    {
        Vector2 dir = to - from;
        if (dir.sqrMagnitude < 0.0001f) return true;
        Vector2 side = new Vector2(-dir.y, dir.x).normalized * BodyRadius;
        int mask = Constants.ShipAndAllObjectsMask;
        return !PhysicsHelpers.AnythingBetween(from, to, mask, false)
               && !PhysicsHelpers.AnythingBetween(from + side, to + side, mask, false)
               && !PhysicsHelpers.AnythingBetween(from - side, to - side, mask, false);
    }

    // 玩家身體碰撞圓的半徑約 0.22，取八成：貼著牆走時偏出去的那條線才不會一開始就在牆裡
    private const float BodyRadius = 0.18f;

    // TODO: Instead of pathing to the closest node to the destination, path to the closest node to the player that is close enough to the destination
    protected override void RunThread()
    {
        while (true)
        {
            try
            {
                Thread.Sleep(250);

                while (!_queue.IsEmpty)
                {
                    if (!_queue.TryDequeue(out string identifier)) continue;
                    if (!_requests.TryGetValue(identifier, out (Vector2 start, Vector2 target) vec)) continue;
                    _requests.TryRemove(identifier, out _);

                    Vector2[] path;
                    lock (_findLock) path = FindPath(vec.start, vec.target);
                    _results[identifier] = (vec.start, vec.target, path, CalculateLength(path));
                }
            }
            catch (ThreadInterruptedException)
            {
                System.Console.WriteLine("[PATHFINDING] Caught thread interrupted");
                return;
            }
            catch (Exception e)
            {
                System.Console.WriteLine("[PATHFINDING] Caught another exception: " + e);
                Error(e);
            }
        }
    }

    private void FloodFill(IEnumerable<Vector2> accessiblePositions)
    {
        List<Node> openSet = new();
        HashSet<Node> closedSet = new();

        foreach (Vector2 accessiblePosition in accessiblePositions)
        {
            Node startingNode = NodeFromWorldPoint(accessiblePosition);
            startingNode.color = Color.yellow;
            openSet.Add(startingNode);

            while (openSet.Count > 0)
            {
                Node node = openSet[0];
                openSet.Remove(node);
                closedSet.Add(node);

                foreach (Node neighbour in GetNeighbours(node, false))
                {
                    if (!neighbour.IsAccessible || closedSet.Contains(neighbour)) continue;
                    if (!openSet.Contains(neighbour)) openSet.Add(neighbour);
                }
            }
        }

        foreach (Node node in closedSet.ToList())
        {
            CreateNodeVisualPoint(node);
        }

        // Set all nodes not in closed set to inaccessible
        foreach (Node node in _grid)
        {
            if (!closedSet.Contains(node)) node.IsAccessible = false;
        }
    }

    private Vector2[] FindPath(Vector2 start, Vector2 target)
    {
        bool pathSuccess = false;

        Node startNode = FindClosestNode(start);
        Node targetNode = FindClosestNode(target);

        if (startNode is not {IsAccessible: true} ||
            targetNode is not {IsAccessible: true} ||
            startNode == targetNode)
        {
            return Array.Empty<Vector2>();
        }

        Heap<Node> openSet = new(PathfindingHandler.Instance.GridSize * PathfindingHandler.Instance.GridSize);
        HashSet<Node> closedSet = new();

        openSet.Add(startNode);

        while (openSet.Count > 0)
        {
            Node currentNode = openSet.RemoveFirst();

            closedSet.Add(currentNode);

            if (currentNode == targetNode)
            {
                pathSuccess = true;
                break;
            }

            foreach (Node neighbour in GetNeighbours(currentNode, true))
            {
                if (!neighbour.IsAccessible || closedSet.Contains(neighbour)) continue;

                int newMovementCostToNeighbour = currentNode.gCost + GetDistanceCost(currentNode, neighbour);

                if (newMovementCostToNeighbour >= neighbour.gCost && openSet.Contains(neighbour)) continue;

                neighbour.gCost = newMovementCostToNeighbour;
                neighbour.hCost = GetDistanceCost(neighbour, targetNode);
                neighbour.parent = currentNode;

                if (!openSet.Contains(neighbour))
                    openSet.Add(neighbour);
                else
                    openSet.UpdateItem(neighbour);
            }
        }

        if (pathSuccess)
        {
            return RetracePath(startNode, targetNode);
        }

        Warning("Failed to find path");
        return Array.Empty<Vector2>();
    }

    private float CalculateLength(Vector2[] path)
    {
        if (path.Length == 0) return -1;

        float length = 0f;
        for (int i = 0; i < path.Length - 1; i++)
        {
            length += Vector2.Distance(path[i], path[i + 1]);
        }

        return length;
    }

    private Node FindClosestNode(Vector2 position)
    {
        Node closestNode = NodeFromWorldPoint(position);

        Queue<Node> queue = new();
        List<Node> nodes = new();
        queue.Enqueue(closestNode);
        nodes.Add(closestNode);

        while (!closestNode.IsAccessible)
        {
            closestNode = queue.Dequeue();
            float closestDistance = float.PositiveInfinity;
            Node closestNeighbour = null;
            foreach (Node neighbour in GetNeighbours(closestNode, true))
            {
                if (neighbour.IsAccessible)
                {
                    float distance = Vector2.Distance(position, neighbour.WorldPosition);
                    if (distance < closestDistance)
                    {
                        closestNeighbour = neighbour;
                        closestDistance = distance;
                    }
                }
                else
                {
                    if (!nodes.Contains(neighbour))
                    {
                        queue.Enqueue(neighbour);
                        nodes.Add(neighbour);
                    }
                }
            }

            if (closestNeighbour != null) closestNode = closestNeighbour;
        }

        return closestNode;
    }

    private Node NodeFromWorldPoint(Vector2 position)
    {
        position *= PathfindingHandler.Instance.GridDensity;
        float clampedX = Math.Clamp(position.x, PathfindingHandler.Instance.GridLowerBounds, PathfindingHandler.Instance.GridUpperBounds);
        float clampedY = Math.Clamp(position.y, PathfindingHandler.Instance.GridLowerBounds, PathfindingHandler.Instance.GridUpperBounds);

        int xIndex = (int) Math.Round(clampedX + PathfindingHandler.Instance.GridUpperBounds);
        int yIndex = (int) Math.Round(clampedY + PathfindingHandler.Instance.GridUpperBounds);

        return _grid[xIndex, yIndex];
    }

    private List<Node> GetNeighbours(Node node, bool includeTransport)
    {
        List<Node> neighbours = new();

        for (int x = -1; x <= 1; x++)
        for (int y = -1; y <= 1; y++)
        {
            if (x == 0 && y == 0)
                continue;

            int checkX = node.GridPosition.x + x;
            int checkY = node.GridPosition.y + y;

            if (checkX >= 0 && checkX < PathfindingHandler.Instance.GridSize &&
                checkY >= 0 && checkY < PathfindingHandler.Instance.GridSize) neighbours.Add(_grid[checkX, checkY]);
        }

        if (!includeTransport || !node.IsTransportActive || node.transportSelfId == 0) return neighbours;

        if (node.transportNeighborsCache == null)
        {
            node.transportNeighborsCache = new List<Node>();
            foreach (Node otherNode in _grid)
            {
                if (otherNode.transportSelfId == node.transportTargetId) node.transportNeighborsCache.Add(otherNode);
            }
        }

        neighbours.AddRange(node.transportNeighborsCache);

        return neighbours;
    }

    private static Vector2[] RetracePath(Node startNode, Node endNode)
    {
        List<Node> path = new();
        Node currentNode = endNode;
        while (currentNode != startNode)
        {
            path.Add(currentNode);
            currentNode = currentNode.parent;
        }

        path.Reverse();
        return SimplifyPath(path);
    }

    private static Vector2[] SimplifyPath(List<Node> path)
    {
        List<Vector2> waypoints = new();
        Vector2 directionOld = Vector2.zero;
        for (int i = 0; i < path.Count - 1; i++)
        {
            Vector2 directionNew = new(path[i].WorldPosition.x - path[i + 1].WorldPosition.x, path[i].WorldPosition.y - path[i + 1].WorldPosition.y);
            if (directionNew != directionOld || path[i].transportSelfId != 0 || path[i + 1].transportSelfId != 0)
            {
                waypoints.Add(path[i].WorldPosition);
            }

            directionOld = directionNew;
        }

        // add last waypoint
        waypoints.Add(path[^1].WorldPosition);

        return waypoints.ToArray();
    }

    private static int GetDistanceCost(Node a, Node b)
    {
        int dstX = Math.Abs(a.GridPosition.x - b.GridPosition.x);
        int dstY = Math.Abs(a.GridPosition.y - b.GridPosition.y);

        return 14 * Math.Min(dstX, dstY) + 10 * Math.Abs(dstX - dstY);
    }

    [Conditional("FULL")]
    private void CreateNodeVisualPoint(Node node) => CreateVisualPoint(node.WorldPosition, node.color, 0.1f);

    private void CreateVisualPoint(Vector2 position, Color color, float widthMultiplier)
    {
        if (!_visualPointParent) return;

        Vector3 calculatedPosition = new(position.x, position.y, position.y / 1000f + 0.0005f);

        GameObject nodeVisualPoint = new("Gizmo (Visual Point)")
        {
            transform =
            {
                position = calculatedPosition,
                parent = _visualPointParent
            }
        };

        LineRenderer renderer = nodeVisualPoint.AddComponent<LineRenderer>();
        renderer.SetPosition(0, calculatedPosition);
        renderer.SetPosition(1, calculatedPosition + new Vector3(0, widthMultiplier));
        renderer.widthMultiplier = widthMultiplier;
        renderer.positionCount = 2;
        renderer.material = UnityCache.MaskShaderMat;
        renderer.startColor = color;
        renderer.endColor = color;
    }
}