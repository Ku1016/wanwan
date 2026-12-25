

import { execFileSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const staging = 'D:/wanwan/amongus/build-staging';
const cwd = fs.mkdtempSync(path.join(staging, 'replay-'));
const env = { ...process.env, TEMP: cwd, TMP: cwd, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1',
  DOTNET_CLI_DO_NOT_USE_MSBUILD_SERVER: '1', UseSharedCompilation: 'false' };
const neuro = fileURLToPath(new URL('../amongus-mod/Neuro/', import.meta.url));
for (const file of ['Goals/SyntheticGoals.cs', 'Recording/SyntheticReplay.cs']) {
  fs.copyFileSync(path.join(neuro, file), path.join(cwd, path.basename(file)));
}
fs.copyFileSync(new URL('au-replay.cs', import.meta.url), path.join(cwd, 'Program.cs'));
fs.writeFileSync(path.join(cwd, 'NuGet.Config'), '<configuration><packageSources><clear/></packageSources></configuration>');
fs.writeFileSync(path.join(cwd, 'replay.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><NuGetAudit>false</NuGetAudit></PropertyGroup>
</Project>`);
execFileSync('dotnet', ['build','replay.csproj','--nologo','-m:1'], { cwd, env, stdio: ['ignore', 2, 2] });
const output = execFileSync('dotnet', ['bin/Debug/net8.0/replay.dll'], { cwd, env, encoding: 'utf8' });
const [fast, slow, kill, never, door, task] = output.trim().split(/\r?\n/).map(s => JSON.parse(s));
if (process.argv.includes('--print')) {
  const groups = Object.entries({ kill, door, task }).map(([name, rows]) =>
    '  "' + name + '": [\n    ' + rows.map(e => JSON.stringify(e)).join(',\n    ') + '\n  ]');
  process.stdout.write('{\n' + groups.join(',\n') + '\n}\n');
} else {
  const { replay, scenarios } = await import('../src/au/replay.js');
  assert.deepEqual({ kill, door, task }, scenarios);
  for (const [rows, delay] of [[fast, 0], [slow, 5000], [kill, 15000], [never, null]]) {
    const r = replay(rows);
    assert.equal(r.thoughtAt, delay);
    assert.equal(r.approvals, 1);
    assert.deepEqual(r.timing, replay(kill).timing);
  }
  console.log('FR-32 合成來源、可見性、三組工作台回放與四種規劃等待通過。建置位置', cwd);
}
