import path from 'node:path';
import {existsSync} from 'node:fs';
/** Resolve a test dependency, never a repository path. The environment override works on every platform. */
export function browserPath(env=process.env,platform=process.platform){
 const candidates=[];
 if(env.DTS_TEST_BROWSER)candidates.push(env.DTS_TEST_BROWSER);
 if(platform==='win32'){
  for(const base of [env['ProgramFiles(x86)'],env.ProgramFiles,env.LOCALAPPDATA].filter(Boolean))for(const relative of ['Microsoft/Edge/Application/msedge.exe','Google/Chrome/Application/chrome.exe','Chromium/Application/chrome.exe'])candidates.push(path.join(base,relative));
 }else if(platform==='darwin')candidates.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Chromium.app/Contents/MacOS/Chromium');
 const names=platform==='win32'?['msedge.exe','chrome.exe','chromium.exe']:['microsoft-edge','microsoft-edge-stable','google-chrome','google-chrome-stable','chromium','chromium-browser'];
 for(const directory of (env.PATH??env.Path??'').split(path.delimiter).filter(Boolean))for(const name of names)candidates.push(path.join(directory,name));
 const found=candidates.find(file=>existsSync(file));
 if(!found)throw new Error('No Chromium test browser found. Set DTS_TEST_BROWSER to its executable path. Browser tests are optional; application builds do not need a browser.');return found;
}
