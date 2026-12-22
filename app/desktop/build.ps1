


# 啟動工作台App.bat 發現還沒打包、或 App 的程式比打包的新，會自己跑這支。App 開著時不能重打包（檔案被佔住），先關掉 App。
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path $here -Parent
$dist = Join-Path $here 'node_modules\electron\dist'
$out = Join-Path $here 'out\汀晚工作台'
$exe = Join-Path $out '汀晚工作台.exe'
if (-not (Test-Path (Join-Path $dist 'electron.exe'))) { throw '還沒裝 Electron：在 desktop 資料夾跑 npm install，再跑 node node_modules\electron\install.js' }
if (Get-Process -Name '汀晚工作台' -ErrorAction SilentlyContinue) { throw '汀晚工作台 App 開著，先關掉再打包' }

# 1) Electron 本體（上次打包的整個換掉；只動 desktop\out 底下這個資料夾）
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item (Join-Path $dist '*') $out -Recurse
Rename-Item (Join-Path $out 'electron.exe') '汀晚工作台.exe'
Remove-Item (Join-Path $out 'resources\default_app.asar') -ErrorAction SilentlyContinue
Copy-Item (Join-Path $here 'icon.ico') $out

# 2) App 的程式；root.txt 最後寫（啟動檔拿它的時間判斷打包是不是比程式舊）
$appDir = Join-Path $out 'resources\app'
New-Item -ItemType Directory -Force $appDir | Out-Null
Copy-Item (Join-Path $here 'main.js'), (Join-Path $here 'routes.js'), (Join-Path $here 'icon.png') $appDir
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $appDir 'package.json'), '{ "name": "tingwan-bench", "productName": "汀晚工作台", "version": "0.2.0", "private": true, "type": "module", "main": "main.js" }', $utf8)

# 3) exe 的圖示換成汀晚的：Windows 的 UpdateResource，把 icon.ico 每張圖寫成 RT_ICON，改寫 exe 原本第一組 RT_GROUP_ICON（Explorer、捷徑看的那組）
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;

public static class TingwanIcon {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeLibrary(IntPtr module);
  delegate bool EnumNameProc(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool EnumResourceNamesW(IntPtr module, IntPtr type, EnumNameProc proc, IntPtr param);
  delegate bool EnumLangProc(IntPtr module, IntPtr type, IntPtr name, ushort lang, IntPtr param);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool EnumResourceLanguagesW(IntPtr module, IntPtr type, IntPtr name, EnumLangProc proc, IntPtr param);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr BeginUpdateResource(string file, bool deleteExisting);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr name, ushort lang, byte[] data, uint size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool EndUpdateResource(IntPtr update, bool discard);

  // 換掉 exe 第一組圖示；回傳寫了幾張圖
  public static int Replace(string exe, string ico) {
    byte[] f = File.ReadAllBytes(ico);
    int count = BitConverter.ToUInt16(f, 4);
    // exe 裡第一組圖示的名字（數字或字串）和語言
    IntPtr module = LoadLibraryEx(exe, IntPtr.Zero, 0x2);
    if (module == IntPtr.Zero) throw new Exception("讀不了 exe（" + Marshal.GetLastWin32Error() + "）");
    IntPtr name = IntPtr.Zero; string text = null; ushort lang = 0; bool found = false;
    EnumNameProc byName = (m, t, n, p) => { if (((ulong)n.ToInt64() >> 16) == 0) name = n; else text = Marshal.PtrToStringUni(n); return false; };
    EnumResourceNamesW(module, (IntPtr)14, byName, IntPtr.Zero);
    if (text != null) name = Marshal.StringToHGlobalUni(text);
    EnumLangProc byLang = (m, t, n, l, p) => { lang = l; found = true; return false; };
    if (name != IntPtr.Zero) EnumResourceLanguagesW(module, (IntPtr)14, name, byLang, IntPtr.Zero);
    FreeLibrary(module);
    if (!found) throw new Exception("exe 裡找不到圖示");
    IntPtr h = BeginUpdateResource(exe, false);
    if (h == IntPtr.Zero) throw new Exception("改不了 exe（" + Marshal.GetLastWin32Error() + "）");
    byte[] group = new byte[6 + 14 * count];
    Array.Copy(f, 0, group, 0, 6);
    for (int i = 0; i < count; i++) {
      int e = 6 + 16 * i, size = BitConverter.ToInt32(f, e + 8), offset = BitConverter.ToInt32(f, e + 12);
      byte[] img = new byte[size];
      Array.Copy(f, offset, img, 0, size);
      ushort id = (ushort)(201 + i);
      if (!UpdateResource(h, (IntPtr)3, (IntPtr)id, lang, img, (uint)size)) throw new Exception("寫不進第 " + (i + 1) + " 張圖（" + Marshal.GetLastWin32Error() + "）");
      Array.Copy(f, e, group, 6 + 14 * i, 12);
      BitConverter.GetBytes(id).CopyTo(group, 6 + 14 * i + 12);
    }
    if (!UpdateResource(h, (IntPtr)14, name, lang, group, (uint)group.Length)) throw new Exception("寫不進圖示組（" + Marshal.GetLastWin32Error() + "）");
    if (!EndUpdateResource(h, false)) throw new Exception("存不了 exe（" + Marshal.GetLastWin32Error() + "）");
    return count;
  }
}
'@
$n = [TingwanIcon]::Replace($exe, (Join-Path $here 'icon.ico'))

# 4) 開始選單和桌面的捷徑
$shell = New-Object -ComObject WScript.Shell
foreach ($dir in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) {
  $s = $shell.CreateShortcut((Join-Path $dir '汀晚工作台.lnk'))
  $s.TargetPath = $exe; $s.WorkingDirectory = $root; $s.IconLocation = (Join-Path $out 'icon.ico'); $s.Description = '汀晚工作台'
  $s.Save()
}
[IO.File]::WriteAllText((Join-Path $appDir 'root.txt'), $root, $utf8)
Write-Host "✅ 打包好了（圖示換了 $n 張）：$exe；開始選單和桌面都有「汀晚工作台」"
