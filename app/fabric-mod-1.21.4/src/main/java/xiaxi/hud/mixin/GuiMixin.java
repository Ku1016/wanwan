package xiaxi.hud.mixin;

import net.minecraft.client.DeltaTracker;
import net.minecraft.client.gui.Gui;
import net.minecraft.client.gui.GuiGraphics;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import xiaxi.hud.XiaxiHud;

/** 1.21.4 的 Fabric API 沒有「換掉原版 HUD 元素」的功能：模組面板開著時，用 mixin 不畫伺服器那份汀晚計分板 */
@Mixin(Gui.class)
public class GuiMixin {
	@Inject(method = "renderScoreboardSidebar", at = @At("HEAD"), cancellable = true)
	private void xiaxiHud$hideSidebar(GuiGraphics graphics, DeltaTracker delta, CallbackInfo ci) {
		if (XiaxiHud.hideOurSidebar()) ci.cancel();
	}
}
