using HarmonyLib;
using Neuro.Extensions.Harmony;
using UnityEngine;

namespace Neuro.Movement.Patches;

[FullHarmonyPatch]
public static class MovementPatches
{
    // 原本是補在 SetNormalizedVelocity 前面改方向；新版（v19）這個補丁不會被叫到（方向有給、人不動），
    // 改成在 PlayerPhysics.FixedUpdate 跑完之後，人沒在按方向鍵時自己叫一次 SetNormalizedVelocity。
    [HarmonyPatch(typeof(PlayerPhysics), nameof(PlayerPhysics.FixedUpdate))]
    [HarmonyPostfix]
    public static void OverrideVelocityPatch(PlayerPhysics __instance)
    {
        if (!MovementHandler.Instance || !__instance.myPlayer.AmOwner || !__instance.myPlayer.CanMove) return;
        if (__instance.body.velocity.sqrMagnitude > 0.0001f) return; // 人在按方向鍵，不搶

        Vector2 direction = Vector2.zero;
        MovementHandler.Instance.GetForcedMoveDirection(ref direction);
        if (direction != Vector2.zero) __instance.SetNormalizedVelocity(direction);
    }
}
