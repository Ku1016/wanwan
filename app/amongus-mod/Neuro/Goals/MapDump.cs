// 測試用：把整張地圖（沒有陰影、沒有人、沒有介面）畫成一張圖，給
// （SPEC FR-32；
// 存三個檔：<地圖>.rgb（每格 PPU px 的地圖，由下往上一列一列的 RGB）、<地圖>.rooms（每格 ROOM_PPU px，每一點屬於哪個房間：
// 房間清單裡的第幾個＋1，0 是房間外）、<地圖>.json（寬高、每格幾 px、左下角的世界座標、房間清單和範圍、通風口、任務控制台、圖層名字）。
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Il2CppInterop.Runtime.Attributes;
using Neuro.Recording.Common;
using UnityEngine;
using Object = UnityEngine.Object;
using Vector2 = UnityEngine.Vector2;

namespace Neuro.Goals;

public static class MapDump
{
    private const int PPU = 30;      // 地圖每格幾 px（影片 720p 是 120 px，縮小 4 倍來比）
    private const int ROOM_PPU = 10; // 房間圖每格幾 px
    // 不畫的圖層：玩家（和頭上的名字）、鬼、陰影（看不到的地方蓋黑的那層）、介面
    private static readonly string[] Hidden = { "Players", "Ghost", "Shadow", "UI", "Notes" };

    // 畫一張地圖存起來；回傳 { ok, note }
    [HideFromIl2Cpp]
    public static Dictionary<string, object> Dump(string dir)
    {
        ShipStatus ship = ShipStatus.Instance;
        if (!ship) return new Dictionary<string, object> { ["ok"] = false, ["note"] = "不在一局裡" };
        if (string.IsNullOrWhiteSpace(dir)) dir = @"D:\wanwan\amongus\maps";
        Directory.CreateDirectory(dir);
        string map = ship.GetTypeForMessage().ToString();
        // 已經畫過的地圖不覆蓋：影片定位（video_where.py）的結果是照那幾個檔算的，蓋掉以後舊結果就對不回去
        foreach (string ext in new[] { ".rgb", ".rooms", ".json" })
            if (File.Exists(Path.Combine(dir, map + ext)))
                return new Dictionary<string, object> { ["ok"] = false, ["note"] = $"{Path.Combine(dir, map + ext)} 已經有了，不覆蓋。要重畫請給另一個資料夾" };

        // 範圍：所有房間的範圍合起來，四周多留 3 格
        PlainShipRoom[] rooms = ship.AllRooms.Where(r => r && r.roomArea).ToArray();
        Bounds b = rooms[0].roomArea.bounds;
        foreach (PlainShipRoom r in rooms) b.Encapsulate(r.roomArea.bounds);
        b.Expand(6f);
        int w = Mathf.CeilToInt(b.size.x * PPU), h = Mathf.CeilToInt(b.size.y * PPU);

        int mask = ~0;
        List<string> layers = new();
        for (int i = 0; i < 32; i++)
        {
            string name = LayerMask.LayerToName(i);
            if (name == "") continue;
            layers.Add($"{i}:{name}");
            if (Hidden.Contains(name)) mask &= ~(1 << i);
        }

        GameObject go = new("WanwanMapCam");
        Camera cam = go.AddComponent<Camera>();
        cam.orthographic = true;
        cam.orthographicSize = b.size.y / 2f;
        cam.aspect = b.size.x / b.size.y;
        cam.transform.position = new Vector3(b.center.x, b.center.y, -500f);
        cam.nearClipPlane = 0.1f;
        cam.farClipPlane = 1000f;
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = Color.black;
        cam.cullingMask = mask;
        RenderTexture rt = new(w, h, 24);
        cam.targetTexture = rt;
        cam.Render();
        RenderTexture.active = rt;
        Texture2D tex = new(w, h, TextureFormat.RGB24, false);
        tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
        tex.Apply();
        RenderTexture.active = null;
        cam.targetTexture = null;
        rt.Release();
        Object.Destroy(go);

        Color32[] px = tex.GetPixels32();
        byte[] rgb = new byte[w * h * 3];
        for (int i = 0; i < px.Length; i++)
        {
            rgb[i * 3] = px[i].r;
            rgb[i * 3 + 1] = px[i].g;
            rgb[i * 3 + 2] = px[i].b;
        }
        Object.Destroy(tex);

        // 每一點屬於哪個房間（房間清單第幾個＋1；走廊也是一個房間）
        int rw = Mathf.CeilToInt(b.size.x * ROOM_PPU), rh = Mathf.CeilToInt(b.size.y * ROOM_PPU);
        byte[] roomPx = new byte[rw * rh];
        for (int y = 0; y < rh; y++)
        for (int x = 0; x < rw; x++)
        {
            Vector2 p = new(b.min.x + (x + 0.5f) / ROOM_PPU, b.min.y + (y + 0.5f) / ROOM_PPU);
            for (int k = 0; k < rooms.Length; k++)
                if (rooms[k].roomArea.OverlapPoint(p)) { roomPx[y * rw + x] = (byte) (k + 1); break; }
        }

        Dictionary<string, object> info = new()
        {
            ["map"] = map,
            ["width"] = w, ["height"] = h, ["ppu"] = PPU,
            ["roomWidth"] = rw, ["roomHeight"] = rh, ["roomPpu"] = ROOM_PPU,
            ["x0"] = b.min.x, ["y0"] = b.min.y, // 圖的左下角是世界的哪裡；圖是由下往上存的
            ["rooms"] = rooms.Select(r => r.RoomId.ToString()).ToList(),
            ["vents"] = ship.AllVents.Where(v => v).Select(v => new[] { v.transform.position.x, v.transform.position.y }).ToList(),
            ["consoles"] = Object.FindObjectsOfType<Console>().Where(c => c).Select(c => new Dictionary<string, object>
            {
                ["x"] = c.transform.position.x, ["y"] = c.transform.position.y,
                ["tasks"] = c.TaskTypes.Select(t => t.ToString()).ToList(),
            }).ToList(),
            ["layers"] = layers,
            ["hidden"] = Hidden,
        };

        // 三個檔是一套：先各寫成這一次專用的暫存檔，全部寫完才換成正式的名字。換到一半失敗就把已經換上去的也拿掉，
        // 不留下不成套、之後又擋住重畫的地圖檔；暫存檔名每次不同，兩個遊戲同時匯出不會互踩
        string[] exts = { ".rgb", ".rooms", ".json" };
        string tag = "." + Guid.NewGuid().ToString("N") + ".tmp";
        List<string> moved = new();
        try
        {
            File.WriteAllBytes(Path.Combine(dir, map + exts[0] + tag), rgb);
            File.WriteAllBytes(Path.Combine(dir, map + exts[1] + tag), roomPx);
            File.WriteAllText(Path.Combine(dir, map + exts[2] + tag), JsonSerializer.Serialize(info));
            foreach (string ext in exts)
            {
                File.Move(Path.Combine(dir, map + ext + tag), Path.Combine(dir, map + ext)); // 正式的檔已經在的話會丟例外，不會蓋掉
                moved.Add(Path.Combine(dir, map + ext));
            }
        }
        catch
        {
            foreach (string path in moved) File.Delete(path);
            foreach (string ext in exts) File.Delete(Path.Combine(dir, map + ext + tag));
            throw;
        }
        return new Dictionary<string, object> { ["ok"] = true, ["note"] = $"{map}：地圖 {w}x{h}（每格 {PPU} px）、房間圖 {rw}x{rh}，存在 {dir}" };
    }
}
