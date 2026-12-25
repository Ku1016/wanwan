


import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), n = args[0] === '--expect' ? 2 : 0;
const dlls = args.slice(n).map(p => resolve(p)); 
if (!dlls.length) { console.error('用法：node scripts/check-au-il2cpp.js [--expect 方法名片段] <Neuro.dll>…'); process.exit(2); }
const root = resolve(tmpdir());
const cwd = mkdtempSync(join(root, 'wanwan-au-il2cpp-'));
try {
  copyFileSync(fileURLToPath(new URL('au-il2cpp.cs', import.meta.url)), join(cwd, 'Program.cs'));
  writeFileSync(join(cwd, 'NuGet.Config'), '<configuration><packageSources><clear/></packageSources></configuration>');
  writeFileSync(join(cwd, 'il2cpp.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><NuGetAudit>false</NuGetAudit></PropertyGroup>
  </Project>`);
  execFileSync('dotnet', ['run', '--project', 'il2cpp.csproj', '--', ...args.slice(0, n), ...dlls], {
    cwd, stdio: 'inherit', env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' },
  });
} catch (e) {
  process.exitCode = e.status ?? 1; 
  if (e.status == null) console.error('檢查沒有跑成：' + e.message); 
} finally {
  if (dirname(cwd) === root) rmSync(cwd, { recursive: true, force: true });
}
