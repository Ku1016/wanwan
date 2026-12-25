global using static Reactor.Utilities.Logger<Neuro.NeuroPlugin>;
using System.Diagnostics;
using System.Reflection;
using BepInEx;
using BepInEx.Unity.IL2CPP;
using HarmonyLib;
using Neuro.Communication.AmongUsAI;
using Neuro.Debugging;
using Neuro.Minigames.Solvers;
using Neuro.Recording;
using Neuro.Resources;
using Reactor;

namespace Neuro;

[BepInAutoPlugin]
[BepInProcess("Among Us.exe")]
[BepInDependency(ReactorPlugin.Id)]
public partial class NeuroPlugin : BasePlugin
{
    static NeuroPlugin()
    {
        DependencyResolver.InjectResources();
    }

    public override void Load()
    {
        Harmony.CreateAndPatchAll(Assembly.GetExecutingAssembly(), Id);

        AddFullComponents();

        ResourceManager.CacheSprite("Cursor", 130);
    }

    [Conditional("FULL")]
    private void AddFullComponents()
    {
        AddComponent<CommunicationHandler>();
        AddComponent<DebugWindow>();
        AddComponent<something>();
        AddComponent<Neuro.Teacher.TeacherAutoStart>();
        AddComponent<Neuro.Goals.GoalServer>();
        try { AddComponent<Neuro.Goals.Vitals>(); Info("[面板] 遊戲面板掛上了"); } // 汀晚的遊戲面板（F2），只給主人看；工作台靠這一行認有沒有掛上
        catch (System.Exception e) { Error($"[面板] 遊戲面板沒掛上，其他功能照常：{e}"); } // 掛不上不能讓 Load 停在半路：v2.865 那次後面的游標圖因此沒載
    }
}