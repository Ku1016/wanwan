package xiaxi.hud;

import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.util.Mth;
import net.minecraft.world.entity.PositionMoveRotation;
import net.minecraft.world.phys.Vec3;

/**
 * 汀晚的畫面（鏡像模式，設定檔 mirror=true 才會動）：這個視窗接的是汀晚自己的連線，汀晚程式每一刻（每秒 20 次）送一個「位置＋視角」過來。
 * - 位置：原版收到位置封包會直接瞬移，畫面每秒只動 20 次。這裡改成位置封包只記目標，每個 client tick 結束時把玩家放到目標、
 *   上一格放在前一個目標，原版畫面會在兩格之間平滑內插（跟著螢幕更新率，慢 0.05 秒）。
 * - 視角：原版「自己」的視角不會在兩格之間內插（平常是滑鼠每一幀直接轉的），所以視角改成每一幀算（frame()，跟著 120fps）。
 *   而且不照抄她的面向：她的身體（mineflayer）看向東西是瞬間轉過去的，真人是甩滑鼠——每一幀往她面向的方向轉一部分
 *   （越遠轉越快、快到時放慢），有轉速上限，180 度大約 0.3～0.4 秒。只改畫面，她實際面向哪裡（挖礦、打怪要用）不受影響。
 * - 剛進世界、重生、換維度、一下跳很遠（被傳送）時照原版直接瞬移。滑鼠和左右鍵鎖住（見 mixin/Mirror*Mixin），只能看。
 */
public final class MirrorView {
	/** 設定檔 mirror=true：這個視窗是鏡像汀晚的連線 */
	public static boolean enabled = false;
	private static volatile PositionMoveRotation target = null;
	private static volatile boolean snapView = true; // 下一幀視角直接對準（剛進世界、被傳送）
	private static Vec3 applied = null;
	private static float yaw, pitch;
	private static long lastFrame = 0;
	private static final float TAU = 0.105f; // 視角追上她的時間常數（秒）：越小越跟手
	private static final float MAX_YAW = 840f, MAX_PITCH = 600f; // 每秒最多轉幾度（真人甩滑鼠的速度）

	private MirrorView() {}

	/** 收到位置封包（網路執行緒）：回傳 true＝攔下來自己平滑處理；false＝交給原版瞬移（第一次、跳太遠） */
	public static boolean intercept(PositionMoveRotation change) {
		if (!enabled) return false;
		PositionMoveRotation last = target;
		target = change;
		boolean snap = last == null || applied == null || last.position().distanceToSqr(change.position()) > 64;
		if (snap) { applied = null; snapView = true; } // 下一刻從新位置重新開始
		return !snap;
	}

	/** 進新世界、重生：下一個位置封包照原版瞬移 */
	public static void reset() {
		target = null;
		applied = null;
		snapView = true;
	}

	/** 每個 client tick 結束時：把玩家放到目標，上一格放在前一個目標（原版畫面在兩格之間平滑內插）；身體朝向跟著視角 */
	public static void tick(Minecraft mc) {
		LocalPlayer p = mc.player;
		PositionMoveRotation t = target;
		if (!enabled || p == null || t == null) return;
		Vec3 to = t.position();
		if (applied == null) applied = to;
		p.setPos(to);
		p.xo = applied.x; p.yo = applied.y; p.zo = applied.z;
		p.xOld = applied.x; p.yOld = applied.y; p.zOld = applied.z;
		p.setDeltaMovement(t.deltaMovement());
		p.yBodyRotO = p.yBodyRot; p.yBodyRot = yaw;
		applied = to;
		// 每 30 秒在遊戲 log 記一次幀數（logs/latest.log，查
		if (++ticks % 600 == 0) System.out.println("汀晚的畫面 FPS " + mc.getFps());
	}
	private static long ticks = 0;

	/** 每一幀（畫面更新前，MouseHandler 處理滑鼠的時候）：視角往她的面向轉一部分，照這一幀經過的時間算，所以跟著螢幕更新率 */
	public static void frame(Minecraft mc) {
		LocalPlayer p = mc.player;
		PositionMoveRotation t = target;
		long now = System.nanoTime();
		float dt = lastFrame == 0 ? 0f : Math.min(0.1f, (now - lastFrame) / 1e9f);
		lastFrame = now;
		if (!enabled || p == null || t == null) return;
		if (snapView) { yaw = t.yRot(); pitch = t.xRot(); snapView = false; }
		float a = 1f - (float) Math.exp(-dt / TAU);
		yaw += Mth.clamp(Mth.wrapDegrees(t.yRot() - yaw) * a, -MAX_YAW * dt, MAX_YAW * dt); // 跨過 ±180 度時走近的那邊
		pitch += Mth.clamp((t.xRot() - pitch) * a, -MAX_PITCH * dt, MAX_PITCH * dt);
		p.setYRot(yaw); p.setXRot(pitch);
		p.yRotO = yaw; p.xRotO = pitch;
		p.yHeadRot = yaw; p.yHeadRotO = yaw;
	}
}
