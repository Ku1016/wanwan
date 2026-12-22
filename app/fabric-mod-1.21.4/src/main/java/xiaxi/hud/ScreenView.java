package xiaxi.hud;

import static xiaxi.hud.XiaxiHud.arr;
import static xiaxi.hud.XiaxiHud.num;
import static xiaxi.hud.XiaxiHud.str;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.screens.inventory.InventoryScreen;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;

/**
 * 汀晚打開的畫面（箱子、熔爐、工作台、背包）：用原版的介面圖和格子位置畫在畫面中間，物品每 0.25 秒跟著她的操作更新。
 * 旁觀者看不到別人開的箱子，所以資料來自汀晚程式的 /state（screen 欄位）。
 */
final class ScreenView {
	static final int W = 176;
	static final int LABEL = 0xFF404040;

	private ScreenView() {}

	/** 有畫面就畫，回傳有沒有畫（有畫的話準心就不用畫） */
	static boolean render(GuiGraphics g, Minecraft mc, JsonObject st) {
		JsonObject sc = st.has("screen") && st.get("screen").isJsonObject() ? st.getAsJsonObject("screen") : null;
		if (sc == null) return false;
		JsonArray slots = arr(sc, "slots");
		if (slots == null) return false;
		Font f = mc.font;
		int gw = g.guiWidth(), gh = g.guiHeight();
		String kind = str(sc, "kind", "");
		String title = str(sc, "title", "");
		g.fill(0, 0, gw, gh, 0x50000000); // 畫面變暗一點，像原版打開介面那樣
		switch (kind) {
			case "chest" -> chest(g, f, slots, title, (int) Math.max(1, num(sc, "rows")), gw, gh);
			case "furnace" -> furnace(g, f, slots, title, gw, gh);
			case "crafting" -> crafting(g, f, slots, title, gw, gh);
			case "inventory" -> inventory(g, mc, f, slots, str(st, "self", "TingWan"), gw, gh);
			default -> { return false; }
		}
		return true;
	}

	/** 箱子（1～6 排）：上面是箱子的格子，下面是她的背包 */
	static void chest(GuiGraphics g, Font f, JsonArray slots, String title, int rows, int gw, int gh) {
		ResourceLocation tex = ResourceLocation.withDefaultNamespace("textures/gui/container/generic_54.png");
		int h = 114 + rows * 18, x = (gw - W) / 2, y = (gh - h) / 2;
		g.blit(RenderType::guiTextured, tex, x, y, 0f, 0f, W, rows * 18 + 17, 256, 256);
		g.blit(RenderType::guiTextured, tex, x, y + rows * 18 + 17, 0f, 126f, W, 96, 256, 256);
		g.drawString(f, title, x + 8, y + 6, LABEL, false);
		g.drawString(f, "物品欄", x + 8, y + rows * 18 + 20, LABEL, false);
		int box = rows * 9;
		for (int i = 0; i < slots.size(); i++) {
			int sx, sy;
			if (i < box) { sx = 8 + (i % 9) * 18; sy = 18 + (i / 9) * 18; }
			else if (i < box + 27) { int j = i - box; sx = 8 + (j % 9) * 18; sy = rows * 18 + 31 + (j / 9) * 18; }
			else if (i < box + 36) { sx = 8 + (i - box - 27) * 18; sy = rows * 18 + 89; }
			else continue;
			StreamHud.item(g, f, slots.get(i), x + sx, y + sy);
		}
	}

	/** 熔爐：上面原料、下面燃料、右邊成品；有原料又有燃料就畫火焰和會動的箭頭（一個約 10 秒燒好） */
	static void furnace(GuiGraphics g, Font f, JsonArray slots, String title, int gw, int gh) {
		int x = (gw - W) / 2, y = (gh - 166) / 2;
		g.blit(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("textures/gui/container/furnace.png"), x, y, 0f, 0f, W, 166, 256, 256);
		g.drawString(f, title, x + (W - f.width(title)) / 2, y + 6, LABEL, false);
		g.drawString(f, "物品欄", x + 8, y + 72, LABEL, false);
		if (has(slots, 0) && has(slots, 1)) {
			g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("container/furnace/lit_progress"), x + 56, y + 36, 14, 14);
			int w = (int) (24 * ((System.currentTimeMillis() % 10_000) / 10_000.0));
			g.blitSprite(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("container/furnace/burn_progress"), 24, 16, 0, 0, x + 79, y + 34, w, 16);
		}
		int[][] pos = { { 56, 17 }, { 56, 53 }, { 116, 35 } };
		for (int i = 0; i < slots.size(); i++) {
			int[] p = i < 3 ? pos[i] : invPos(i - 3);
			if (p != null) StreamHud.item(g, f, slots.get(i), x + p[0], y + p[1]);
		}
	}

	/** 工作台：左邊 3×3 合成格、右邊成品、下面背包 */
	static void crafting(GuiGraphics g, Font f, JsonArray slots, String title, int gw, int gh) {
		int x = (gw - W) / 2, y = (gh - 166) / 2;
		g.blit(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("textures/gui/container/crafting_table.png"), x, y, 0f, 0f, W, 166, 256, 256);
		g.drawString(f, title, x + 29, y + 6, LABEL, false);
		g.drawString(f, "物品欄", x + 8, y + 72, LABEL, false);
		for (int i = 0; i < slots.size(); i++) {
			int[] p = i == 0 ? new int[] { 124, 35 } : i <= 9 ? new int[] { 30 + (i - 1) % 3 * 18, 17 + (i - 1) / 3 * 18 } : invPos(i - 10);
			if (p != null) StreamHud.item(g, f, slots.get(i), x + p[0], y + p[1]);
		}
	}

	/** 背包：左上是她本人（穿著的盔甲看得到）、盔甲格、2×2 合成格、背包、快捷欄、副手 */
	static void inventory(GuiGraphics g, Minecraft mc, Font f, JsonArray slots, String self, int gw, int gh) {
		int x = (gw - W) / 2, y = (gh - 166) / 2;
		g.blit(RenderType::guiTextured, ResourceLocation.withDefaultNamespace("textures/gui/container/inventory.png"), x, y, 0f, 0f, W, 166, 256, 256);
		g.drawString(f, "合成", x + 97, y + 6, LABEL, false);
		Entity e = Minimap.focus(mc, self);
		if (e instanceof LivingEntity le) {
			InventoryScreen.renderEntityInInventoryFollowsMouse(g, x + 26, y + 8, x + 75, y + 78, 30, 0.0625f, x + 51, y + 30, le);
		}
		for (int i = 0; i < slots.size(); i++) {
			int[] p;
			if (i == 0) p = new int[] { 154, 28 };
			else if (i <= 4) p = new int[] { 98 + (i - 1) % 2 * 18, 18 + (i - 1) / 2 * 18 };
			else if (i <= 8) p = new int[] { 8, 8 + (i - 5) * 18 };
			else if (i <= 44) p = invPos(i - 9);
			else if (i == 45) p = new int[] { 77, 62 };
			else continue;
			if (p != null) StreamHud.item(g, f, slots.get(i), x + p[0], y + p[1]);
		}
	}

	/** 背包區的第 j 格（0～26 是三排背包、27～35 是快捷欄）在 176×166 介面裡的位置 */
	static int[] invPos(int j) {
		if (j < 0) return null;
		if (j < 27) return new int[] { 8 + (j % 9) * 18, 84 + (j / 9) * 18 };
		if (j < 36) return new int[] { 8 + (j - 27) * 18, 142 };
		return null;
	}

	static boolean has(JsonArray slots, int i) {
		JsonElement e = i < slots.size() ? slots.get(i) : null;
		return e != null && !e.isJsonNull();
	}
}
