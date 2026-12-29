import { watch } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
/** Local build watcher: no server, dependency installation or command execution in the host. */
export async function watchPlugin(root, build) {
  const watchers=[],directories=new Set();let timer,busy=false,queued=false,closed=false;
  async function rebuild(){if(closed)return;if(busy){queued=true;return;}busy=true;try{await build();console.log('[plugin watch] Build complete');}catch(error){console.error('[plugin watch] Build failed:',error);}finally{busy=false;if(queued){queued=false;schedule();}}}
  function schedule(){clearTimeout(timer);timer=setTimeout(()=>void rebuild(),180);}
  function attach(directory,recursive){if(directories.has(directory))return;directories.add(directory);const watcher=watch(directory,{recursive},(_,name)=>{const file=String(name??'');if(!recursive){if(['dist','node_modules','.git','plugin.generated.json','package-lock.json'].includes(file))return;void stat(path.join(root,file)).then(info=>{if(info.isDirectory())attach(path.join(root,file),true);}).catch(()=>undefined);}if(/\.(?:[cm]?js|tsx?|css|html|json|svg)$/.test(file))schedule();});watcher.on('error',error=>console.error('[plugin watch]',error));watchers.push(watcher);}
  attach(root,false);for(const entry of await readdir(root,{withFileTypes:true}))if(entry.isDirectory()&&!['dist','node_modules','.git'].includes(entry.name))attach(path.join(root,entry.name),true);
  await rebuild();console.log('[plugin watch] Watching source files. Press Ctrl+C to stop.');
  const close=()=>{closed=true;clearTimeout(timer);watchers.forEach(w=>w.close());};process.once('SIGINT',close);process.once('SIGTERM',close);
  return close;
}
