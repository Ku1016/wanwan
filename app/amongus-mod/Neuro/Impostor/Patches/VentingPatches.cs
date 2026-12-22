using HarmonyLib;
using System.Collections;
using BepInEx.Unity.IL2CPP.Utils.Collections;
using Neuro.Extensions.Harmony;

namespace Neuro.Impostor.Patches;

[FullHarmonyPatch]
public static class VentingPatches
{
    [HarmonyPatch(typeof(PlayerPhysics), nameof(PlayerPhysics.CoEnterVent))]
    [HarmonyPostfix]
    public static void Postfix(PlayerPhysics __instance, ref Il2CppSystem.Collections.IEnumerator __result)
    {
        if (!__instance.AmOwner) return;
        __result = PostfixedEnumerator(__result).WrapToIl2Cpp();
    }

    private static IEnumerator PostfixedEnumerator(Il2CppSystem.Collections.IEnumerator original)
    {
        yield return original;
        // 汀晚專案（FR-32）：她在下目標時，進了通風口之後去哪、什麼時候出來由她說，不自己找出口鑽出來
        if (Neuro.Goals.GoalServer.HasClient) yield break;
        yield return ImpostorHandler.Instance.CoStartVentOut();
    }
}
