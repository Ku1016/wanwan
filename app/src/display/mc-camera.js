
import { spawn as start } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));


function cameraEnv(username, port) {
  const keys = ['SystemRoot','WINDIR','COMSPEC','PATH','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA',
    'ProgramFiles','ProgramFiles(x86)','ProgramData','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','USERNAME','JAVA_HOME','CAMERA_SIZE'];
  const env = Object.fromEntries(keys.filter(k => process.env[k]).map(k => [k, process.env[k]]));
  return { ...env, MC_USERNAME:username, MIRROR_PORT:String(port), WW_AUTO_CAMERA:'1' };
}


export function openCamera(mirror, { username, port, spawn = start, timeoutMs = 45_000, log = () => {} } = {}) {
  if (!mirror) return Promise.resolve(false);
  const { server } = mirror;
  return new Promise(resolve => {
    let child, done = false;
    const timer = setTimeout(failed, timeoutMs);
    
    function finish(ok) {
      done = true;
      child?.off('exit', failed);
      clearTimeout(timer);
      server.off('listening', launch);
      server.off('error', failed);
      server.off('viewerReady', ready);
      resolve(ok);
    }
    
    function ready() { finish(true); }
    
    function failed() {
      if (done) return;
      log('觀看視窗尚未就緒，先讓她進遊戲。需要時可再開「看汀晚玩.bat」。');
      finish(false);
    }
    
    function launch() {
      if (mirror.viewer?.ready) return ready();
      if (mirror.viewer) return;
      try {
        child = spawn('cmd.exe', ['/d','/c','看汀晚玩.bat'], {
          cwd:root, windowsHide:true, stdio:'ignore', env:cameraEnv(username, port),
        });
        child.once('error', failed);
        child.once('exit', failed);
      } catch { failed(); }
    }
    server.once('error', failed);
    server.once('viewerReady', ready);
    server.once('listening', launch);
  });
}
