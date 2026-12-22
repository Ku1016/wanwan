
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';

const source = readFileSync(new URL('../amongus-mod/Neuro/Goals/GoalHandler.cs',import.meta.url),'utf8');
const start = source.indexOf('private bool CanDepart(');
const end = source.indexOf('private void PickWanderRoom()',start);
if (start < 0 || end < 0) throw new Error('找不到離場方法');
const methods = source.slice(start,end).replaceAll('[HideFromIl2Cpp]','');
const template = readFileSync(new URL('au-depart.cs', import.meta.url), 'utf8');
const root = resolve(tmpdir());
const cwd = mkdtempSync(join(root, 'wanwan-au-depart-'));
try {
  writeFileSync(join(cwd,'Program.cs'),template.replace('/* 離場方法 */',()=>methods));
  writeFileSync(join(cwd,'NuGet.Config'),'<configuration><packageSources><clear/></packageSources></configuration>');
  writeFileSync(join(cwd,'depart.csproj'),`<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><NuGetAudit>false</NuGetAudit></PropertyGroup>
  </Project>`);
  execFileSync('dotnet',['run','--project','depart.csproj'],{
    cwd, stdio:'inherit', env:{...process.env,DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_NOLOGO:'1'},
  });
} finally {
  if (dirname(cwd) === root) rmSync(cwd,{recursive:true,force:true});
}
