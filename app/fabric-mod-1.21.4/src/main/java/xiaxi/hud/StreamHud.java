package xiaxi.hud;

import static xiaxi.hud.XiaxiHud.arr;
import static xiaxi.hud.XiaxiHud.bool;
import static xiaxi.hud.XiaxiHud.ellipsize;
import static xiaxi.hud.XiaxiHud.num;
import static xiaxi.hud.XiaxiHud.obj;
import static xiaxi.hud.XiaxiHud.str;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.FormattedText;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.util.FormattedCharSequence;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.GameType;

/**
 * 直播版面（F8 的「直播」模式，「看她玩」的視窗預設就是這個）：像實況主的畫面，只放看得懂她在做什麼的東西。
 * 左上：名字、正在執行＋進度條、上一個動作的結果；右上：第幾天、死亡次數、所在；
 * 下方：她的快捷欄、盔甲值、愛心、飽食（只有旁觀者視窗才畫，鏡像模式是遊戲原生的）；字幕：她剛在遊戲裡說的話；
 * 中間：她打開的箱子／熔爐／工作台／背包（ScreenView），沒打開東西時畫準心；
 * 右下：小地圖、座標。
 */
final class StreamHud {
	static final int PANEL = 0xA0101828, ACCENT = 0xFF6FE3C1, BAR_BG = 0x40FFFFFF, BAR = 0xFF6FE3C1;
	static final int TEXT = 0xFFF2F4FF, MUTED = 0xFFB6BCD8, TITLE = 0xFFFFFFFF, GOLD = 0xFFFFD36B, PINK = 0xFFFF9CCF, BAD = 0xFFFF8A8A;
	static final int LEFT_W = 210, RIGHT_W = 170, ROW = 11;

	private StreamHud() {}

	/** 畫整個直播版面。gw、gh 是 GUI 座標的畫面大小；s 是面板的縮放（小視窗時縮小，快捷欄不縮） */
	static void render(GuiGraphics g, Minecraft mc, JsonObject st, long skew, float s) {
		Font f = mc.font;
		int gw = g.guiWidth(), gh = g.guiHeight();
		boolean spectating = mc.gameMode != null && mc.gameMode.getPlayerMode() == GameType.SPECTATOR;
		// 快捷欄、愛心、飽食、字幕用原本的大小（跟原版介面對齊）
		if (spectating) vitals(g, f, st, gw, gh);
		subtitle(g, f, st, skew, gw, gh - (spectating ? 64 : 76));
		// 她打開箱子、熔爐、工作台、背包時畫在中間；沒開東西時畫準心（原版旁觀模式不畫準心）
		boolean screen = !MirrorView.enabled && ScreenView.render(g, mc, st); // 鏡像模式看到的就是她真的打開的箱子，不用另外畫
		if (spectating && !screen) {
			g.blitSprite(RenderType::crosshair, ResourceLocation.withDefaultNamespace("hud/crosshair"), (gw - 15) / 2, (gh - 15) / 2, 15, 15);
		}

		int vw = Math.round(gw / s), vh = Math.round(gh / s);
		g.pose().pushPose();
		g.pose().scale(s, s, 1);
		try {
			statusBox(g, f, st, skew, 4, 4);
			planBox(g, f, st, vw - 4 - RIGHT_W, 4);
			corner(g, mc, f, st, vw, vh);
		} finally {
			g.pose().popPose();
		}
	}

	// ---------- 左上：名字、正在執行、上一個動作的結果 ----------
	static void statusBox(GuiGraphics g, Font f, JsonObject st, long skew, int x, int y) {
		JsonObject doing = obj(st, "doing");
		String label = str(doing, "label", "等她說要做什麼");
		boolean idle = XiaxiHud.idle(doing);
		String secs = "";
		if (doing != null && doing.has("since") && !doing.get("since").isJsonNull()) {
			secs = Math.max(0, (num(st, "now") - doing.get("since").getAsLong() + skew) / 1000) + "秒";
		}
		// 進度：這個動作做到幾成（汀晚程式即時算：挖了幾格＋正在挖的那格挖到哪、走了多遠、蓋好幾格…），
		// 每 0.25 秒更新一次，畫面上再平滑地滑過去，不會一下跳一大格
		Integer act = !idle && st.has("actionPct") && !st.get("actionPct").isJsonNull() ? st.get("actionPct").getAsInt() : null;
		double ratio = smooth(label, act == null ? 0 : act / 100.0);
		String right = (act != null ? Math.round(ratio * 100) + "%" : "") + (act != null && !secs.isEmpty() ? "・" : "") + secs;

		int h = 6 + ROW * 3 + 6 + 4;
		g.fill(x, y, x + LEFT_W, y + h, PANEL);
		g.fill(x, y, x + 2, y + h, ACCENT);
		int tx = x + 8, ty = y + 5;
		g.drawString(f, (MirrorView.enabled ? "" : "正在旁觀 ") + str(st, "name", "汀晚"), tx, ty, TITLE, true); // 鏡像模式就是她自己在玩，不是旁觀
		ty += ROW + 1;
		String doingLine = ellipsize(f, idle ? "待命・目前沒有動作" : "正在執行・" + label, LEFT_W - 18 - f.width(right));
		g.drawString(f, doingLine, tx, ty, ACCENT, true);
		g.drawString(f, right, x + LEFT_W - 6 - f.width(right), ty, TEXT, true);
		ty += ROW;
		if (act != null) bar(g, tx, ty - 1, LEFT_W - 14, 2, ratio);
		ty += 4;
		g.drawString(f, ellipsize(f, str(st, "stage", ""), LEFT_W - 14), tx, ty, TEXT, true);
	}

	// ---------- 右上：第幾天、死亡次數、所在 ----------
	static void planBox(GuiGraphics g, Font f, JsonObject st, int x, int y) {
		int h = 6 + ROW * 3 + 4;
		g.fill(x, y, x + RIGHT_W, y + h, PANEL);
		g.fill(x, y, x + 2, y + h, ACCENT);
		int tx = x + 8, ty = y + 5;
		g.drawString(f, "第 " + num(st, "day") + " 天" + (bool(st, "night") ? "（夜）" : ""), tx, ty, TITLE, true);
		ty += ROW + 1;
		g.drawString(f, "死亡次數：" + num(st, "deaths"), tx, ty, num(st, "deaths") > 0 ? BAD : TEXT, true);
		ty += ROW;
		String dim = switch (str(st, "dimension", "")) {
			case "overworld" -> "主世界";
			case "the_nether" -> "地獄";
			case "the_end" -> "終界";
			default -> str(st, "dimension", "?");
		};
		g.drawString(f, "所在：" + dim, tx, ty, TEXT, true);
	}

	/** 一列步驟：文字＋右邊百分比，下面一條進度條 */
	static void stepRow(GuiGraphics g, Font f, int x, int y, int w, String label, double ratio, String right) {
		g.drawString(f, ellipsize(f, label, w - f.width(right) - 6), x, y, ratio >= 1 ? MUTED : TEXT, true);
		g.drawString(f, right, x + w - f.width(right), y, ratio >= 1 ? ACCENT : TEXT, true);
		bar(g, x, y + ROW - 1, w, 2, ratio);
	}

	private static double shown = 0;
	private static long shownAt = 0;
	private static String shownLabel = "";

	/** 進度條顯示的值往實際的值滑過去（每秒追上約 8 成）；換了一個動作就從頭開始 */
	static double smooth(String label, double target) {
		long now = System.currentTimeMillis();
		if (!label.equals(shownLabel) || target < shown - 0.05) shown = target < shown ? 0 : shown; // 新的動作：從 0 開始長
		shownLabel = label;
		double dt = Math.min(0.2, (now - shownAt) / 1000.0);
		shownAt = now;
		shown += (target - shown) * Math.min(1, dt * 8);
		return Math.max(0, Math.min(1, shown));
	}

	static void bar(GuiGraphics g, int x, int y, int w, int h, double ratio) {
		g.fill(x, y, x + w, y + h, BAR_BG);
		g.fill(x, y, x + (int) (w * Math.max(0, Math.min(1, ratio))), y + h, BAR);
	}

	// ---------- 下方：她的快捷欄、愛心、飽食（原版圖示） ----------
	static void vitals(GuiGraphics g, Font f, JsonObject st, int gw, int gh) {
		int x = gw / 2 - 91, y = gh - 22;
		g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/hotbar"), x, y, 182, 22);
		int held = (int) num(st, "held");
		g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/hotbar_selection"), x - 1 + held * 20, y - 1, 24, 23);
		JsonArray hotbar = arr(st, "hotbar");
		for (int i = 0; i < 9 && hotbar != null && i < hotbar.size(); i++) item(g, f, hotbar.get(i), x + 3 + i * 20, y + 3);
		// 愛心（左邊往右排）、飽食（右邊往左排），每個圖示代表 2 點；有穿盔甲時愛心上面多一排盔甲值（跟原版一樣）
		int hy = gh - 39;
		long hp = num(st, "health"), food = num(st, "food"), armor = num(st, "armorPoints");
		for (int i = 0; armor > 0 && i < 10; i++) {
			String sprite = armor >= i * 2 + 2 ? "hud/armor_full" : armor == i * 2 + 1 ? "hud/armor_half" : "hud/armor_empty";
			g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace(sprite), x + i * 8, hy - 10, 9, 9);
		}
		for (int i = 0; i < 10; i++) {
			int hx = x + i * 8;
			g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/heart/container"), hx, hy, 9, 9);
			if (hp >= i * 2 + 2) g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/heart/full"), hx, hy, 9, 9);
			else if (hp == i * 2 + 1) g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/heart/half"), hx, hy, 9, 9);
			int fx = x + 182 - 9 - i * 8;
			g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/food_empty"), fx, hy, 9, 9);
			if (food >= i * 2 + 2) g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/food_full"), fx, hy, 9, 9);
			else if (food == i * 2 + 1) g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("hud/food_half"), fx, hy, 9, 9);
		}
	}

	/** 畫一格物品（JSON 的 { name, count }） */
	static void item(GuiGraphics g, Font f, JsonElement el, int x, int y) {
		if (el == null || el.isJsonNull()) return;
		JsonObject it = el.getAsJsonObject();
		ResourceLocation id = ResourceLocation.tryParse(str(it, "name", "air"));
		Item item = id == null ? Items.AIR : BuiltInRegistries.ITEM.getValue(id);
		if (item == Items.AIR) return;
		ItemStack stack = new ItemStack(item, (int) Math.max(1, num(it, "count")));
		g.renderFakeItem(stack, x, y);
		g.renderItemDecorations(f, stack, x, y);
	}

	// ---------- 字幕：她最近 8 秒內說的話（大字、置中） ----------
	static void subtitle(GuiGraphics g, Font f, JsonObject st, long skew, int gw, int y) {
		JsonArray chat = arr(st, "chat");
		if (chat == null || chat.isEmpty()) return;
		JsonObject last = null;
		String self = str(st, "self", "TingWan");
		for (JsonElement e : chat) if (str(e.getAsJsonObject(), "who", "").equals(self)) last = e.getAsJsonObject();
		if (last == null || !last.has("at")) return;
		long age = num(st, "now") - last.get("at").getAsLong() + skew;
		if (age > 8000) return;
		float scale = 1.5f;
		List<FormattedCharSequence> lines = f.split(FormattedText.of(str(last, "text", "")), (int) (gw * 0.7 / scale));
		g.pose().pushPose();
		g.pose().scale(scale, scale, 1);
		int n = Math.min(2, lines.size());
		for (int i = 0; i < n; i++) {
			FormattedCharSequence line = lines.get(i);
			int lx = (int) ((gw / scale - f.width(line)) / 2);
			int ly = (int) (y / scale) - (n - i) * 10;
			g.fill(lx - 3, ly - 2, lx + f.width(line) + 3, ly + 9, 0x60000000);
			g.drawString(f, line, lx, ly, 0xFFFFFFFF, true);
		}
		g.pose().popPose();
	}

	// ---------- 右下：小地圖、座標 ----------
	static void corner(GuiGraphics g, Minecraft mc, Font f, JsonObject st, int vw, int vh) {
		int size = 76;
		int mx = vw - 4 - size, my = vh - 4 - size;
		JsonObject pos = obj(st, "pos");
		String coords = pos == null ? "" : num(pos, "x") + ", " + num(pos, "y") + ", " + num(pos, "z");
		g.drawString(f, coords, mx + size - f.width(coords), my - ROW, TEXT, true);
		g.fill(mx - 2, my - 2, mx + size + 2, my + size + 2, PANEL);
		if (Minimap.ready) {
			g.blit(RenderType::guiTextured, Minimap.ID, mx, my, 0f, 0f, size, size, Minimap.SIZE, Minimap.SIZE, Minimap.SIZE, Minimap.SIZE);
			// 她的位置和面向：中間一個點，往面向的方向畫 4 格
			int cx = mx + size / 2, cy = my + size / 2;
			double rad = Math.toRadians(Minimap.yaw);
			for (int k = 1; k <= 4; k++) {
				int px = cx + (int) Math.round(-Math.sin(rad) * k), py = cy + (int) Math.round(Math.cos(rad) * k);
				g.fill(px, py, px + 1, py + 1, 0xFFFFFFFF);
			}
			g.fill(cx - 1, cy - 1, cx + 2, cy + 2, PINK);
		} else {
			String wait = "地圖載入中";
			g.drawString(f, wait, mx + (size - f.width(wait)) / 2, my + size / 2 - 4, MUTED, true);
		}
	}
}
