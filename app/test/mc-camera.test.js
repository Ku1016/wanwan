
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import mc from 'minecraft-protocol';
import minecraftData from 'minecraft-data';
import { startMirror } from '../src/display/mirror.js';
import { openCamera } from '../src/display/mc-camera.js';

test('FR-13：工作台同一支啟動檔帶入遊玩旗標，等鏡像開始監聽才開一次，視窗登入後才放行',async()=>{
  const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
  assert.match(read('啟動MC.ps1'),/'run', 'mc', '--', '--play'/);
  assert.match(read('看汀晚玩.ps1'),/Mutex/);
  assert.match(read('src/mc.js'),/openCamera\(mirror/);
  const server=new EventEmitter(),proc=new EventEmitter(),calls=[];
  const ready=openCamera({server},{username:'MyCharacter',port:25770,spawn:(...args)=>{calls.push(args);return proc;}});
  assert.equal(calls.length,0);
  server.emit('listening');
  server.emit('listening');
  assert.equal(calls.length,1);
  const [,args,opts]=calls[0];
  assert.equal(args.at(-1),'看汀晚玩.bat');
  assert.equal(opts.env.MC_USERNAME,'MyCharacter');
  assert.equal(opts.env.MIRROR_PORT,'25770');
  assert.equal(opts.windowsHide,true);
  assert.ok(!('CHAT_API_KEY' in opts.env));
  server.emit('viewerReady');
  assert.equal(await ready,true);
  proc.emit('exit',0);
  server.emit('listening');
  assert.equal(calls.length,1);
});

test('FR-13：鏡像關閉、啟動失敗、逾時均放行身體，手動已開不重複啟動',async()=>{
  const nope=()=>{throw Error('不應啟動');};
  assert.equal(await openCamera(null,{spawn:nope}),false);
  for(const failure of ['port','launch','exit','timeout','open']){
    const server=new EventEmitter(),proc=new EventEmitter();
    let count=0;
    const mirror={server,viewer:failure==='open'?{ready:true}:null};
    const ready=openCamera(mirror,{timeoutMs:20,spawn:()=>{
      count++;
      if(failure==='launch')throw Error('啟動失敗');
      return proc;
    }});
    if(failure==='port')server.emit('error',Error('埠被佔用'));
    else server.emit('listening');
    if(failure==='exit')proc.emit('exit',1);
    assert.equal(await ready,failure==='open');
    assert.equal(count,['port','open'].includes(failure)?0:1);
    assert.equal(server.listenerCount('viewerReady'),0);
  }
});

test('FR-21：鏡像先就緒，1.21.4 第一次進服即取得畫面，不要求第二次登入', {timeout:12000},async t=>{
  const version='1.21.4',host='127.0.0.1',username='Viewer';
  const upstream=mc.createServer({host,port:0,version,'online-mode':false,keepAlive:false,hideErrors:true});
  t.after(()=>upstream.close());
  let joins=0,rejoins=0;
  const data=minecraftData(version);
  upstream.on('playerJoin',client=>{joins++;client.write('login',{...data.loginPacket,entityId:19,enforcesSecureChat:false});});
  await once(upstream,'listening');
  const mirror=startMirror({port:0,version,reconnect:()=>rejoins++});
  t.after(()=>mirror.close());
  let viewer,login;
  const ready=await openCamera(mirror,{timeoutMs:6000,spawn:()=>{
    viewer=mc.createClient({host,port:mirror.server.socketServer.address().port,username,version,auth:'offline'});
    t.after(()=>viewer.end());
    login=once(viewer,'login');
    return new EventEmitter();
  }});
  assert.equal(ready,true);
  const client=mc.createClient({host,port:upstream.socketServer.address().port,username,version,auth:'offline'});
  t.after(()=>client.end());
  const bot=new EventEmitter();
  bot._client=client;
  mirror.attach(bot);
  assert.equal((await login)[0].entityId,19);
  assert.equal(joins,1);
  assert.equal(rejoins,0);
});

test('FR-21：等候逾時，視窗在出生前才連上，能要求正確的連線重接畫面', {timeout:12000},async t=>{
  const version='1.21.4',host='127.0.0.1';
  const connected=Promise.withResolvers();
  const mirror=startMirror({port:0,version,reconnect:bot=>connected.resolve(bot)});
  t.after(()=>mirror.close());
  assert.equal(await openCamera(mirror,{timeoutMs:30,spawn:()=>new EventEmitter()}),false);
  const bot=new EventEmitter();
  bot._client=Object.assign(new EventEmitter(),{write:()=>{},ended:false});
  mirror.attach(bot);
  const viewer=mc.createClient({host,port:mirror.server.socketServer.address().port,username:'Viewer',version,auth:'offline'});
  t.after(()=>viewer.end());
  assert.equal(await connected.promise,bot);
});

test('FR-13：Windows 的兩支啟動腳本保有 BOM，觀看視窗不繼承模型及聊天服務的環境變數',async()=>{
  for(const file of ['啟動MC.ps1','看汀晚玩.ps1']){
    const b=fs.readFileSync(new URL('../'+file,import.meta.url));
    assert.deepEqual([...b.subarray(0,3)],[239,187,191]);
  }
  const server=new EventEmitter();
  let options;
  const env=process.env;
  try {
    process.env={...env,CHAT_API_KEY:'mock',DISCORD_TOKEN:'mock'};
    const ready=openCamera({server},{username:'Test',port:25570,spawn:(_name,_args,opts)=>{
      options=opts;
      return new EventEmitter();
    }});
    server.emit('listening');
    server.emit('viewerReady');
    await ready;
  } finally {process.env=env;}
  assert.equal(options.env.CHAT_API_KEY,undefined);
  assert.equal(options.env.DISCORD_TOKEN,undefined);
  assert.ok(!options.detached);
});

test('FR-13：先檢查 MC 身體再拿觀看鎖，只請自己開的鏡像正常關窗，保留交接時間',()=>{
  const ps=fs.readFileSync(new URL('../看汀晚玩.ps1',import.meta.url),'utf8');
  assert.ok(ps.indexOf("Find-Proc 'src/mc.js'")>=0 && ps.indexOf("Find-Proc 'src/mc.js'")<ps.indexOf('.WaitOne('));
  assert.doesNotMatch(ps,/Stop-Process|Stop-Proc|taskkill|\.Kill\(/i);
  assert.match(ps,/ParentProcessId=\$\(\$viewer\.Id\)/);
  assert.match(ps,/CloseMainWindow\(\)/);
  assert.match(ps,/\$body\.HasExited/);
  assert.match(ps,/CAMERA_MODE.*spectate.*CAMERA_SERVER/);
  assert.match(ps,/\$autoCamera.*10000/);
});
