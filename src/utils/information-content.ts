const escape=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
/** Small offline Markdown dialect. Raw HTML is supported through format: html. */
export function markdownContent(text:string):string {
  const inline=(text:string)=>escape(text).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*]+)\*/g,'<em>$1</em>').replace(/!\[([^\]]*)\]\(([^)]+)\)/g,'<img alt="$1" src="$2">').replace(/\[([^\]]+)\]\(([^)]+)\)/g,'<a href="$2">$1</a>');
  const blocks:string[]=[];let code:string[]|null=null,list=false;
  for(const line of text.replace(/\r\n/g,'\n').split('\n')){
    if(line.startsWith('```')){if(list){blocks.push('</ul>');list=false;}if(code){blocks.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);code=null;}else code=[];continue;}
    if(code){code.push(line);continue;}
    const item=/^\s*[-*+]\s+(.+)$/.exec(line);if(item){if(!list){blocks.push('<ul>');list=true;}blocks.push(`<li>${inline(item[1])}</li>`);continue;}
    if(list){blocks.push('</ul>');list=false;}
    const heading=/^(#{1,6})\s+(.+)$/.exec(line);if(heading)blocks.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
    else if(line.startsWith('> '))blocks.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
    else if(/^---+$/.test(line))blocks.push('<hr>');else if(line.trim())blocks.push(`<p>${inline(line)}</p>`);
  }
  if(list)blocks.push('</ul>');if(code)blocks.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);return blocks.join('\n');
}
/** JSON is content, never executable code. Allow presentation markup and safe links only. */
export function sanitizeInformation(html:string):string {
  const doc=new DOMParser().parseFromString(html,'text/html');
  const allowed=new Set('P DIV SPAN SECTION H1 H2 H3 H4 H5 H6 BR HR STRONG B EM I U S DEL SMALL MARK PRE CODE BLOCKQUOTE UL OL LI DL DT DD TABLE THEAD TBODY TR TH TD A IMG DETAILS SUMMARY'.split(' '));
  const url=(value:string,image:boolean)=>{if(/[\u0000-\u0020]/.test(value))return false;return /^(https?:\/\/|\/[^/]|\.\.?\/|#)/i.test(value)||(image&&/^data:image\/(png|jpeg|gif|webp);base64,/i.test(value));};
  for(const node of Array.from(doc.body.querySelectorAll('*'))){
    if(!allowed.has(node.tagName)){node.remove();continue;}
    for(const attr of Array.from(node.attributes)){
      const key=attr.name.toLowerCase(),value=attr.value;
      if(['title','alt'].includes(key))continue;
      if(['width','height','colspan','rowspan'].includes(key)&&/^\d{1,4}$/.test(value))continue;
      if(key==='href'&&node.tagName==='A'&&url(value,false))continue;
      if(key==='src'&&node.tagName==='IMG'&&url(value,true))continue;
      node.removeAttribute(attr.name);
    }
    if(node.tagName==='A'){node.setAttribute('rel','noopener noreferrer');node.setAttribute('target','_blank');}
  }
  return doc.body.innerHTML;
}
