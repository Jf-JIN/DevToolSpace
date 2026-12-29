import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';
import {parseLanguagePack,formatMessage,messageKey} from '../src/i18n/core.ts';
import {languageExample,languageTemplate} from '../src/i18n/templates.ts';
import {defaultLanguageForLocale,systemDefaultLanguage,readLanguageChoice} from '../src/i18n/locale.ts';

test('all Chinese scripts, regions, macrolanguage members and legacy locale forms default to Chinese',()=>{
 const locales=['zh','zh-CN','zh-TW','zh-HK','zh-MO','zh-SG','zh-MY','zh-Hans','zh-Hant','zh-Hant-HK','zh-Hans-SG','zh-CHS','zh-CHT','zh-guoyu','zh-min-nan','ZH_tw.UTF-8','zh_CN@pinyin','zho','chi','cmn-Hans-CN','yue-Hant-HK','nan-TW','hak','wuu','gan','hsn','cdo','cjy','cnp','cpx','csp','czh','czo','hnm','luh','lzh','mnp'];
 for(const locale of locales)assert.equal(defaultLanguageForLocale(locale),'zh-CN',locale);
 for(const locale of ['en-US','en-GB','ja-JP','ko-KR','fr-FR','de-DE','es-ES','und','', 'zhnot','en-CN','ja-Hant'])assert.equal(defaultLanguageForLocale(locale),'en-US',locale);
});

test('system defaults use the primary language and fall back safely without a locale',()=>{
 assert.equal(systemDefaultLanguage({language:'zh-Hant',languages:['zh-Hant','en-US']}),'zh-CN');
 assert.equal(systemDefaultLanguage({language:'en-US',languages:['en-US','zh-CN']}),'en-US');
 assert.equal(systemDefaultLanguage({language:'',languages:['zh-TW','en-US']}),'zh-CN');
 assert.equal(systemDefaultLanguage({languages:['','yue-HK']}),'zh-CN');
 assert.equal(systemDefaultLanguage({}),'en-US');
});

test('saved language choices override the system, while absent or invalid choices follow the system',()=>{
 assert.equal(readLanguageChoice('"en-US"','zh-CN'),'en-US');
 assert.equal(readLanguageChoice('"zh-CN"','en-US'),'zh-CN');
 assert.equal(readLanguageChoice('"fr-FR"','en-US'),'fr-FR');
 for(const value of [null,'null','{','42','false','{}','[]','""','" "']){
  assert.equal(readLanguageChoice(value,'zh-CN'),'zh-CN',String(value));
  assert.equal(readLanguageChoice(value,'en-US'),'en-US',String(value));
 }
});
test('downloadable example imports directly and full template retains every source key',()=>{
 const example=languageExample(),template=languageTemplate();parseLanguagePack(example);parseLanguagePack(template);
 const source=JSON.parse(readFileSync(new URL('../src/i18n/en-US.json',import.meta.url),'utf8'));
 assert.deepEqual(template.messages,source.messages);assert.ok(example.messages['Delete {0}'].includes('{0}'));
 assert.deepEqual(JSON.parse(readFileSync(new URL('../resources/language-packs/language-pack.example.json',import.meta.url),'utf8')),example);
 assert.deepEqual(JSON.parse(readFileSync(new URL('../resources/language-packs/language-pack.template.json',import.meta.url),'utf8')),template);
 template.messages['Save']='changed';assert.notEqual(languageTemplate().messages['Save'],'changed');
});
test('language packs are bounded text dictionaries and cannot override built-ins',()=>{
 const pack={schemaVersion:1,id:'fr-FR',name:'French',nativeName:'Français',direction:'ltr',messages:{Save:'Enregistrer'}};
 assert.equal(parseLanguagePack(pack).id,'fr-FR');
 for(const change of [{id:'../bad'},{id:'en-US'},{id:'zh-CN'},{messages:[]},{messages:{a:{html:'bad'}}},{direction:'invalid'},{messages:{a:'x'.repeat(8193)}}])assert.throws(()=>parseLanguagePack({...pack,...change}));
});
test('missing keys fall back to English translations and interpolation treats values as plain text',()=>{
 const pack=parseLanguagePack({schemaVersion:1,id:'fr-FR',name:'French',nativeName:'Français',direction:'ltr',messages:{Save:'Enregistrer'}});
 assert.equal(formatMessage('Save',pack.messages),'Enregistrer');
 assert.equal(formatMessage('Close',pack.messages),'Close');
 assert.equal(formatMessage('Save',{}),'Save');
 assert.equal(formatMessage('Saving changes…',{}),'Saving…');
 assert.equal(formatMessage('删除 {0}',{},['example']),'Delete example');
 assert.equal(formatMessage('Delete {0}',{'Delete {0}':'Supprimer {0}'},['<img src=x>']),'Supprimer <img src=x>');
 assert.equal(formatMessage('Save',{Save:''}),'');
 const chinese=JSON.parse(readFileSync(new URL('../src/i18n/zh-CN.json',import.meta.url),'utf8'));
 assert.equal(formatMessage('Save',chinese.messages),'保存');
 assert.equal(formatMessage('Future key',{}),'Future key');
 assert.equal(formatMessage('x',{x:'{0} {1}'},['one']),'one {1}');assert.equal(formatMessage('toString',{}),'toString');
});
test('built-in language dictionaries have matching keys and interpolation arguments',()=>{
 const read=(id:string)=>JSON.parse(readFileSync(new URL('../src/i18n/'+id+'.json',import.meta.url),'utf8'));
 const zh=read('zh-CN'),en=read('en-US');parseLanguagePack(zh,false);parseLanguagePack(en,false);
 assert.deepEqual(Object.keys(en.messages).sort(),Object.keys(zh.messages).sort());
 for(const key of Object.keys(zh.messages)){
  assert.doesNotMatch(key,/\p{Script=Han}/u,key);
  assert.match(key,/[A-Za-z]/,key);
  const placeholders=(text:string)=>[...text.matchAll(/\{\d+\}/g)].map(m=>m[0]).sort();
  assert.deepEqual(placeholders(key),placeholders(en.messages[key]),key);
  assert.deepEqual(placeholders(key),placeholders(zh.messages[key]),key);
 }
});

test('old Chinese-key packs and dynamic model labels resolve to the public English keys',()=>{
 const pack=parseLanguagePack({schemaVersion:1,id:'fr-FR',name:'French',nativeName:'Français',messages:{保存:'Ancien',Save:'Enregistrer','删除 {0}':'Supprimer {0}'}});
 assert.deepEqual(pack.messages,{Save:'Enregistrer','Delete {0}':'Supprimer {0}'});
 assert.equal(formatMessage('保存',pack.messages),'Enregistrer');
 assert.equal(formatMessage('删除 {0}',pack.messages,['test']),'Supprimer test');
 assert.notEqual(messageKey('正在保存…'),messageKey('保存中…'));
 const english=JSON.parse(readFileSync(new URL('../src/i18n/en-US.json',import.meta.url),'utf8'));
 assert.equal(formatMessage('执行流程',english.messages),'Flows');
 assert.equal(formatMessage('流程',english.messages),'Flows');
});

test('literal translation calls use registered English keys',()=>{
 const keys=languageTemplate().messages;
 function scan(directory:URL){for(const entry of readdirSync(directory,{withFileTypes:true})){
  const path=new URL(entry.name+(entry.isDirectory()?'/':''),directory);
  if(entry.isDirectory()){scan(path);continue;}if(!/\.tsx?$/.test(entry.name))continue;
  const source=readFileSync(path,'utf8'),file=ts.createSourceFile(path.pathname,source,ts.ScriptTarget.Latest,true,entry.name.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
  const names=new Set<string>();for(const node of file.statements)if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)&&(node.moduleSpecifier.text.includes('i18n')||path.pathname.includes('/i18n/')&&node.moduleSpecifier.text==='./index')){
   const bindings=node.importClause?.namedBindings;if(bindings&&ts.isNamedImports(bindings))for(const item of bindings.elements)if((item.propertyName?.text??item.name.text)==='t')names.add(item.name.text);
  }
  function visit(node:ts.Node){if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&names.has(node.expression.text)&&node.arguments[0]&&ts.isStringLiteralLike(node.arguments[0])){
   const key=node.arguments[0].text;assert.ok(Object.hasOwn(keys,key),`${path.pathname}: ${key}`);assert.doesNotMatch(key,/\p{Script=Han}/u);
  }ts.forEachChild(node,visit);}visit(file);
 }}scan(new URL('../src/',import.meta.url));
});
