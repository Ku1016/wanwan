using System;
using System.Linq;
using Neuro.Pathfinding;
using Il2CppInterop.Runtime.Attributes;
using Neuro.Events;
using Neuro.Extensions;
using Reactor.Utilities.Attributes;
using UnityEngine;

namespace Neuro.Recording.Tasks;

[RegisterInIl2Cpp, ShipStatusComponent]
public sealed class TasksRecorder : MonoBehaviour
{
    public static TasksRecorder Instance { get; private set; }

    public TasksRecorder(IntPtr ptr) : base(ptr)
    {
    }

    [HideFromIl2Cpp] public TasksFrame Frame { get; } = new();

    private void Awake()
    {
        if (Instance)
        {
            Destroy(this);
            return;
        }

        Instance = this;
    }

    private void FixedUpdate()
    {
        if (MeetingHud.Instance || Minigame.Instance || PlayerControl.LocalPlayer.Data.IsDead) return;

        /*Console closestConsole = null;
        float closestDistance = 999f;*/

        Frame.Tasks.Clear();
        Frame.Sabotage = null;

        if (MovementSuggestion.Instance && MovementSuggestion.Instance.CurrentTarget)
        {
            Component target = MovementSuggestion.Instance.CurrentTarget;
            TaskData fakeData = TaskData.CreateFake(target);
            Frame.Tasks.AddRange(Enumerable.Repeat(fakeData, 10));
            // 汀晚：前方一段路線（走路的規則 walk_rules.py、用真人軌跡練的模型看）只放破壞欄這一份——放進 10 個任務欄每一幀會多 1 KB 多，
            // 可能超過 play_wanwan.py 一次收的 4096 bytes；舊的模型不看這一格。
            // 只在照路線正常走的時候給：下一個路點不是路線的第一點＝模組在繞（消毒室的門要先去按面板、嵌在牆裡的控制台要頂過去），
            // 這時不給，規則就完全照下一個路點走
            Frame.Sabotage = fakeData.Clone();
            Vector2[] path = PathfindingHandler.Instance.GetPath(target);
            if (path.Length > 0 && PathfindingHandler.Instance.GetFirstNodeInPath(target) == path[0])
                Frame.Sabotage.ConsolesOfInterest[0].AddAhead(path, PathfindingHandler.Instance.TargetPoint(target));

            return;
        }

        foreach (NormalPlayerTask task in PlayerControl.LocalPlayer.myTasks.ToArray().OfIl2CppType<NormalPlayerTask>().Where(t => !t.IsComplete))
        {
            TaskData data = TaskData.Create(task);
            Frame.Tasks.Add(data);

            /*foreach (Console console in task.FindConsoles())
            {
                if (!console) continue;
                var distance = PathfindingHandler.Instance.GetPathLength(PlayerControl.LocalPlayer, console, console);
                if (distance < closestDistance)
                {
                    closestDistance = distance;
                    closestConsole = console;
                }
            }*/
        }

        /*if(closestConsole != null)
        {
            var path = PathfindingHandler.Instance.GetPath(PlayerControl.LocalPlayer, closestConsole, closestConsole);

            TaskData.DrawPath(path, closestConsole);
        }*/

        PlayerTask sabotage = PlayerControl.LocalPlayer.myTasks._items.FirstOrDefault(s => PlayerTask.TaskIsEmergency(s) && !s.IsComplete);
        if (sabotage) Frame.Sabotage = TaskData.Create(sabotage);
    }
}
