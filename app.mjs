/** @file app.mjs @brief Three-workspace browser interface. */
import {TYPES,openRaw,resolve,validateDefinition,inspectDefinition,formatValue,editingRadix,normalizeRadixInput,parseOffset,parseValue,modify} from './core.mjs';
import {createSample} from './samples.mjs';
import {createHistory,recordEdit,stepHistory,compareRaw,createMapPersistence,isMapUnsaved,markMapSaved,markMapApplied} from './workspace.mjs';

const MAX_BYTES = 8*1024*1024;
const PAGE_BYTES = 512;
const PAGE_FIELDS = 50;
const JSON_TYPES = ['string','number','boolean','null'];
const $ = id=>document.getElementById(id);
let raw=null,rawName='',rawSize=0,activeMap=null,mapName='',draft=null,fields=[],mapError='';
let history=createHistory(),comparison=null,compareName='',page=0,diffPage=0;
let sortKey='',ascending=true,jsonMode=false,busy=false,dirtyMap=false;
const collapsed=new Set();
let persistence=createMapPersistence(),rawExported='',previewSelection=null;
let mapUndo=[],mapRedo=[];
const MAX_MAP_HISTORY=30;
const MAX_MAP_HISTORY_CHARS=8*1024*1024;
let selectedMapIndex=-1,statusTimer=null;

/** @brief Display feedback.
 * @param [in] message Status text. @param [in] error Error state.
 */
function status(message,error=false) {
  $('status').textContent=message;
  $('status').classList.toggle('error',error);
  $('status-wrap').dataset.state=error?'error':'info';
  $('status-wrap').hidden=false;
  clearTimeout(statusTimer);
  if (!error) {
    statusTimer=setTimeout(()=>{$('status-wrap').hidden=true;},4500);
  }
}
/** @brief Run a user operation and surface failures.
 * @param [in] action User operation.
 */
function run(action) {
  if (busy) return;
  busy=true;
  Promise.resolve().then(action).catch(error=>status(error.message,true)).finally(()=>{busy=false;});
}
/** @brief Switch workspace without changing data.
 * @param [in] name Workspace.
 */
function tab(name) {
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active=button.dataset.tab===name;
    button.setAttribute('aria-current',String(active));
    $(button.dataset.tab).hidden=!active;
  }
  for (const menu of document.querySelectorAll('.operation-menu')) { menu.open=false; }
}
/** @brief Serialize a Map for comparison.
 * @param [in] value Definition or null.
 * @return Signature or null.
 */
function signature(value) {
  return value===null?null:JSON.stringify(value);
}
/** @brief Obtain the draft signature.
 * @return Signature or null if absent or invalid.
 */
function draftSignature() {
  try { return signature(getDraft()); } catch { return null; }
}
/** @brief Check unexported Map changes.
 * @retval true Unsaved. @retval false Saved.
 */
function unsavedMap() {
  return isMapUnsaved(persistence,signature(activeMap),draftSignature(),!!draft||jsonMode);
}
/** @brief Serialize current Raw edits.
 * @return Edit signature.
 */
function rawSignature() {
  return JSON.stringify([...history.edits].sort(([a],[b])=>a.localeCompare(b)));
}
/** @brief Check unexported Raw changes.
 * @retval true Unsaved. @retval false Saved.
 */
function unsavedRaw() {
  return history.edits.size>0&&rawSignature()!==rawExported;
}
/** @brief Display unsaved navigation indicators. */
function updateIndicators() {
  for (const button of document.querySelectorAll('[data-tab]')) {
    const name=button.dataset.tab;
    const dirty=name==='raw'?unsavedRaw():name==='map'?unsavedMap():false;
    button.classList.toggle('tab-dirty',dirty);
    button.setAttribute('aria-label',(name==='raw'?'Raw':name==='map'?'Map':'Setup')+(dirty?'（未出力の変更あり）':''));
  }
}
/** @brief Check whether existing edits may be replaced.
 * @retval true Continue. @retval false Cancel.
 */
function confirmRaw() {
  return !unsavedRaw()||confirm('未出力のRaw編集を破棄しますか？');
}
/** @brief Check whether a Map draft may be replaced.
 * @retval true Continue. @retval false Cancel.
 */
function confirmMap() {
  return !unsavedMap()||confirm('未出力のMap編集を破棄しますか？');
}
/** @brief Resolve current registrations without destroying either input. */
function reconcile() {
  fields=[];
  mapError='';
  if (raw&&activeMap) {
    try {
      fields=resolve(raw,activeMap);
    } catch(error) {
      mapError=error.message;
    }
  }
  $('raw-info').dataset.state=raw?'loaded':'unloaded';
  $('raw-info').textContent=raw?'LOADED · '+rawName+' · '+raw.format+' · '+rawSize+' bytes':'UNLOADED · 未登録';
  $('map-info').dataset.state=mapError?'mismatch':activeMap?'loaded':'unloaded';
  $('map-info').textContent=activeMap?(mapError?'MISMATCH · ':'LOADED · ')+mapName+' · '+activeMap.format+' · '+activeMap.fields.length+' fields'+(mapError?' · 不一致':''):'UNLOADED · 未登録';
  $('raw-title').textContent=raw?'Raw · '+rawName:'Raw';
  $('map-title').textContent=activeMap?'Map · '+mapName:'Map';
  $('start').disabled=!raw||!activeMap||!!mapError;
  renderRaw();
  renderInspect();
  renderDiff();
  renderMap();
}
/** @brief Install a validated Raw while preserving Map.
 * @param [in] data Parsed Raw. @param [in] name File name. @param [in] size Byte size.
 */
function installRaw(data,name,size) {
  raw=data;
  rawName=name;
  rawSize=size;
  history=createHistory();
  rawExported='';
  previewSelection=null;
  comparison=null;
  compareName='';
  page=0;
  diffPage=0;
  $('format').value=raw.format;
  if (!draft&&!activeMap) {
    draft={version:1,format:raw.format,fields:[]};
    markMapSaved(persistence,signature(draft),null);
    syncDraft();
    renderMap();
  }
  reconcile();
  status(mapError?'Rawを登録しました。Mapとの適合性を確認してください: '+mapError:'Rawを登録しました。',!!mapError);
}
/** @brief Install a structurally valid Map, with or without Raw.
 * @param [in] definition Map. @param [in] name File name.
 */
function installMap(definition,name,imported=true) {
  const previous=signature(activeMap),next=signature(definition);
  if (imported) {
    persistence=createMapPersistence();
    markMapSaved(persistence,next,next);
    mapUndo=[];mapRedo=[];selectedMapIndex=-1;
  } else {
    markMapApplied(persistence,next,previous);
  }
  activeMap=structuredClone(definition);
  draft=structuredClone(definition);
  mapName=name;
  dirtyMap=false;
  if (imported||previous!==next) {
    history=createHistory();rawExported='';
  }
  collapsed.clear();
  if (!raw) {
    $('format').value=definition.format;
  }
  syncDraft();
  renderMap();
  reconcile();
  status(mapError?'Mapを登録しました。Rawとの適合性を確認してください: '+mapError:'Mapを登録しました。',!!mapError);
}
/** @brief Convert bytes into an original Raw document.
 * @param [in] bytes File bytes. @param [in] format Format.
 * @return Parsed Raw.
 */
function decodeRaw(bytes,format) {
  if (bytes.length>MAX_BYTES) {
    throw Error('上限は8 MiBです。');
  }
  return openRaw(format,format==='json'?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes):bytes);
}
/** @brief Read a bounded file.
 * @param [in] file Input file. @return Byte array.
 */
async function readFile(file) {
  if (file.size>MAX_BYTES) {
    throw Error('上限は8 MiBです。');
  }
  return new Uint8Array(await file.arrayBuffer());
}
/** @brief Fetch a direct HTTPS resource without credentials.
 * @param [in] address HTTPS URL. @return Byte array.
 */
async function readUrl(address) {
  const url=new URL(address);
  if (url.protocol!=='https:'||url.username||url.password) {
    throw Error('認証情報なしのHTTPS URLのみ利用できます。');
  }
  const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
  if (!response.ok||!response.body) {
    throw Error('取得失敗: '+response.status);
  }
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.length;
      if (size>MAX_BYTES) {
        throw Error('上限は8 MiBです。');
      }
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
  const bytes=new Uint8Array(size);
  let pos=0;
  for (const chunk of chunks) {
    bytes.set(chunk,pos);
    pos+=chunk.length;
  }
  return bytes;
}
/** @brief Load Raw bytes without losing incompatible Map.
 * @param [in] bytes File bytes. @param [in] name File name. @param [in] format Format.
 */
function loadRaw(bytes,name,format) {
  const data=decodeRaw(bytes,format);
  if (!confirmRaw()) return;
  installRaw(data,name,bytes.length);
}
/** @brief Download a separate copy.
 * @param [in] data Content. @param [in] name File name.
 */
function download(data,name) {
  const url=URL.createObjectURL(new Blob([data],{type:name.endsWith('.json')?'application/json':'application/octet-stream'}));
  const anchor=document.createElement('a');
  anchor.href=url;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
/** @brief Add a plain-text table cell.
 * @param [in,out] row Table row. @param [in] value Cell value. @return Cell.
 */
function cell(row,value='') {
  const td=row.insertCell();
  td.textContent=String(value);
  return td;
}
/** @brief Create an accessible icon button.
 * @param [in] source Existing icon button ID. @param [in] label Accessible name. @param [in] action Click action.
 * @return Button.
 */
function iconButton(source,label,action) {
  const button=document.createElement('button');
  button.type='button';button.className='icon-button';button.title=label;button.setAttribute('aria-label',label);
  button.append($(source).querySelector('svg').cloneNode(true));
  button.addEventListener('click',action);
  return button;
}
/** @brief Construct an input or select.
 * @param [in] type Control type. @param [in] value Initial value. @param [in] label Accessible name.
 * @param [in] choices Select choices. @return Control.
 */
function control(type,value,label,choices=[]) {
  const input=document.createElement(type==='select'?'select':type==='textarea'?'textarea':'input');
  if (type==='select') {
    for (const [key,text] of choices) {
      input.add(new Option(text,key));
    }
  } else if (type==='textarea') {
    input.rows=2;
  } else {
    input.type=type;
  }
  if (type==='checkbox') {
    input.checked=Boolean(value);
  } else {
    input.value=String(value??'');
  }
  input.setAttribute('aria-label',label);
  return input;
}
/** @brief Serialize the table draft into the JSON editor. */
function syncDraft() {
  $('definition').value=draft?JSON.stringify(draft,null,2):'';
}
/** @brief Obtain the draft without mutating the applied Map.
 * @return Draft definition.
 */
function getDraft() {
  if (jsonMode) return JSON.parse($('definition').value);
  if (!draft) {
    throw Error('Mapを登録または作成してください。');
  }
  return structuredClone(draft);
}
/** @brief Show draft state and available actions. */
function mapState() {
  let parsed=null,report=null,error='';
  if (draft||jsonMode) {
    try { parsed=getDraft();report=inspectDefinition(parsed,raw);error=report.error; } catch(e) { error=e.message; }
  }
  dirtyMap=(!!draft||jsonMode)&&draftSignature()!==signature(activeMap);
  const warning=error||report?.rawError||mapError;
  $('map-state').textContent=(parsed?.format||draft?.format||'未登録')+(dirtyMap?' · 未適用':'')+(unsavedMap()?' · 未出力':'')+(warning?' · '+warning:'');
  $('map-state').classList.toggle('error',!!warning);
  $('add-field').disabled=!draft||jsonMode;
  $('apply').disabled=!parsed||!!error||!!report?.rawError;
  $('save-map').disabled=!parsed||!!error;
  $('toggle-editor').disabled=!draft&&!jsonMode;
  $('map-undo').disabled=!mapUndo.length;
  $('map-redo').disabled=!mapRedo.length;
  $('clear-raw').disabled=!raw;
  $('clear-map').disabled=!activeMap&&!draft;
  if (!jsonMode) {
    for (const row of Array.from($('map-fields').rows)) {
      if (row.dataset.mapIndex===undefined) continue;
      const i=Number(row.dataset.mapIndex);
      const message=report?.errors.get(i)||report?.compatibility.get(i)||'';
      row.dataset.invalid=String(!!message);
      const label=row.querySelector('.map-name');
      const note=row.querySelector('.map-row-error');
      if (label) { label.textContent=String(draft.fields[i].name||'（名称未設定）'); }
      if (note) { note.textContent=message; }
      row.cells[1].textContent=mapPosition(draft.fields[i]);
      row.cells[2].textContent=draft.fields[i].type;
    }
  }
  updateIndicators();
}
/** @brief Store a bounded Map undo snapshot. */
function rememberMap() {
  mapUndo.push({draft:structuredClone(draft),jsonMode,text:$('definition').value});
  mapRedo=[];
  while (mapUndo.length>MAX_MAP_HISTORY||mapUndo.length>1&&mapUndo.reduce((n,s)=>n+s.text.length,0)>MAX_MAP_HISTORY_CHARS) {
    mapUndo.shift();
  }
}
/** @brief Restore an editor snapshot.
 * @param [in] direction Undo or redo.
 */
function stepMap(direction) {
  const from=direction==='undo'?mapUndo:mapRedo,to=direction==='undo'?mapRedo:mapUndo;
  const snapshot=from.pop();
  if (!snapshot) return;
  to.push({draft:structuredClone(draft),jsonMode,text:$('definition').value});
  draft=snapshot.draft;jsonMode=snapshot.jsonMode;
  $('definition').value=snapshot.text;
  selectedMapIndex=-1;
  renderMap();
}
/** @brief Update a field in the draft and preserve other properties.
 * @param [in,out] field Draft field. @param [in] key Property. @param [in] value New value.
 */
function setField(field,key,value) {
  if (value===undefined) {
    delete field[key];
  } else {
    field[key]=value;
  }
  dirtyMap=true;
  syncDraft();
  mapState();
}
/** @brief Render the editable Map table.
 * @note Invalid intermediate values are retained and rejected by apply/save.
 */
function renderMap() {
  $('map-table').hidden=jsonMode;
  $('definition').hidden=!jsonMode;
  $('toggle-editor').querySelector('span').textContent=jsonMode?'表形式編集':'JSON直接編集';
  $('toggle-editor').title=jsonMode?'表形式編集に切り替える':'JSON直接編集に切り替える';
  $('toggle-editor').setAttribute('aria-label',$('toggle-editor').title);
  const body=$('map-fields');
  body.replaceChildren();
  if (!draft||jsonMode) { mapState();return; }
  const binary=draft.format==='binary';
  for (const [index,field] of draft.fields.entries()) {
    const row=body.insertRow();
    row.dataset.mapIndex=String(index);
    const nameCell=cell(row);
    const name=document.createElement('div');name.className='map-name';nameCell.append(name);
    const note=document.createElement('small');note.className='map-row-error';nameCell.append(note);
    cell(row,mapPosition(field));cell(row,field.type);
    const actions=cell(row);actions.className='map-list-action';
    const edit=iconButton('map-undo','項目の詳細設定',()=>{
      selectedMapIndex=selectedMapIndex===index?-1:index;
      renderMap();
      const detail=$('map-fields').querySelector('.map-detail');
      if (detail) { detail.querySelector('input')?.focus(); }
    });
    edit.querySelector('use').setAttribute('href','#icon-edit');
    edit.setAttribute('aria-expanded',String(selectedMapIndex===index));
    actions.append(edit);
    if (selectedMapIndex!==index) continue;
    const detailRow=body.insertRow();
    const detailCell=cell(detailRow);detailCell.colSpan=4;detailCell.className='map-detail';
    const grid=document.createElement('div');grid.className='detail-grid';detailCell.append(grid);
    const label='項目 '+(index+1)+' ';
    /** @brief Append a labeled field editor.
     * @param [in] key Property. @param [in] type Control type. @param [in] value Initial value.
     * @param [in] options Choices. @param [in] parse Converter. @param [in] caption Label. @return Control.
     */
    function add(key,type,value,options=[],parse=v=>v,caption=key) {
      const input=control(type,value,label+caption,options);
      const wrapper=document.createElement('label');wrapper.className='detail-field';
      if (key==='name'||key==='path'||key==='enum') { wrapper.classList.add('wide'); }
      const title=document.createElement('span');title.textContent=caption;
      wrapper.append(title,input);grid.append(wrapper);
      let recorded=false;
      input.addEventListener('focus',()=>{recorded=false;});
      input.addEventListener(type==='select'||type==='checkbox'?'change':'input',()=>{
        if (!recorded||type==='select'||type==='checkbox') { rememberMap();recorded=true; }
        setField(field,key,parse(type==='checkbox'?input.checked:input.value));
        if (key==='type') {
          const numeric=binary?['u8','i8','u16','i16','u32','i32'].includes(field.type):field.type==='number';
          if (!numeric) { delete field.display;delete field.enum; }
          if (binary&&TYPES[field.type]?.[1]>1) { field.endian=field.endian||'le'; }
          else { delete field.endian; }
          syncDraft();renderMap();
        }
      });
      return input;
    }
    add('name','text',field.name,[],v=>v,'Name');
    if (binary) {
      add('offset','text',field.offset,[],v=>Number.isSafeInteger(parseOffset(v))?parseOffset(v):v,'Offset (DEC / HEX)');
    } else {
      add('path','text',Array.isArray(field.path)?JSON.stringify(field.path):field.path,[],v=>{try{return JSON.parse(v);}catch{return v;}},'Path (JSON)');
    }
    const types=binary?Object.keys(TYPES):JSON_TYPES;
    add('type','select',field.type,types.map(t=>[t,t]),v=>v,'Type');
    if (binary&&TYPES[field.type]?.[1]>1) {
      add('endian','select',field.endian??'',[['','—'],['le','Little'],['be','Big']],v=>v||undefined,'Endian');
    }
    add('group','text',field.group,[],v=>v||undefined,'Group');
    const numeric=binary?['u8','i8','u16','i16','u32','i32'].includes(field.type):field.type==='number';
    if (numeric) {
      add('display','select',field.display||'dec',[['dec','DEC'],['hex','HEX'],['bin','BIN']],v=>v==='dec'?undefined:v,'編集基数');
      add('enum','textarea',field.enum===undefined?'':typeof field.enum==='string'?field.enum:JSON.stringify(field.enum),[],v=>{if(!v.trim())return undefined;try{return JSON.parse(v);}catch{return v;}},'Enum (JSON)');
    }
    add('readOnly','checkbox',field.readOnly,[],v=>v||undefined,'読取専用');
    const tools=document.createElement('div');tools.className='bar detail-actions';detailCell.append(tools);
    const locate=iconButton('jump-offset','Raw Previewの対応位置へ移動',()=>run(()=>jumpToField(field)));
    locate.disabled=!raw||raw.format!==draft.format;tools.append(locate);
    for (const [delta,source,label] of [[-1,'prev','項目を上へ'],[1,'next','項目を下へ']]) {
      const move=iconButton(source,label,()=>{
        if (index+delta<0||index+delta>=draft.fields.length) return;
        rememberMap();
        [draft.fields[index],draft.fields[index+delta]]=[draft.fields[index+delta],draft.fields[index]];
        selectedMapIndex=index+delta;syncDraft();renderMap();
      });
      move.querySelector('use').setAttribute('href',delta<0?'#icon-up':'#icon-down');
      move.disabled=index+delta<0||index+delta>=draft.fields.length;tools.append(move);
    }
    const remove=iconButton('reset','項目を削除',()=>{
      rememberMap();draft.fields.splice(index,1);selectedMapIndex=-1;syncDraft();renderMap();
    });
    remove.querySelector('use').setAttribute('href','#icon-trash');tools.append(remove);
  }
  mapState();
}
/** @brief Display a draft position.
 * @param [in] field Draft field.
 * @return Position label.
 */
function mapPosition(field) {
  if (draft.format==='binary') return Number.isSafeInteger(field.offset)?'0x'+field.offset.toString(16).toUpperCase():String(field.offset??'');
  return Array.isArray(field.path)?JSON.stringify(field.path):String(field.path??'');
}
/** @brief Append a field to the Map draft.
 * @param [in] field Proposed field.
 */
function appendField(field) {
  if (jsonMode) {
    const parsed=getDraft();
    validateDefinition(parsed);
    draft=parsed;
    jsonMode=false;
  }
  if (!draft) {
    draft={version:1,format:raw?.format||$('format').value,fields:[]};
  }
  if (draft.fields.length>=1000) {
    throw Error('Mapは最大1000項目です。');
  }
  if (raw&&draft.format!==raw.format) {
    throw Error('RawとMapの形式が異なります。');
  }
  rememberMap();
  const base=field.name;
  let suffix=2;
  while (draft.fields.some(f=>f.name===field.name)) {
    field.name=base+' '+suffix++;
  }
  draft.fields.push(field);
  selectedMapIndex=draft.fields.length-1;
  dirtyMap=true;syncDraft();renderMap();tab('map');
}
/** @brief Format a field location.
 * @param [in] field Resolved field. @return Address or path.
 */
function position(field) {
  return raw.format==='binary'?'0x'+field.offset.toString(16).toUpperCase()+(field.endian?' '+field.endian:''):JSON.stringify(field.path);
}
/** @brief Choose the current numeric representation.
 * @param [in] field Resolved field. @return Display identifier.
 */
function representation(field) {
  const value=$('representation').value;
  const requested=value==='map'?field.display||'dec':value;
  const saved=history.edits.get(field.name);
  if (field.type==='number'&&saved!==undefined) {
    try { return editingRadix({...field,value:parseValue(field,saved,raw.format)},requested); } catch {}
  }
  return editingRadix(field,requested);
}
/** @brief Validate pending Raw changes and update toolbar. */
function summary() {
  let invalid=0;
  for (const [name,value] of history.edits) {
    try { parseValue(fields.find(f=>f.name===name),value,raw.format); } catch { invalid++; }
  }
  const ready=raw&&activeMap&&!mapError;
  $('summary').textContent=mapError?'RawとMapが適合しません: '+mapError:!ready?'SetupでRawとMapを登録してください。':fields.length+' 項目 / '+history.edits.size+' 変更 / '+invalid+' エラー';
  $('summary').classList.toggle('error',!!mapError||invalid>0);
  $('export').disabled=!ready||invalid>0;
  $('undo').disabled=!history.undo.length;
  $('redo').disabled=!history.redo.length;
  $('reset').disabled=!history.edits.size;
  updateIndicators();
}
/** @brief Render filtered, sorted and grouped mapped fields. */
function renderRaw() {
  const body=$('fields');body.replaceChildren();
  const query=$('search').value.toLowerCase();
  const groups=new Map();
  for (const f of fields) {
    if (!(f.name+' '+position(f)+' '+(f.group||'')).toLowerCase().includes(query)||$('changed').checked&&!history.edits.has(f.name)) continue;
    const group=f.group||'';
    if (!groups.has(group)) {
      groups.set(group,[]);
    }
    groups.get(group).push(f);
  }
  for (const [group,items] of groups) {
    if (sortKey) {
      items.sort((a,b)=>{
        const x=sortKey==='position'?(raw.format==='binary'?a.offset:position(a)):a[sortKey];
        const y=sortKey==='position'?(raw.format==='binary'?b.offset:position(b)):b[sortKey];
        return (typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),undefined,{numeric:true}))*(ascending?1:-1);
      });
    }
    if (group||groups.size>1) {
      const row=body.insertRow();row.className='group-row';
      const th=document.createElement('th');th.colSpan=2;row.append(th);
      const button=document.createElement('button');button.type='button';button.textContent=(collapsed.has(group)?'▸ ':'▾ ')+(group||'その他')+' ('+items.length+')';
      button.setAttribute('aria-expanded',String(!collapsed.has(group)));
      button.addEventListener('click',()=>{if(collapsed.has(group)){collapsed.delete(group);}else{collapsed.add(group);}renderRaw();});
      th.append(button);
      if (collapsed.has(group)&&!query&&!$('changed').checked) continue;
    }
    for (const f of items) {
      const row=body.insertRow();
      const rep=representation(f);
      const original=f.readOnly&&raw.format==='json'&&f.type==='number'?raw.tokens.get(JSON.stringify(f.path)).raw:formatValue(f.value,rep);
      const originalLabel=f.enum&&Object.hasOwn(f.enum,String(f.value))?f.enum[String(f.value)]+' ('+original+')':original;
      const nameCell=cell(row,f.name);
      nameCell.className='raw-name';
      const meta=document.createElement('small');meta.className='raw-meta';meta.textContent=position(f)+' · '+f.type;
      meta.hidden=!$('raw-details').checked;nameCell.append(meta);
      const oldValue=document.createElement('small');oldValue.className='raw-original';nameCell.append(oldValue);
      const bool=f.type==='bool'||f.type==='boolean';
      const saved=history.edits.get(f.name);
      let input;
      if (f.enum) {
        const options=Object.entries(f.enum).map(([key,label])=>[key,label+' ('+formatValue(Number(key),rep)+')']);
        const current=String(f.value);
        if (!Object.hasOwn(f.enum,current)) {
          options.unshift([current,'未定義 ('+original+')']);
        }
        input=control('select',saved??current,f.name,options);
      } else {
        let value=saved??(bool?f.value:original);
        if (saved!==undefined&&!bool&&f.type!=='string') {
          try { value=formatValue(parseValue(f,saved,raw.format),rep); } catch {}
        }
        input=control(bool?'checkbox':f.type==='string'?'textarea':'text',value,f.name);
      }
      input.disabled=f.readOnly;
      const valueCell=cell(row);valueCell.className='raw-value';
      valueCell.append(input);
      if (!bool&&!f.enum&&f.type!=='string'&&!f.readOnly) {
        input.inputMode=rep==='dec'?'decimal':'text';
        const base=document.createElement('small');base.className='radix-label';base.textContent=rep.toUpperCase();valueCell.append(base);
      }
      const state=document.createElement('small');state.className='raw-state';valueCell.append(state);
      /** @brief Refresh validation and dirty state of this row. */
      function refresh() {
        row.dataset.changed=String(history.edits.has(f.name));
        oldValue.textContent=history.edits.has(f.name)?'元の値: '+originalLabel:'';
        state.classList.remove('error');
        state.textContent=f.readOnly?'読取専用':history.edits.has(f.name)?'変更':'';
        if (history.edits.has(f.name)) {
          try { parseValue(f,history.edits.get(f.name),raw.format); }
          catch(error) { state.textContent=error.message;state.classList.add('error'); }
        }
      }
      input.addEventListener('change',()=>{
        let proposed=bool?input.checked:input.value;
        const numeric=!bool&&!f.enum&&f.type!=='string';
        if (numeric) { proposed=normalizeRadixInput(proposed,rep); }
        let unchanged=proposed===(bool?f.value:f.enum?String(f.value):original);
        if (!unchanged) {
          try {
            const parsed=parseValue(f,proposed,raw.format);
            unchanged=Object.is(parsed,f.value);
            if (numeric) { proposed=formatValue(parsed,'dec'); }
          } catch {}
        }
        recordEdit(history,f.name,unchanged?undefined:proposed);
        if (numeric) {
          try { input.value=formatValue(unchanged?f.value:parseValue(f,proposed,raw.format),rep); } catch {}
        }
        if ($('changed').checked&&!history.edits.has(f.name)) { renderRaw(); }
        else { refresh();summary(); }
      });
      refresh();
    }
  }
  summary();
}
/** @brief Locate a mapping field in Raw.
 * @param [in] field Draft mapping field.
 */
function jumpToField(field) {
  if (!raw||draft.format!==raw.format) { throw Error('対応するRawがありません。'); }
  resolve(raw,{version:1,format:raw.format,fields:[field]});
  if (raw.format==='binary') {
    previewSelection={offset:field.offset,length:TYPES[field.type][1]};
    page=Math.floor(field.offset/PAGE_BYTES);
    $('offset').value=String(field.offset);
  } else {
    const key=JSON.stringify(field.path);
    previewSelection={key};
    page=Math.floor([...raw.tokens.keys()].indexOf(key)/PAGE_FIELDS);
  }
  $('preview').open=true;
  renderInspect();
  $('inspection').scrollIntoView({block:'nearest'});
}
/** @brief Render original data in bounded pages. */
function renderInspect() {
  const target=$('inspection');target.replaceChildren();
  const binary=raw?.format==='binary';
  $('binary-tools').hidden=!binary;
  const size=binary?raw.data.length:raw?.tokens.size||0;
  const step=binary?PAGE_BYTES:PAGE_FIELDS;
  const pages=Math.max(1,Math.ceil(size/step));
  page=Math.max(0,Math.min(page,pages-1));
  $('page').textContent=(page+1)+' / '+pages;
  $('prev').disabled=page===0;$('next').disabled=page+1>=pages;
  if (!raw) {target.textContent='Raw未登録';return;}
  if (binary) {
    const pre=document.createElement('pre');
    pre.append(document.createTextNode('Offset    00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F  ASCII\n'));
    for (let start=page*step;start<Math.min(size,(page+1)*step);start+=16) {
      const bytes=raw.data.slice(start,Math.min(start+16,size));
      pre.append(document.createTextNode(start.toString(16).toUpperCase().padStart(8,'0')+'  '));
      for (const [i,byte] of bytes.entries()) {
        const text=byte.toString(16).toUpperCase().padStart(2,'0');
        if (previewSelection&&start+i>=previewSelection.offset&&start+i<previewSelection.offset+previewSelection.length) {
          const mark=document.createElement('mark');mark.textContent=text;pre.append(mark);
        } else {
          pre.append(document.createTextNode(text));
        }
        pre.append(document.createTextNode(' '));
      }
      const ascii=Array.from(bytes,b=>b>=32&&b<=126?String.fromCharCode(b):'.').join('');
      pre.append(document.createTextNode(' '.repeat((16-bytes.length)*3)+' '+ascii+'\n'));
    }
    target.append(pre);
  } else {
    const table=document.createElement('table'),body=table.createTBody();
    const head=table.createTHead().insertRow();
    for (const label of ['Path','Type','Value','']) {
      const th=document.createElement('th');th.textContent=label;head.append(th);
    }
    for (const token of Array.from(raw.tokens.values()).slice(page*step,(page+1)*step)) {
      const row=body.insertRow();
      if (previewSelection?.key===JSON.stringify(token.path)) { row.className='preview-selected'; }
      cell(row,JSON.stringify(token.path));cell(row,token.type);cell(row,token.raw);
      cell(row).append(iconButton('add-field','Mapへ追加: '+JSON.stringify(token.path),()=>run(()=>appendField({name:JSON.stringify(token.path),path:token.path,type:token.type}))));
    }
    target.append(table);
  }
}
/** @brief Render the current page of Raw differences. */
function renderDiff() {
  const body=$('differences');body.replaceChildren();
  $('open-compare').disabled=!raw;
  $('clear-compare').disabled=!comparison;
  $('diff-prev').disabled=true;$('diff-next').disabled=true;
  $('diff-page').textContent='—';
  $('compare-info').textContent=comparison?compareName:'比較ファイル未登録';
  if (!raw||!comparison) return;
  let result=compareRaw(raw,comparison,diffPage,PAGE_FIELDS);
  const pages=Math.max(1,Math.ceil(result.count/PAGE_FIELDS));
  if (diffPage>=pages) {
    diffPage=pages-1;result=compareRaw(raw,comparison,diffPage,PAGE_FIELDS);
  }
  $('diff-page').textContent=(diffPage+1)+' / '+pages+' · '+result.count+' differences';
  $('diff-prev').disabled=diffPage===0;$('diff-next').disabled=diffPage+1>=pages;
  const binary=raw.format==='binary';
  for (const entry of result.rows) {
    const row=body.insertRow();
    cell(row,binary?'0x'+entry.location.toString(16).toUpperCase():entry.location);
    cell(row,entry.before===undefined?'—':binary?formatValue(entry.before,'hex'):entry.before);
    cell(row,entry.after===undefined?'—':binary?formatValue(entry.after,'hex'):entry.after);
    const action=cell(row);
    if (entry.before!==undefined&&(binary||entry.token)) {
      action.append(iconButton('add-field','差分位置をMapに追加',()=>run(()=>appendField(binary?{name:'field_'+entry.location,offset:entry.location,type:'u8'}:{name:entry.location,path:entry.token.path,type:entry.token.type}))));
    }
  }
}

for (const type of Object.keys(TYPES)) { $('type').add(new Option(type,type)); }
for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click',()=>tab(button.dataset.tab));
}
for (const [button,file] of [['open-raw','raw-file'],['open-map','map-file'],['open-compare','compare-file']]) {
  $(button).addEventListener('click',()=>{if(!busy){$(file).click();}});
}
$('raw-file').addEventListener('change',event=>{
  const file=event.target.files[0],format=$('format').value;event.target.value='';
  if (file) {run(async()=>loadRaw(await readFile(file),file.name,format));}
});
$('drop').addEventListener('dragover',event=>event.preventDefault());
$('drop').addEventListener('drop',event=>{
  event.preventDefault();const file=event.dataTransfer.files[0],format=$('format').value;
  if (file) {run(async()=>loadRaw(await readFile(file),file.name,format));}
});
$('fetch').addEventListener('click',()=>run(async()=>{
  const format=$('format').value;
  loadRaw(await readUrl($('url').value),'remote.'+(format==='json'?'json':'dat'),format);
}));
$('paste-load').addEventListener('click',()=>run(()=>{
  const format=$('format').value,text=$('paste').value;
  if (format==='json') {
    loadRaw(new TextEncoder().encode(text),'pasted.json',format);
  } else {
    const hex=text.replace(/\s/g,'');
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)||hex.length/2>MAX_BYTES) {
      throw Error('有効なHEXバイト列を入力してください。');
    }
    loadRaw(Uint8Array.from(hex.match(/../g),part=>parseInt(part,16)),'pasted.dat',format);
  }
}));
$('map-file').addEventListener('change',event=>{
  const file=event.target.files[0];event.target.value='';
  if (file) {
    run(async()=>{
      const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readFile(file)));
      validateDefinition(parsed);
      if (!confirmMap()||!confirmRaw()) return;
      jsonMode=false;installMap(parsed,file.name);
    });
  }
});
$('new-map').addEventListener('click',()=>run(()=>{
  if (!confirmMap()) return;
  rememberMap();
  selectedMapIndex=-1;
  draft={version:1,format:$('format').value,fields:[]};
  dirtyMap=true;jsonMode=false;syncDraft();renderMap();tab('map');
}));
$('download-map-sample').addEventListener('click',()=>run(()=>{
  const format=$('format').value;
  download(JSON.stringify(createSample(format).mapping,null,2)+'\n','mapping-sample-'+format+'.json');
  status('Mapサンプルを出力しました。');
}));
$('sample').addEventListener('click',()=>run(()=>{
  const format=$('format').value,sample=createSample(format);
  const data=openRaw(format,sample.data);
  validateDefinition(sample.mapping);resolve(data,sample.mapping);
  if (!confirmMap()||!confirmRaw()) return;
  jsonMode=false;history=createHistory();
  installRaw(data,sample.fileName,format==='json'?new TextEncoder().encode(sample.data).length:sample.data.length);
  installMap(sample.mapping,'sample-map.json');tab('raw');
}));
$('start').addEventListener('click',()=>tab('raw'));
$('add-field').addEventListener('click',()=>run(()=>{
  const binary=draft.format==='binary';
  appendField(binary?{name:'Field',offset:0,type:'u8'}:{name:'Field',path:[],type:'string'});
}));
$('toggle-editor').addEventListener('click',()=>run(()=>{
  if (jsonMode) {
    const parsed=getDraft();validateDefinition(parsed);draft=parsed;jsonMode=false;
  } else {
    syncDraft();jsonMode=true;
  }
  renderMap();
}));
let jsonRecorded=false;
$('definition').addEventListener('focus',()=>{jsonRecorded=false;});
$('definition').addEventListener('beforeinput',()=>{if (!jsonRecorded) { rememberMap();jsonRecorded=true; }});
$('definition').addEventListener('input',()=>{dirtyMap=true;mapState();});
$('map-undo').addEventListener('click',()=>stepMap('undo'));
$('map-redo').addEventListener('click',()=>stepMap('redo'));
$('save-map').addEventListener('click',()=>run(()=>{
  const parsed=getDraft();validateDefinition(parsed);
  download(JSON.stringify(parsed,null,2)+'\n',mapName||'map.json');
  markMapSaved(persistence,signature(parsed),signature(activeMap));mapState();
  status('Mapのダウンロードを開始しました。');
}));
$('apply').addEventListener('click',()=>run(()=>{
  const parsed=getDraft();validateDefinition(parsed);
  if (raw) {resolve(raw,parsed);}
  if (signature(parsed)!==signature(activeMap)&&!confirmRaw()) return;
  jsonMode=false;installMap(parsed,mapName||'map.json',false);tab('map');
}));
$('add-binary').addEventListener('click',()=>run(()=>{
  const offset=parseOffset($('offset').value),type=$('type').value;
  if ($('offset').value==='') {throw Error('Offsetを入力してください。');}
  const field={name:'field_'+offset,offset,type,endian:$('endian').value};
  resolve(raw,{version:1,format:'binary',fields:[field]});appendField(field);
}));
$('jump-offset').addEventListener('click',()=>run(()=>{
  if (!raw||raw.format!=='binary') return;
  const offset=parseOffset($('offset').value);
  if (!$('offset').value||!Number.isSafeInteger(offset)||offset<0||offset>=raw.data.length) { throw Error('有効なOffsetを入力してください。'); }
  previewSelection={offset,length:1};page=Math.floor(offset/PAGE_BYTES);renderInspect();
}));
$('clear-raw').addEventListener('click',()=>run(()=>{
  if (!confirmRaw()) return;
  raw=null;rawName='';rawSize=0;history=createHistory();rawExported='';comparison=null;compareName='';previewSelection=null;page=0;diffPage=0;
  reconcile();status('Rawの登録を解除しました。');
}));
$('clear-map').addEventListener('click',()=>run(()=>{
  if (!confirmMap()||!confirmRaw()) return;
  activeMap=null;draft=null;mapName='';jsonMode=false;dirtyMap=false;persistence=createMapPersistence();mapUndo=[];mapRedo=[];selectedMapIndex=-1;
  history=createHistory();rawExported='';syncDraft();reconcile();status('Mapの登録を解除しました。');
}));
$('prev').addEventListener('click',()=>{page--;renderInspect();});
$('next').addEventListener('click',()=>{page++;renderInspect();});
$('compare-file').addEventListener('change',event=>{
  const file=event.target.files[0];event.target.value='';
  if (file&&raw) {
    run(async()=>{comparison=decodeRaw(await readFile(file),raw.format);compareName=file.name;diffPage=0;renderDiff();});
  }
});
$('clear-compare').addEventListener('click',()=>{comparison=null;renderDiff();});
$('diff-prev').addEventListener('click',()=>{diffPage--;renderDiff();});
$('diff-next').addEventListener('click',()=>{diffPage++;renderDiff();});
$('search').addEventListener('input',renderRaw);
$('changed').addEventListener('change',renderRaw);
$('representation').addEventListener('change',()=>{
  const mode=$('representation').value;
  $('radix-hint').textContent=mode==='hex'?'HEX: FF または 0xFF（255）。0b＋二進数字はBIN指定。整数以外はDEC。':mode==='bin'?'BIN: 101 または 0b101（5）。整数以外はDEC。':mode==='dec'?'DEC: 255（0xFF / 0b11111111 も入力可能）。':'整数はMap指定の基数で編集。0x / 0b で基数を明示できます。';
  renderRaw();
});
$('raw-details').addEventListener('change',renderRaw);
$('raw-sort').addEventListener('change',()=>{sortKey=$('raw-sort').value;renderRaw();});
$('sort-desc').addEventListener('change',()=>{ascending=!$('sort-desc').checked;renderRaw();});
for (const button of document.querySelectorAll('[data-method]')) {
  button.addEventListener('click',()=>{
    for (const item of document.querySelectorAll('[data-method]')) {
      const active=item===button;
      item.setAttribute('aria-pressed',String(active));
      $('method-'+item.dataset.method).hidden=!active;
    }
  });
}
$('dismiss-status').addEventListener('click',()=>{$('status-wrap').hidden=true;clearTimeout(statusTimer);});
document.addEventListener('click',event=>{
  for (const menu of document.querySelectorAll('.operation-menu[open]')) {
    if (!menu.contains(event.target)) { menu.open=false; }
  }
});
document.addEventListener('keydown',event=>{
  if (event.key==='Escape') {
    for (const menu of document.querySelectorAll('.operation-menu[open]')) { menu.open=false; }
    return;
  }
  if (!(event.ctrlKey||event.metaKey)||event.altKey||event.target?.matches('input,textarea,select,[contenteditable]')) return;
  const mapVisible=!$('map').hidden,rawVisible=!$('raw').hidden;
  if (!mapVisible&&!rawVisible) return;
  const key=event.key.toLowerCase();
  if (key==='z'||key==='y') {
    event.preventDefault();
    const redo=key==='y'||event.shiftKey;
    $(mapVisible?(redo?'map-redo':'map-undo'):(redo?'redo':'undo')).click();
  }
});
$('undo').addEventListener('click',()=>{stepHistory(history,'undo');renderRaw();});
$('redo').addEventListener('click',()=>{stepHistory(history,'redo');renderRaw();});
$('reset').addEventListener('click',()=>{if(confirmRaw()){history=createHistory();renderRaw();}});
$('export').addEventListener('click',()=>run(()=>{
  download(modify(raw,activeMap,history.edits),'modified-'+rawName);
  rawExported=rawSignature();summary();
  status('編集済みコピーのダウンロードを開始しました。元ファイルは変更していません。');
}));
window.addEventListener('beforeunload',event=>{
  if (unsavedRaw()||unsavedMap()) {event.preventDefault();event.returnValue='';}
});
tab('setup');renderMap();reconcile();

/** @brief Register offline support without reloading active editing sessions. */
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', {scope: './', updateViaCache: 'none'}).catch(error => {
    console.warn('modit offline registration failed:', error);
    status('オフライン機能の準備に失敗しました。通常のブラウザ操作は利用できます。', true);
  });
}
