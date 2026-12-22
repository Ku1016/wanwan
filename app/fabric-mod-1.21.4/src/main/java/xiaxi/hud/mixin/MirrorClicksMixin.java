package xiaxi.hud.mixin;

import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;
import xiaxi.hud.MirrorView;

/** 鏡像模式：左右鍵不挖、不打、不放（不然視窗裡會出現假的破壞或放置，伺服器其實沒收到） */
@Mixin(Minecraft.class)
public class MirrorClicksMixin {
	@Inject(method = "startAttack", at = @At("HEAD"), cancellable = true)
	private void xiaxiHud$noAttack(CallbackInfoReturnable<Boolean> cir) { if (MirrorView.enabled) cir.setReturnValue(false); }

	@Inject(method = "continueAttack", at = @At("HEAD"), cancellable = true)
	private void xiaxiHud$noDig(boolean leftClick, CallbackInfo ci) { if (MirrorView.enabled) ci.cancel(); }

	@Inject(method = "startUseItem", at = @At("HEAD"), cancellable = true)
	private void xiaxiHud$noUse(CallbackInfo ci) { if (MirrorView.enabled) ci.cancel(); }
}
