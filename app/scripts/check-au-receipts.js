
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';


function section(source, from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error('找不到模組段落 ' + from + ' 至 ' + to);
  return source.slice(start, end).replaceAll('[HideFromIl2Cpp]', '');
}

const dir = new URL('../amongus-mod/Neuro/Goals/', import.meta.url);
const main = readFileSync(new URL('GoalHandler.cs', dir), 'utf8');
const imp = readFileSync(new URL('GoalHandler.Impostor.cs', dir), 'utf8').replaceAll('\r\n', '\n');
const template = readFileSync(new URL('au-receipts.cs', import.meta.url), 'utf8');
const methods = [
  section(imp, 'private readonly Dictionary<byte, (float At, string Goal)>', 'private string _killWhen'),
  section(imp, 'internal void ObserveMurder', '// 通風口：走到通風口'),
  section(imp, 'public static void MurderPatch', '\n}'),
  
  section(main, 'public Dictionary<string, object> State()', 'PlayerControl me =') +
    'GoalServer.Events.Add("state"); return new(); }',
  section(main, 'private Dictionary<string, object> GoalState()', 'if (_target') + 'return d; }',
].join('\n');
const root = resolve(tmpdir());
const cwd = mkdtempSync(join(root, 'wanwan-au-receipts-'));
try {
  writeFileSync(join(cwd, 'Program.cs'), template.replace('/* 模組方法 */', () => methods));
  writeFileSync(join(cwd, 'NuGet.Config'), '<configuration><packageSources><clear/></packageSources></configuration>');
  writeFileSync(join(cwd, 'receipt.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><NuGetAudit>false</NuGetAudit></PropertyGroup>
  </Project>`);
  execFileSync('dotnet', ['run', '--project', 'receipt.csproj'], {
    cwd, stdio: 'inherit', env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' },
  });
} finally {
  if (dirname(cwd) === root) rmSync(cwd, { recursive: true, force: true });
}
