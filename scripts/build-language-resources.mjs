import path from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {languageExample,languageTemplate} from '../src/i18n/templates.ts';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'resources/language-packs');
await mkdir(out,{recursive:true});
for(const [name,value] of [['language-pack.example.json',languageExample()],['language-pack.template.json',languageTemplate()]]){
 const file=path.join(out,name),text=JSON.stringify(value,null,2)+'\n';
 if(await readFile(file,'utf8').catch(()=>null)!==text)await writeFile(file,text);
}
console.log('Language pack resources synchronized inside resources/language-packs.');
