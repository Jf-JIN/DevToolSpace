// The host supplies this permission-checked bridge. No SDK script tag is needed.
const sdk = window.devtoolspace;
const command = document.getElementById('command');
const status = document.getElementById('status');
const buttons = [...document.querySelectorAll('button')];
// Optional API: older hosts keep the English UI. No permission is required.
const language=sdk.i18n?.createTranslator({messages:{'en-US':englishMessages,'zh-CN':chineseMessages}});
const t=key=>language?.t(key)??key;
let statusKey='Loading…';
function renderLanguage(){
  if(language){document.documentElement.lang=language.getResolvedLocale();document.documentElement.dir=language.getDirection();}
  document.querySelector('h2').textContent=t('Command Notes');
  document.querySelector('label').textContent=t('Command (review before running it yourself)');
  for(const [id,key] of [['copy','Copy'],['save','Save draft'],['window','Separate window']])document.getElementById(id).textContent=t(key);
  status.textContent=t(statusKey);
}
const stopLanguage=language?.subscribe(renderLanguage);renderLanguage();
window.addEventListener('pagehide',()=>{stopLanguage?.();language?.dispose();},{once:true});
async function action(work) {
  buttons.forEach(button => { button.disabled = true; });
  try { await work(); } catch (error) { statusKey=String(error.message||error);renderLanguage(); }
  finally { buttons.forEach(button => { button.disabled = false; }); }
}
try {
  const saved = await sdk.storage.get('command');
  if (typeof saved === 'string') command.value = saved;
  statusKey = 'Ready. Commands are never executed by this plugin.';
} catch (error) { statusKey=String(error.message||error); }
renderLanguage();
command.disabled = false;
buttons.forEach(button => { button.disabled = false; });
document.getElementById('copy').onclick = () => action(async () => { await sdk.ui.copyText(command.value); statusKey='Copied';renderLanguage(); });
document.getElementById('save').onclick = () => action(async () => { await sdk.storage.set('command', command.value);statusKey='Draft saved';renderLanguage(); });
document.getElementById('window').onclick = () => action(async () => { await sdk.ui.openWindow('main'); statusKey='Window opened';renderLanguage(); });
