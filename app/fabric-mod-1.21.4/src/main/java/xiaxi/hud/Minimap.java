package xiaxi.hud;

import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.core.BlockPos;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.material.MapColor;
import com.mojang.blaze3d.platform.NativeImage;

/**
 * 小地圖：以汀晚為中心、64×64 格的俯視圖（顏色跟原版地圖一樣），北方朝上。
 * 每秒在遊戲執行緒更新一次材質；她在地底時改畫她附近那一層（不然只看得到地表）。
 * 資料來自這個客戶端已經載入的區塊，所以鏡頭視窗（固定在她身上）一定看得到；自己玩的視窗要在她附近才有。
 */
final class Minimap {
	static final int SIZE = 64;
	static final ResourceLocation ID = ResourceLocation.fromNamespaceAndPath("xiaxi_hud", "minimap");
	private static DynamicTexture texture;
	private static int ticks = 0;
	/** 地圖有沒有內容（找不到汀晚就不畫） */
	static boolean ready = false;
	/** 汀晚面向的角度（原版 yaw：0＝南、90＝西） */
	static float yaw = 0;

	private Minimap() {}

	/** 每個 client tick 呼叫；每 20 tick（1 秒）重畫一次 */
	static void tick(Minecraft mc, String name) {
		if (++ticks % 20 != 0) return;
		ClientLevel level = mc.level;
		Entity focus = focus(mc, name);
		ready = level != null && focus != null;
		if (!ready) return;
		if (texture == null) {
			texture = new DynamicTexture(new NativeImage(SIZE, SIZE, true));
			mc.getTextureManager().register(ID, texture);
		}
		yaw = focus.getYRot();
		NativeImage img = texture.getPixels();
		int cx = focus.getBlockX() - SIZE / 2, cz = focus.getBlockZ() - SIZE / 2, ey = focus.getBlockY();
		boolean cave = level.getHeight(Heightmap.Types.WORLD_SURFACE, focus.getBlockX(), focus.getBlockZ()) > ey + 4;
		BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
		for (int i = 0; i < SIZE; i++) {
			for (int j = 0; j < SIZE; j++) {
				int x = cx + i, z = cz + j;
				img.setPixel(i, j, cave ? caveColor(level, pos, x, ey, z) : surfaceColor(level, pos, x, z));
			}
		}
		texture.upload();
	}

	/** 要畫誰為中心：鏡頭視窗就是鏡頭固定的那個人；不然找名字是汀晚的玩家（不在附近就 null） */
	static Entity focus(Minecraft mc, String name) {
		if (mc.level == null || mc.player == null) return null;
		Entity cam = mc.getCameraEntity();
		if (cam != null && cam != mc.player) return cam;
		for (Player p : mc.level.players()) if (p.getGameProfile().getName().equalsIgnoreCase(name)) return p;
		return null;
	}

	/** 地表：最上面那個方塊的地圖顏色，比北邊那格高就亮一點、低就暗一點（看得出地形起伏） */
	private static int surfaceColor(ClientLevel level, BlockPos.MutableBlockPos pos, int x, int z) {
		if (!level.hasChunk(x >> 4, z >> 4)) return 0xFF101018;
		int h = level.getHeight(Heightmap.Types.WORLD_SURFACE, x, z);
		int north = level.getHeight(Heightmap.Types.WORLD_SURFACE, x, z - 1);
		BlockState state = level.getBlockState(pos.set(x, h - 1, z));
		MapColor color = state.getMapColor(level, pos);
		if (color == MapColor.NONE) return 0xFF101018;
		MapColor.Brightness b = h > north ? MapColor.Brightness.HIGH : h < north ? MapColor.Brightness.LOW : MapColor.Brightness.NORMAL;
		return color.calculateARGBColor(b);
	}

	/** 地底：從她頭上一格往下找 10 格內第一個「上面是空的」實心方塊（洞穴的地板）；找不到就是牆（深灰） */
	private static int caveColor(ClientLevel level, BlockPos.MutableBlockPos pos, int x, int ey, int z) {
		if (!level.hasChunk(x >> 4, z >> 4)) return 0xFF101018;
		for (int y = ey + 1; y >= ey - 10; y--) {
			BlockState above = level.getBlockState(pos.set(x, y + 1, z));
			BlockState here = level.getBlockState(pos.set(x, y, z));
			if (above.isAir() && !here.isAir()) {
				MapColor color = here.getMapColor(level, pos);
				MapColor.Brightness b = y >= ey ? MapColor.Brightness.HIGH : y >= ey - 3 ? MapColor.Brightness.NORMAL : MapColor.Brightness.LOW;
				return color == MapColor.NONE ? 0xFF303038 : color.calculateARGBColor(b);
			}
		}
		return 0xFF26262E;
	}
}
