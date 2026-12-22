package xiaxi.hud.mixin;

import net.minecraft.client.Minecraft;
import net.minecraft.client.MouseHandler;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import xiaxi.hud.MirrorView;

/** 鏡像模式：每一幀處理滑鼠時改成「視角跟著汀晚轉」（跟著螢幕更新率），滑鼠本身不轉視角（這個視窗只能看） */
@Mixin(MouseHandler.class)
public class MirrorInputMixin {
	@Inject(method = "handleAccumulatedMovement", at = @At("HEAD"))
	private void xiaxiHud$followView(CallbackInfo ci) { MirrorView.frame(Minecraft.getInstance()); }

	@Inject(method = "turnPlayer", at = @At("HEAD"), cancellable = true)
	private void xiaxiHud$noTurn(double movementTime, CallbackInfo ci) { if (MirrorView.enabled) ci.cancel(); }
}
