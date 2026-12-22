package xiaxi.hud;

import net.minecraft.client.Minecraft;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Player;

/**
 * 汀晚視角視窗專用（設定檔 camera=true 才會動）：把畫面固定在汀晚的眼睛上。
 * 伺服器的 /spectate 只有在這個客戶端「已經載入汀晚」時才切得過去；剛 tp 過去還沒載入就會被忽略，
 * 結果伺服器以為已經附身、一直把這個帳號拉到她旁邊，畫面卻還是自己的視角。
 * 所以由客戶端自己切：每個 tick 檢查，看得到汀晚、畫面又不在她身上，就切過去（她死掉重生、換維度後也會自動切回來）。
 */
final class CameraFollow {
	/** 設定檔 camera=true：這個視窗是汀晚視角 */
	static boolean enabled = false;
	/** 要固定在誰身上（設定檔 follow=，預設 TingWan） */
	static String target = "TingWan";

	private CameraFollow() {}

	/** 每個 client tick 呼叫：只有旁觀模式才切（被切回生存模式時不要搶走玩家的畫面） */
	static void tick(Minecraft mc) {
		if (!enabled || mc.level == null || mc.player == null || !mc.player.isSpectator()) return;
		Entity cam = mc.getCameraEntity();
		if (cam != null && cam != mc.player && cam.isAlive() && isTarget(cam)) return; // 已經在她身上
		for (Player p : mc.level.players()) {
			if (isTarget(p) && p.isAlive()) {
				mc.setCameraEntity(p);
				return;
			}
		}
	}

	static boolean isTarget(Entity e) {
		return e instanceof Player p && p.getGameProfile().getName().equalsIgnoreCase(target);
	}
}
