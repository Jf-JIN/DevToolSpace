import path from 'node:path';
import {existsSync} from 'node:fs';
/** Optional shell dependencies used only by export integration tests. */
export function testTool(name,env=process.env,platform=process.platform){
 const override=env['DTS_TEST_'+name.toUpperCase()],candidates=override?[override]:[];
 if(platform==='win32')for(const base of [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean)){
  if(name==='bash')candidates.push(path.join(base,'Git/bin/bash.exe'),path.join(base,'Programs/Git/bin/bash.exe'));
  if(name==='pwsh')candidates.push(path.join(base,'PowerShell/7/pwsh.exe'));
 }
 for(const directory of (env.PATH??env.Path??'').split(path.delimiter).filter(Boolean))candidates.push(path.join(directory,name+(platform==='win32'?'.exe':'')));
 return candidates.find(file=>existsSync(file))??'';
}
