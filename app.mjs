/** @file app.mjs @brief Browser interface. */
import {TYPES,openRaw,resolve,parseValue,modify} from './core.mjs';
const MAX_BYTES=8*1024*1024;
const PAGE_BYTES=512;
const PAGE_FIELDS=50;
const $=id=>document.getElementById(id);
let raw=null;
let fileName='raw.dat';
let mapping=null;
let fields=[];
let edits=new Map();
let page=0;
let busy=false;

/** @brief Display operation feedback.
 * @param [in] message Status message. @param [in] error Error state.
 */
function status(message,error=false) {
  $('status').textContent=message;
  $('status').classList.toggle('error',error);
}
/** @brief Execute one operation and report errors.
 * @param [in] action Operation.
 */
function run(action) {
  if (busy) return;
  busy=true;
  Promise.resolve().then(action).catch(error=>status(error.message,true)).finally(()=>{busy=false;});
}
/** @brief Confirm replacement of pending edits.
 * @retval true Continue. @retval false Cancel.
 */
function canReplace() {
  return edits.size===0||confirm('編集値を破棄して続行しますか？');
}
/** @brief Select one panel.
 * @param [in] name Panel identifier.
 */
function tab(name) {
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active=button.dataset.tab===name;
    button.setAttribute('aria-current',String(active));
    $(button.dataset.tab).hidden=!active;
  }
}
/** @brief Load and validate raw input.
 * @param [in] bytes Input bytes. @param [in] name File name. @param [in] format Data format.
 */
function load(bytes,name,format) {
  if (bytes.length>MAX_BYTES) { throw Error('上限は8 MiBです。'); }
  const documentData=openRaw(format,format==='json'?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes):bytes);
  if (!canReplace()) return;
  raw=documentData;
  fileName=name;
  mapping=null;
  fields=[];
  edits.clear();
  page=0;
  $('format').value=format;
  $('raw-info').textContent=name+' · '+bytes.length+' bytes · '+format;
  $('map-info').textContent='未適用';
  $('definition').value=JSON.stringify({version:1,format,fields:[]},null,2);
  renderInspect();
  renderModify();
  tab('inspect');
  status('RawDataを読み込みました。');
}
/** @brief Read a size-bounded local file.
 * @param [in] file File. @return Byte array.
 */
async function readFile(file) {
  if (file.size>MAX_BYTES) { throw Error('上限は8 MiBです。'); }
  return new Uint8Array(await file.arrayBuffer());
}
/** @brief Fetch HTTPS data without credentials.
 * @param [in] address Direct URL. @return Byte array.
 */
async function readUrl(address) {
  const url=new URL(address);
  if (url.protocol!=='https:'||url.username||url.password) { throw Error('認証情報なしのHTTPS URLのみ利用できます。'); }
  const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
  if (!response.ok||!response.body) { throw Error('取得失敗: '+response.status); }
  const reader=response.body.getReader();
  const chunks=[];
  let size=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.length;
      if (size>MAX_BYTES) { throw Error('上限は8 MiBです。'); }
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
  const bytes=new Uint8Array(size);
  let pos=0;
  for (const chunk of chunks) { bytes.set(chunk,pos);pos+=chunk.length; }
  return bytes;
}
/** @brief Append a text-only cell.
 * @param [in,out] row Table row. @param [in] value Cell content. @return Cell.
 */
function cell(row,value='') {
  const td=row.insertCell();
  td.textContent=String(value);
  return td;
}
/** @brief Append a mapping field to the draft.
 * @param [in] field Field definition.
 */
function addField(field) {
  const draft=JSON.parse($('definition').value);
  if (!Array.isArray(draft.fields)||draft.format!==raw.format) { throw Error('定義形式が一致しません。'); }
  if (draft.fields.some(f=>f.name===field.name)) { throw Error('同じ名前の項目が存在します。'); }
  draft.fields.push(field);
  $('definition').value=JSON.stringify(draft,null,2);
  tab('map');
  status('定義に追加しました。名前などを調整して適用してください。');
}
/** @brief Display original input, using bounded pages. */
function renderInspect() {
  const target=$('inspection');
  target.replaceChildren();
  $('binary-tools').hidden=raw?.format!=='binary';
  const binary=raw?.format==='binary';
  const size=binary?raw.data.length:raw?.tokens.size||0;
  const step=binary?PAGE_BYTES:PAGE_FIELDS;
  const pages=Math.max(1,Math.ceil(size/step));
  page=Math.max(0,Math.min(page,pages-1));
  $('page').textContent=(page+1)+' / '+pages;
  $('prev').disabled=page===0;
  $('next').disabled=page+1>=pages;
  if (!raw) return;
  if (binary) {
    const pre=document.createElement('pre');
    const lines=['Offset    00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F'];
    for (let start=page*step;start<Math.min(size,(page+1)*step);start+=16) {
      const bytes=raw.data.slice(start,Math.min(size,start+16));
      lines.push(start.toString(16).toUpperCase().padStart(8,'0')+'  '+Array.from(bytes,b=>b.toString(16).toUpperCase().padStart(2,'0')).join(' '));
    }
    pre.textContent=lines.join('\n');
    target.append(pre);
  } else {
    const table=document.createElement('table');
    const head=table.createTHead().insertRow();
    for (const label of ['Path','Type','Value','']) {
      const th=document.createElement('th');th.textContent=label;head.append(th);
    }
    const body=table.createTBody();
    for (const token of Array.from(raw.tokens.values()).slice(page*step,(page+1)*step)) {
      const row=body.insertRow();
      cell(row,JSON.stringify(token.path));cell(row,token.type);cell(row,token.raw);
      const button=document.createElement('button');
      button.type='button';
      button.className='icon-button';
      button.title='MappingDataに項目を追加';
      button.setAttribute('aria-label','MappingDataに項目を追加: '+JSON.stringify(token.path));
      button.append($('add-binary').querySelector('svg').cloneNode(true));
      button.addEventListener('click',()=>run(()=>addField({name:JSON.stringify(token.path),path:token.path,type:token.type})));
      cell(row).append(button);
    }
    target.append(table);
  }
}
/** @brief Apply the mapping draft transactionally. */
function apply() {
  if (!raw) { throw Error('RawDataを読み込んでください。'); }
  const draft=JSON.parse($('definition').value);
  const result=resolve(raw,draft);
  if (!canReplace()) return;
  mapping=draft;
  fields=result;
  edits.clear();
  $('map-info').textContent=fields.length+' fields · v'+mapping.version;
  renderModify();
  tab('modify');
  status('MappingDataを適用しました。');
}
/** @brief Summarize changes and disable invalid export. */
function summary() {
  let invalid=0;
  for (const [name,value] of edits) {
    try { parseValue(fields.find(f=>f.name===name),value,raw.format); } catch { invalid++; }
  }
  $('summary').textContent=fields.length+' 項目 / '+edits.size+' 変更 / '+invalid+' エラー';
  $('export').disabled=!mapping||invalid>0;
  $('reset').disabled=edits.size===0;
}
/** @brief Render the mapped value table. */
function renderModify() {
  const body=$('fields');
  body.replaceChildren();
  const query=$('search').value.toLowerCase();
  for (const f of fields) {
    const position=raw.format==='binary'?'0x'+f.offset.toString(16).toUpperCase()+(f.endian?' '+f.endian:''):JSON.stringify(f.path);
    if (!(f.name+' '+position).toLowerCase().includes(query)||$('changed').checked&&!edits.has(f.name)) continue;
    const row=body.insertRow();
    cell(row,f.name);cell(row,position);cell(row,f.type);cell(row,f.value);
    const input=document.createElement('input');
    const bool=f.type==='bool'||f.type==='boolean';
    input.type=bool?'checkbox':'text';
    input.disabled=f.readOnly;
    input.setAttribute('aria-label',f.name);
    const value=edits.has(f.name)?edits.get(f.name):f.value;
    if (bool) { input.checked=Boolean(value); } else { input.value=String(value); }
    cell(row).append(input);
    const state=cell(row);
    /** @brief Update this row's validation. */
    function refresh() {
      row.dataset.changed=String(edits.has(f.name));
      state.classList.remove('error');
      state.textContent=f.readOnly?'読取専用':edits.has(f.name)?'変更':'';
      if (edits.has(f.name)) {
        try { parseValue(f,edits.get(f.name),raw.format); } catch(error) { state.textContent=error.message;state.classList.add('error'); }
      }
    }
    input.addEventListener('input',()=>{
      const proposed=bool?input.checked:input.value;
      if (proposed===(bool?f.value:String(f.value))) { edits.delete(f.name); } else { edits.set(f.name,proposed); }
      refresh();
      summary();
    });
    refresh();
  }
  summary();
}
/** @brief Download an independent copy of data.
 * @param [in] data Bytes or text. @param [in] name File name.
 */
function download(data,name) {
  const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
  const anchor=document.createElement('a');
  anchor.href=url;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
for (const type of Object.keys(TYPES)) { $('type').add(new Option(type,type)); }
for (const button of document.querySelectorAll('[data-tab]')) { button.addEventListener('click',()=>tab(button.dataset.tab)); }
$('open-raw').addEventListener('click',()=>{if (!busy) { $('raw-file').click(); }});
$('open-map').addEventListener('click',()=>{if (!busy) { $('map-file').click(); }});
$('raw-file').addEventListener('change',event=>{
  const file=event.target.files[0];const format=$('format').value;event.target.value='';
  if (file) { run(async()=>load(await readFile(file),file.name,format)); }
});
$('drop').addEventListener('dragover',event=>event.preventDefault());
$('drop').addEventListener('drop',event=>{
  event.preventDefault();const file=event.dataTransfer.files[0];const format=$('format').value;
  if (file) { run(async()=>load(await readFile(file),file.name,format)); }
});
$('fetch').addEventListener('click',()=>run(async()=>{
  const format=$('format').value;
  load(await readUrl($('url').value),'remote.'+(format==='json'?'json':'dat'),format);
}));
$('paste-load').addEventListener('click',()=>run(()=>{
  const format=$('format').value;
  const text=$('paste').value;
  if (format==='json') {
    load(new TextEncoder().encode(text),'pasted.json',format);
  } else {
    const hex=text.replace(/\s/g,'');
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)||hex.length/2>MAX_BYTES) { throw Error('有効なHEXバイト列を入力してください。'); }
    load(Uint8Array.from(hex.match(/../g),part=>parseInt(part,16)),'pasted.dat',format);
  }
}));
$('map-file').addEventListener('change',event=>{
  const file=event.target.files[0];event.target.value='';
  if (file) {
    run(async()=>{const text=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(file));JSON.parse(text);$('definition').value=text;tab('map');status('定義を読み込みました。適用してください。');});
  }
});
$('save-map').addEventListener('click',()=>run(()=>{
  if (!raw) { throw Error('RawDataが必要です。'); }
  const draft=JSON.parse($('definition').value);resolve(raw,draft);download(JSON.stringify(draft,null,2)+'\n','mapping.json');status('MappingDataを出力しました。');
}));
$('apply').addEventListener('click',()=>run(apply));
$('add-binary').addEventListener('click',()=>run(()=>{
  const offset=Number($('offset').value);
  if ($('offset').value==='') { throw Error('Offsetを入力してください。'); }
  const field={name:'field_'+offset,offset,type:$('type').value,endian:$('endian').value};
  resolve(raw,{version:1,format:'binary',fields:[field]});addField(field);
}));
$('prev').addEventListener('click',()=>{page--;renderInspect();});
$('next').addEventListener('click',()=>{page++;renderInspect();});
$('search').addEventListener('input',renderModify);
$('changed').addEventListener('change',renderModify);
$('reset').addEventListener('click',()=>{if (canReplace()) { edits.clear();renderModify(); }});
$('export').addEventListener('click',()=>run(()=>{download(modify(raw,mapping,edits),'modified-'+fileName);status('編集済みコピーを出力しました。元ファイルは変更していません。');}));
$('sample').addEventListener('click',()=>run(()=>{
  if (!canReplace()) return;
  edits.clear();
  const format=$('format').value;
  if (format==='binary') {
    load(Uint8Array.of(100,0,232,3,0,0,1,5,255),'sample.dat',format);
    $('definition').value=JSON.stringify({version:1,format,fields:[{name:'HP',offset:0,type:'u16',endian:'le'},{name:'所持金',offset:2,type:'u32',endian:'le'},{name:'解放状態',offset:6,type:'bool'},{name:'レベル',offset:7,type:'u8'}]},null,2);
  } else {
    load(new TextEncoder().encode('{"player":{"hp":100,"name":"Alice","enabled":true},"other":42}\n'),'sample.json',format);
    $('definition').value=JSON.stringify({version:1,format,fields:[{name:'HP',path:['player','hp'],type:'number'},{name:'名前',path:['player','name'],type:'string'},{name:'有効',path:['player','enabled'],type:'boolean'}]},null,2);
  }
  apply();
}));
window.addEventListener('beforeunload',event=>{if(edits.size){event.preventDefault();event.returnValue='';}});
$('definition').value=JSON.stringify({version:1,format:'binary',fields:[]},null,2);
tab('inspect');renderInspect();renderModify();
