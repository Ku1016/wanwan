package xiaxi.hud;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.mojang.blaze3d.platform.InputConstants;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.fabricmc.fabric.api.client.rendering.v1.HudRenderCallback;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.FormattedText;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.util.FormattedCharSequence;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.scores.DisplaySlot;
import net.minecraft.world.scores.Objective;
import org.lwjgl.glfw.GLFW;

/**
 * 汀晚 HUD：把她在遊戲裡的狀態直接畫在遊戲畫面上（正在做什麼、上一個動作的結果、背包、記得的地點、聊天）。
 * 資料來源是她身體的程式（src/mc.js）的 http://127.0.0.1:3010/state（每 0.25 秒讀一次），所以要跑在同一台電腦（或在設定檔改網址）。
 * F8 切換：完整 → 精簡（只有狀態和上一個動作）→ 關閉 → 直播（像實況畫面，見 StreamHud；「看她玩」的視窗預設是這個）。
 * （Minecraft 1.21.4 版，配合 server/ 的 Paper 1.21.4 測試伺服器）
 */
public class XiaxiHud implements ClientModInitializer {
	// 顏色（ARGB；新版的文字沒有 alpha 會看不到，所以一律寫滿 8 位）
	static final int BG = 0xC0101430, EDGE = 0x509696FF, TITLE = 0xFF9FB4FF, TEXT = 0xFFEEF0FF, MUTED = 0xFFA9B0D6;
	static final int OK = 0xFF7FE0A8, BAD = 0xFFFF8A8A, GOLD = 0xFFFFD36B, PINK = 0xFFFF9CCF, HELD = 0xFFFFD36B;
	static final int COL = 160; // 左右兩欄的寬度（縮放前）
	static final int ROW = 10;

	static volatile JsonObject state = null;
	static volatile long fetchedAt = 0; // 本機收到資料的時間
	static volatile long lastOk = 0;
	static final int FULL = 0, COMPACT = 1, OFF = 2, STREAM = 3;
	static int mode = FULL; // F8 依 FULL → COMPACT → OFF → STREAM 的順序切換
	static String url = "http://127.0.0.1:3010/state";
	static double scaleSetting = 0; // 0＝自動
	static KeyMapping toggleKey;

	@Override
	public void onInitializeClient() {
		loadConfig();
		toggleKey = KeyBindingHelper.registerKeyBinding(new KeyMapping("key.xiaxi_hud.toggle", InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_F8, "key.categories.misc"));
		ClientTickEvents.END_CLIENT_TICK.register(mc -> {
			while (toggleKey.consumeClick()) mode = (mode + 1) % 4;
			CameraFollow.tick(mc);
			MirrorView.tick(mc);
			if (mode == STREAM && state != null) Minimap.tick(mc, str(state, "self", "TingWan"));
		});
		startPolling();
		HudRenderCallback.EVENT.register(XiaxiHud::render);
		// 模組在畫的時候，伺服器那份
	}

	// ---------- 設定檔：config/xiaxi_hud.properties ----------
	static void loadConfig() {
		Path file = FabricLoader.getInstance().getConfigDir().resolve("xiaxi_hud.properties");
		Properties p = new Properties();
		try {
			if (Files.exists(file)) {
				try (InputStream in = Files.newInputStream(file)) { p.load(in); }
			} else {
				p.setProperty("url", url);
				p.setProperty("scale", "auto");
				p.setProperty("layout", "full");
				try (OutputStream out = Files.newOutputStream(file)) {
					p.store(out, "TingWan HUD: url = where her body program serves /state, scale = auto or a number like 0.75, layout = full | compact | off | stream");
				}
			}
		} catch (Exception ignored) {}
		url = p.getProperty("url", url).trim();
		// 汀晚視角視窗（scripts/camera-client.js 會寫 camera=true）：畫面自己固定在 follow 指定的人身上
		CameraFollow.enabled = Boolean.parseBoolean(p.getProperty("camera", "false").trim());
		CameraFollow.target = p.getProperty("follow", "TingWan").trim();
		// 鏡像汀晚連線的視窗（camera-client.js 預設模式會寫 mirror=true）：視角平滑跟著她、輸入鎖住
		MirrorView.enabled = Boolean.parseBoolean(p.getProperty("mirror", "false").trim());
		String s = p.getProperty("scale", "auto").trim();
		try { scaleSetting = s.equals("auto") ? 0 : Double.parseDouble(s); } catch (NumberFormatException e) { scaleSetting = 0; }
		// 一開始的版面（汀晚鏡頭視窗的設定檔寫 layout=stream）
		mode = switch (p.getProperty("layout", "full").trim()) {
			case "compact" -> COMPACT;
			case "off" -> OFF;
			case "stream" -> STREAM;
			default -> FULL;
		};
	}

	// ---------- 背景讀取 /state ----------
	static void startPolling() {
		HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build();
		ScheduledExecutorService ex = Executors.newSingleThreadScheduledExecutor(r -> {
			Thread t = new Thread(r, "xiaxi-hud-poll");
			t.setDaemon(true);
			return t;
		});
		ex.scheduleWithFixedDelay(() -> {
			if (mode == OFF) return;
			try {
				HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(2)).GET().build();
				HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
				if (res.statusCode() == 200) {
					state = JsonParser.parseString(res.body()).getAsJsonObject();
					fetchedAt = System.currentTimeMillis();
					lastOk = fetchedAt;
				}
			} catch (Exception ignored) {
				// 汀晚沒開：畫面會顯示
			}
		}, 0, 250, TimeUnit.MILLISECONDS); // 0.25 秒一次：進度條、箱子畫面才跟得上她的動作
	}

	static boolean online() {
		JsonObject s = state;
		return s != null && System.currentTimeMillis() - lastOk < 5000 && bool(s, "online");
	}

	/** 給 GuiMixin 用：模組面板開著、汀晚在線上、伺服器顯示的是汀晚的計分板時，不畫那份計分板 */
	public static boolean hideOurSidebar() {
		return mode != OFF && online() && sidebarIsOurs();
	}

	static boolean sidebarIsOurs() {
		Minecraft mc = Minecraft.getInstance();
		if (mc.level == null) return false;
		Objective o = mc.level.getScoreboard().getDisplayObjective(DisplaySlot.SIDEBAR);
		return o != null && o.getName().equals("xiaxi_hud");
	}

	// ---------- 畫面 ----------
	static void render(GuiGraphics g, DeltaTracker dt) {
		if (mode == OFF) return;
		Minecraft mc = Minecraft.getInstance();
		if (mc.getDebugOverlay().showDebugScreen()) return;
		Font font = mc.font;
		int gw = g.guiWidth(), gh = g.guiHeight();
		float s = (float) (scaleSetting > 0 ? scaleSetting : Math.max(0.5, Math.min(1.0, gw / 700.0)));
		int vw = Math.round(gw / s), vh = Math.round(gh / s);

		// 直播版面自己處理縮放（快捷欄要跟原版一樣大）
		if (mode == STREAM && online()) {
			try { StreamHud.render(g, mc, state, System.currentTimeMillis() - fetchedAt, s); } catch (Exception ignored) {}
			return;
		}

		g.pose().pushPose();
		g.pose().scale(s, s, 1);
		try {
			JsonObject st = state;
			if (!online()) {
				String msg = lastOk > 0 ? "汀晚不在遊戲裡" : "等汀晚進遊戲";
				panel(g, 4, 4, font.width(msg) + 12, 16);
				g.drawString(font, msg, 10, 8, MUTED, false);
				return;
			}
			long skew = System.currentTimeMillis() - fetchedAt; // 資料拿到後又過了多久
			String name = str(st, "name", "汀晚");

			// 左欄
			int y = 4;
			y = statusPanel(g, font, st, name, 4, y, skew) + 4;
			y = thoughtPanel(g, font, st, name, 4, y, skew) + 4;
			if (mode == FULL) {
				y = placesPanel(g, font, st, name, 4, y) + 4;
				feedPanel(g, font, st, 4, y, vh - 4);
				// 中間上面：背包（留空間給頭頂的 Boss 條）
				inventoryPanel(g, font, st, (vw - (9 * 18 + 10)) / 2, 26);
				// 右欄（下面留空間給聊天框以外的東西）
				int rx = vw - 4 - COL;
				int ry = 4;
				ry = statsPanel(g, font, st, rx, ry) + 4;
				chatPanel(g, font, st, name, rx, ry, vh - 70);
			}
		} catch (Exception ignored) {
			// 資料格式不對時不要讓遊戲當掉
		} finally {
			g.pose().popPose();
		}
	}

	/** 回傳身體是否在待命，也支援只傳文字的舊版面板。 */
	static boolean idle(JsonObject doing) {
		return doing == null || bool(doing, "idle") || "等她說要做什麼".equals(str(doing, "label", ""));
	}

	static int statusPanel(GuiGraphics g, Font f, JsonObject st, String name, int x, int y, long skew) {
		JsonObject doing = obj(st, "doing");
		boolean waiting = idle(doing) || bool(st, "paused");
		String label = bool(st, "paused") ? "暫停中" : waiting ? "待命" : str(doing, "label", "—");
		String since = "—";
		if (doing != null && doing.has("since") && !doing.get("since").isJsonNull()) {
			since = ago(num(st, "now") - doing.get("since").getAsLong() + skew);
		}
		JsonObject pos = obj(st, "pos");
		int h = 6 + ROW + 4 * ROW + 4;
		panel(g, x, y, COL, h);
		g.fill(x + 6, y + 6, x + 10, y + 10, OK);
		g.drawString(f, "正在觀看 " + name, x + 14, y + 4, TITLE, false);
		int ry = y + 6 + ROW;
		row(g, f, x, ry, waiting ? "目前狀態" : "正在執行", label, TEXT); ry += ROW;
		row(g, f, x, ry, "已持續", since, TEXT); ry += ROW;
		row(g, f, x, ry, "座標", pos == null ? "—" : num(pos, "x") + ", " + num(pos, "y") + ", " + num(pos, "z"), TEXT); ry += ROW;
		row(g, f, x, ry, "生命 / 飽食", num(st, "health") + " / " + num(st, "food"), TEXT);
		return y + h;
	}

	/** 上一個動作的結果（她說要做的那個動作做成了沒、身體回了什麼） */
	static int thoughtPanel(GuiGraphics g, Font f, JsonObject st, String name, int x, int y, long skew) {
		JsonObject res = obj(st, "lastResult");
		List<FormattedCharSequence> lines = f.split(FormattedText.of(res == null ? "—" : str(res, "text", "—")), COL - 12);
		int n = Math.min(lines.size(), 4);
		String sub = res == null ? "" : (bool(res, "ok") ? "做成了" : "沒做成") + (res.has("at") ? "・" + ago(num(st, "now") - res.get("at").getAsLong() + skew) + "前" : "");
		int h = 6 + ROW + n * ROW + ROW + 2;
		panel(g, x, y, COL, h);
		g.drawString(f, "上一個動作", x + 6, y + 4, TITLE, false);
		for (int i = 0; i < n; i++) g.drawString(f, lines.get(i), x + 6, y + 6 + ROW + i * ROW, TEXT, false);
		g.drawString(f, ellipsize(f, sub, COL - 12), x + 6, y + 6 + ROW + n * ROW, res != null && !bool(res, "ok") ? BAD : MUTED, false);
		return y + h;
	}

	static int placesPanel(GuiGraphics g, Font f, JsonObject st, String name, int x, int y) {
		JsonArray places = arr(st, "places");
		int n = places == null ? 0 : Math.min(places.size(), 5);
		int h = 6 + ROW + Math.max(n, 1) * ROW + 2;
		panel(g, x, y, COL, h);
		g.drawString(f, name + " 記得的地點", x + 6, y + 4, TITLE, false);
		if (n == 0) g.drawString(f, "還沒有記下的地點", x + 6, y + 6 + ROW, MUTED, false);
		for (int i = 0; i < n; i++) {
			JsonObject p = places.get(i).getAsJsonObject();
			row(g, f, x, y + 6 + ROW + i * ROW, str(p, "name", "?"), num(p, "dist") + " 格", TEXT);
		}
		return y + h;
	}

	static void feedPanel(GuiGraphics g, Font f, JsonObject st, int x, int y, int bottom) {
		int max = (bottom - y - 6 - ROW - 2) / ROW;
		if (max <= 0) return;
		JsonArray feed = arr(st, "feed");
		int n = feed == null ? 0 : Math.min(feed.size(), Math.min(max, 8));
		int h = 6 + ROW + Math.max(n, 1) * ROW + 2;
		panel(g, x, y, COL, h);
		g.drawString(f, "最近發生的事", x + 6, y + 4, TITLE, false);
		for (int i = 0; i < n; i++) {
			JsonObject e = feed.get(i).getAsJsonObject();
			g.drawString(f, ellipsize(f, str(e, "text", ""), COL - 12), x + 6, y + 6 + ROW + i * ROW, kindColor(str(e, "kind", "")), false);
		}
	}

	static void inventoryPanel(GuiGraphics g, Font f, JsonObject st, int x, int y) {
		JsonArray main = arr(st, "main"), hotbar = arr(st, "hotbar"), armor = arr(st, "armor");
		int used = count(main) + count(hotbar);
		int w = 9 * 18 + 10, h = 6 + ROW + 22 + 3 * 18 + 4 + 18 + 4;
		panel(g, x, y, w, h);
		g.drawString(f, str(st, "self", "TingWan") + " 的背包", x + 6, y + 4, TITLE, false);
		String c = used + "/36";
		g.drawString(f, c, x + w - 6 - f.width(c), y + 4, MUTED, false);
		int iy = y + 6 + ROW;
		// 盔甲（頭、身、腿、腳）＋副手
		for (int i = 0; i < 4; i++) slot(g, f, armor == null ? null : armor.get(i), x + 5 + (i + 2) * 18, iy, false);
		slot(g, f, st.get("offhand"), x + 5 + 7 * 18, iy, false);
		iy += 22;
		for (int r = 0; r < 3; r++)
			for (int col = 0; col < 9; col++) slot(g, f, main == null ? null : main.get(r * 9 + col), x + 5 + col * 18, iy + r * 18, false);
		iy += 3 * 18 + 4;
		int held = (int) num(st, "held");
		for (int col = 0; col < 9; col++) slot(g, f, hotbar == null ? null : hotbar.get(col), x + 5 + col * 18, iy, col == held);
	}

	static int statsPanel(GuiGraphics g, Font f, JsonObject st, int x, int y) {
		int h = 6 + ROW + 5 * ROW + 2;
		panel(g, x, y, COL, h);
		g.drawString(f, "遊戲裡", x + 6, y + 4, TITLE, false);
		int ry = y + 6 + ROW;
		row(g, f, x, ry, "死亡次數", String.valueOf(num(st, "deaths")), BAD); ry += ROW;
		row(g, f, x, ry, "遊戲天數", "第 " + num(st, "day") + " 天" + (bool(st, "night") ? "（夜）" : ""), TEXT); ry += ROW;
		row(g, f, x, ry, "生命 / 飽食", num(st, "health") + " / " + num(st, "food"), TEXT); ry += ROW;
		String dim = switch (str(st, "dimension", "")) {
			case "overworld" -> "主世界";
			case "the_nether" -> "地獄";
			case "the_end" -> "終界";
			default -> str(st, "dimension", "?");
		};
		row(g, f, x, ry, "所在", dim, OK); ry += ROW;
		row(g, f, x, ry, "身體這次上線", num(st, "uptimeMin") + " 分鐘", TEXT);
		return y + h;
	}

	static void chatPanel(GuiGraphics g, Font f, JsonObject st, String name, int x, int y, int bottom) {
		int max = (bottom - y - 6 - ROW - 2) / ROW;
		if (max <= 0) return;
		JsonArray chat = arr(st, "chat");
		String self = str(st, "self", "TingWan");
		List<FormattedCharSequence> lines = new ArrayList<>();
		List<Integer> colors = new ArrayList<>();
		if (chat != null) {
			for (JsonElement e : chat) {
				JsonObject c = e.getAsJsonObject();
				boolean me = str(c, "who", "?").equals(self);
				String line = (me ? name : str(c, "who", "?")) + "：" + str(c, "text", "");
				for (FormattedCharSequence seq : f.split(FormattedText.of(line), COL - 12)) {
					lines.add(seq);
					colors.add(me ? PINK : TEXT);
				}
			}
		}
		int n = Math.min(lines.size(), max);
		int h = 6 + ROW + Math.max(n, 1) * ROW + 2;
		panel(g, x, y, COL, h);
		g.drawString(f, "聊天室", x + 6, y + 4, TITLE, false);
		if (n == 0) g.drawString(f, "還沒有人說話", x + 6, y + 6 + ROW, MUTED, false);
		int from = lines.size() - n; // 只顯示最新的幾行
		for (int i = 0; i < n; i++) g.drawString(f, lines.get(from + i), x + 6, y + 6 + ROW + i * ROW, colors.get(from + i), false);
	}

	// ---------- 小工具 ----------
	static void panel(GuiGraphics g, int x, int y, int w, int h) {
		g.fill(x, y, x + w, y + h, BG);
		g.renderOutline(x, y, w, h, EDGE);
	}

	static void row(GuiGraphics g, Font f, int x, int y, String k, String v, int color) {
		g.drawString(f, k, x + 6, y, MUTED, false);
		String vv = ellipsize(f, v, COL - 18 - f.width(k));
		g.drawString(f, vv, x + COL - 6 - f.width(vv), y, color, false);
	}

	static void slot(GuiGraphics g, Font f, JsonElement el, int x, int y, boolean held) {
		g.fill(x, y, x + 17, y + 17, 0x30FFFFFF);
		if (held) g.renderOutline(x - 1, y - 1, 19, 19, HELD);
		if (el == null || el.isJsonNull()) return;
		JsonObject it = el.getAsJsonObject();
		ResourceLocation id = ResourceLocation.tryParse(str(it, "name", "air"));
		Item item = id == null ? Items.AIR : BuiltInRegistries.ITEM.getValue(id);
		if (item == Items.AIR) return;
		ItemStack stack = new ItemStack(item, (int) Math.max(1, num(it, "count")));
		g.renderFakeItem(stack, x, y);
		g.renderItemDecorations(f, stack, x, y);
	}

	static int kindColor(String kind) {
		return switch (kind) {
			case "ok" -> OK;
			case "fail", "death" -> BAD;
			case "reflex", "milestone" -> GOLD;
			case "task" -> PINK;
			case "idle" -> MUTED;
			default -> TEXT;
		};
	}

	static String ellipsize(Font f, String s, int max) {
		if (s == null) return "";
		if (f.width(s) <= max) return s;
		int end = s.length();
		while (end > 0 && f.width(s.substring(0, end)) + f.width("…") > max) end--;
		return s.substring(0, end) + "…";
	}

	static String ago(long ms) {
		long sec = Math.max(0, ms / 1000);
		if (sec < 60) return sec + " 秒";
		if (sec < 3600) return (sec / 60) + " 分 " + (sec % 60) + " 秒";
		return (sec / 3600) + " 小時";
	}

	static int count(JsonArray a) {
		int n = 0;
		if (a != null) for (JsonElement e : a) if (e != null && !e.isJsonNull()) n++;
		return n;
	}

	static JsonObject obj(JsonObject o, String k) {
		return o != null && o.has(k) && o.get(k).isJsonObject() ? o.getAsJsonObject(k) : null;
	}

	static JsonArray arr(JsonObject o, String k) {
		return o != null && o.has(k) && o.get(k).isJsonArray() ? o.getAsJsonArray(k) : null;
	}

	static String str(JsonObject o, String k, String def) {
		return o != null && o.has(k) && o.get(k).isJsonPrimitive() ? o.get(k).getAsString() : def;
	}

	static long num(JsonObject o, String k) {
		try { return o != null && o.has(k) && o.get(k).isJsonPrimitive() ? o.get(k).getAsLong() : 0; } catch (Exception e) { return 0; }
	}

	static boolean bool(JsonObject o, String k) {
		return o != null && o.has(k) && o.get(k).isJsonPrimitive() && o.get(k).getAsBoolean();
	}
}
