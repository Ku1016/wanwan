package xiaxi.hud.mixin;

import net.minecraft.client.multiplayer.ClientPacketListener;
import net.minecraft.network.protocol.game.ClientboundLoginPacket;
import net.minecraft.network.protocol.game.ClientboundPlayerPositionPacket;
import net.minecraft.network.protocol.game.ClientboundRespawnPacket;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import xiaxi.hud.MirrorView;

/** 鏡像模式（mirror=true）：位置封包改成平滑跟隨（見 MirrorView）；進世界、重生時從頭來（下一個位置照原版瞬移） */
@Mixin(ClientPacketListener.class)
public class MirrorPacketsMixin {
	@Inject(method = "handleMovePlayer", at = @At("HEAD"), cancellable = true)
	private void xiaxiHud$smoothMove(ClientboundPlayerPositionPacket packet, CallbackInfo ci) {
		if (MirrorView.intercept(packet.change())) ci.cancel();
	}

	@Inject(method = "handleLogin", at = @At("HEAD"))
	private void xiaxiHud$login(ClientboundLoginPacket packet, CallbackInfo ci) { MirrorView.reset(); }

	@Inject(method = "handleRespawn", at = @At("HEAD"))
	private void xiaxiHud$respawn(ClientboundRespawnPacket packet, CallbackInfo ci) { MirrorView.reset(); }
}
