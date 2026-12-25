
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { continuation, packet, measure } from '../src/au/walk-v2.js';

const root = fileURLToPath(new URL('../amongus-mod/', import.meta.url));
const [python, dir] = process.argv.slice(2);
if (process.platform !== 'win32' || !path.isAbsolute(python) || !path.isAbsolute(dir)
    || path.dirname(dir).toLowerCase() !== 'd:\\wanwan\\amongus\\build-staging'
    || !/^walk-v2-[a-z0-9-]+$/.test(path.basename(dir)) || process.env.AmongUs) throw Error('需新建隔離測試目錄');
fs.mkdirSync(dir);
const env = { ...process.env, DOTNET_CLI_HOME: dir, NUGET_PACKAGES: path.join(dir,'packages'),
  DOTNET_NOLOGO:'1', DOTNET_CLI_TELEMETRY_OPTOUT:'1', DOTNET_GENERATE_ASPNET_CERTIFICATE:'false',
  DOTNET_PROCESSOR_COUNT:'2', TEMP:dir, TMP:dir, CUDA_VISIBLE_DEVICES:'', OMP_NUM_THREADS:'1', MKL_NUM_THREADS:'1' };
for (const name of ['WalkChannel.cs','WalkMotor.cs'])
  fs.copyFileSync(path.join(root,'Neuro/Movement', name), path.join(dir, name));
fs.copyFileSync(new URL('au-walk-check.cs', import.meta.url), path.join(dir,'Program.cs'));
fs.writeFileSync(path.join(dir,'NuGet.Config'), '<configuration><packageSources><clear/></packageSources></configuration>');
fs.writeFileSync(path.join(dir,'walk.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><NuGetAudit>false</NuGetAudit></PropertyGroup></Project>');
execFileSync('dotnet',['build','-c','Release','-m:1','-p:UseSharedCompilation=false'], {cwd:dir, env, stdio:'inherit', timeout:60000});


function permit(connection) {
  const scope = { connection, round:2, phase:3, goal:4, request:7, target:8 };
  const gate = continuation({ ...scope, next:5, then:'none', destination:0 });
  return packet(gate({ press:{...scope, at:400, own:true}, death:{...scope, at:500, confirmed:true},
    done:{...scope, at:510, complete:true} }, { ...scope, now:560, ready:535, observed:550, alive:true, impostor:true,
    movable:true, vent:false, manual:false, meeting:false, protected:false, cancelled:false, disconnected:false,
    pending:false, planning:false, standby:false, reserved:false, replaced:false }));
}


async function stream(connection) {
  const host = spawn('dotnet',[path.join(dir,'bin/Release/net8.0/walk.dll'),python,String(connection)],
    {cwd:path.join(root,'AI'),env,windowsHide:true,stdio:['pipe','pipe','inherit'],timeout:35000});
  const closed = once(host,'close');
  const lines = createInterface({input:host.stdout,crlfDelay:Infinity});
  let state=0, report, error;
  host.stdin.on('error', e => {error=e;});
  try {
    for await (const line of lines) {
      if (!state && line==='ready') {
        const grant=permit(connection);
        host.stdin.write(grant.subarray(0,3));
        host.stdin.write(grant.subarray(3));
        state=1;
      } else if (state===1 && line==='active') {
        await delay(60);
        if (connection===1) host.stdin.write(packet([2,2,connection,2,3,5,2]));
        else host.stdin.end();
        state=2;
      } else if (state===2) {
        report=JSON.parse(line);
        state=3;
        host.stdin.end();
      } else throw Error('控制管道握手順序錯誤');
    }
    const [code]=await closed;
    if (error || code!==0 || state!==3 || report.pipe.connection!==connection ||
        report.pipe.closedBy!==(connection===1?'stop':'eof')) throw error ?? Error('跨程序停止或重連失敗');
    return report;
  } finally {
    if (host.exitCode===null && !host.killed) host.kill();
  }
}
const result=await stream(1);
result.reconnect=(await stream(2)).pipe;
const checks = Object.fromEntries(Object.entries(result).map(([k,v]) => [k,measure([v])]));
const normal = ['normal','nav','think5','think15','silent'];
checks.normalTotal = measure(normal.map(k => result[k]));
checks.simulationTotal = measure(Object.values(result).filter(v => !v.connection));
checks.pipeTotal = measure([result.pipe,result.reconnect]);
console.log(JSON.stringify({ result, checks }));
if (!normal.every(k => checks[k].pass) || !checks.normalTotal.pass || !checks.pipe.pass ||
    !checks.reconnect.pass || !checks.pipeTotal.pass || checks.slow.pass ||
    checks.slow.first95 > 100 || checks.slow.policy95 !== null || checks.slow.noPolicy !== 1 ||
    checks.background.pass || checks.cancel.pass ||
    checks.simulationTotal.interrupted.cancel !== 1 || checks.simulationTotal.noPolicy !== 3 ||
    checks.simulationTotal.excluded.noRoute !== 1) throw Error('反應量尺未分出故障');
