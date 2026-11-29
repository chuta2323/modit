/** @file core.mjs @brief Mapping and safe write-back. */
export const TYPES = {
  "u8": [
    "Uint8",
    1,
    0,
    255
  ],
  "i8": [
    "Int8",
    1,
    -128,
    127
  ],
  "u16": [
    "Uint16",
    2,
    0,
    65535
  ],
  "i16": [
    "Int16",
    2,
    -32768,
    32767
  ],
  "u32": [
    "Uint32",
    4,
    0,
    4294967295
  ],
  "i32": [
    "Int32",
    4,
    -2147483648,
    2147483647
  ],
  "f32": [
    "Float32",
    4
  ],
  "f64": [
    "Float64",
    8
  ],
  "bool": [
    "Uint8",
    1,
    0,
    1
  ]
};
const MAX_FIELDS = 1000;
const MAX_DEPTH = 128;
const MAX_TOKENS = 100000;
/**
 * @brief Reject invalid input.
 * @param [in] condition Required condition.
 * @param [in] message Failure message.
 */
function check(condition,message) {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * @brief Index JSON primitives without reserializing source.
 * @param [in] source JSON text.
 * @return Indexed source tokens.
 */
function scan(source) {
  JSON.parse(source);
  const tokens=new Map();
  const nodes=new Map();
  const lex=/"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/y;
  let pos=0;
  let count=0;
  /** @brief Read the next validated JSON token. @return Source span. */
  function next() {
    while (pos<source.length&&/\s/.test(source[pos])) { pos++; }
    lex.lastIndex=pos;
    const match=lex.exec(source);
    check(match,'Invalid JSON token.');
    const token={raw:match[0],start:pos,end:lex.lastIndex};
    pos=lex.lastIndex;
    return token;
  }
  /** @brief Index primitive values.
   * @param [in] path Current path. @param [in] token Current token. @param [in] depth Nesting depth.
   */
  function visit(path,token,depth) {
    check(depth<=MAX_DEPTH&&++count<=MAX_TOKENS,'JSON inspection limit exceeded.');
    if (token.raw==='{') {
      nodes.set(JSON.stringify(path),{type:'object',raw:'{…}',key:'object'});
      const keys=new Set();
      let key=next();
      if (key.raw==='}') return;
      while (true) {
        const name=JSON.parse(key.raw);
        check(!keys.has(name),'Duplicate JSON key: '+name);
        keys.add(name);
        next();
        visit([...path,name],next(),depth+1);
        if (next().raw==='}') break;
        key=next();
      }
    } else if (token.raw==='[') {
      nodes.set(JSON.stringify(path),{type:'array',raw:'[…]',key:'array'});
      let item=next();
      let index=0;
      if (item.raw===']') return;
      while (true) {
        visit([...path,index++],item,depth+1);
        if (next().raw===']') break;
        item=next();
      }
    } else {
      const value=JSON.parse(token.raw);
      const type=value===null?'null':typeof value;
      const entry={...token,path,value,type,key:type==='number'?decimalParts(token.raw).key:value};
      tokens.set(JSON.stringify(path),entry);
      nodes.set(JSON.stringify(path),entry);
    }
  }
  visit([],next(),0);
  return {tokens,nodes};
}

/**
 * @brief Construct a raw document.
 * @param [in] format Format identifier.
 * @param [in] data Original bytes or JSON text.
 * @return Raw document.
 */
export function openRaw(format,data) {
  if (format==='binary') {
    check(data instanceof Uint8Array,'Expected binary data.');
    return {format,data};
  }
  check(format==='json'&&typeof data==='string','Unsupported data format.');
  return {format,data,...scan(data)};
}

/**
 * @brief Validate and resolve mapping fields.
 * @param [in] raw Raw document.
 * @param [in] map Mapping definition.
 * @return Resolved fields.
 */
export function resolve(raw,map) {
  validateDefinition(map);
  check(raw.format===map.format,'Raw and Map formats differ.');
  return map.fields.map(field=>{
    if (raw.format==='binary') {
      const [method,size]=TYPES[field.type];
      check(field.offset+size<=raw.data.length,'Invalid offset: '+field.name);
      const value=new DataView(raw.data.buffer,raw.data.byteOffset,raw.data.byteLength)['get'+method](field.offset,field.endian==='le');
      check(field.type!=='bool'||value===0||value===1,'Invalid boolean byte: '+field.name);
      return {...field,value:field.type==='bool'?Boolean(value):value,readOnly:field.readOnly===true||!Number.isFinite(value)};
    }
    const token=raw.tokens.get(JSON.stringify(field.path));
    check(token&&token.type===field.type,'Missing or mismatched path: '+field.name);
    const unsafe=token.type==='number'&&(!Number.isFinite(token.value)||Number.isInteger(token.value)&&!Number.isSafeInteger(token.value)||decimalParts(token.raw).key!==decimalParts(formatValue(token.value)).key);
    return {...field,value:token.value,readOnly:field.readOnly===true||unsafe||token.type==='null'};
  });
}

/** @brief Validate Map independently of any Raw.
 * @param [in] map Mapping definition.
 */
export function validateDefinition(map) {
  check(map&&map.version===1&&['binary','json'].includes(map.format)&&Array.isArray(map.fields)&&map.fields.length<=MAX_FIELDS,'Invalid Map version, format or fields.');
  const names=new Set();
  const paths=new Set();
  const ranges=[];
  for (const field of map.fields) {
    check(field&&typeof field.name==='string'&&field.name.trim()&&!names.has(field.name),'Missing or duplicate name.');
    names.add(field.name);
    check(field.readOnly===undefined||typeof field.readOnly==='boolean','Invalid readOnly.');
    check(field.group===undefined||typeof field.group==='string','Invalid group: '+field.name);
    const integer=map.format==='binary'?['u8','i8','u16','i16','u32','i32'].includes(field.type):field.type==='number';
    check(field.display===undefined||['dec','hex','bin'].includes(field.display)&&(field.display==='dec'||integer),'Invalid display: '+field.name);
    if (map.format==='binary') {
      check(Object.hasOwn(TYPES,field.type),'Unsupported type: '+field.type);
      const [,size]=TYPES[field.type];
      check(Number.isSafeInteger(field.offset)&&field.offset>=0&&Number.isSafeInteger(field.offset+size),'Invalid offset: '+field.name);
      check(size===1||['le','be'].includes(field.endian),'Endian must be le or be: '+field.name);
      check(!ranges.some(([start,end])=>field.offset<end&&field.offset+size>start),'Overlapping fields: '+field.name);
      ranges.push([field.offset,field.offset+size]);
    } else {
      check(['string','number','boolean','null'].includes(field.type),'Unsupported JSON type.');
      check(Array.isArray(field.path)&&field.path.every(p=>typeof p==='string'||Number.isSafeInteger(p)&&p>=0),'Invalid JSON path.');
      const key=JSON.stringify(field.path);
      check(!paths.has(key),'Duplicate JSON path: '+field.name);
      paths.add(key);
    }
    if (field.enum!==undefined) {
      check(integer&&field.enum&&typeof field.enum==='object'&&!Array.isArray(field.enum),'Enum requires an integer field.');
      const entries=Object.entries(field.enum);
      check(entries.length>0&&entries.length<=1000,'Invalid enum size.');
      for (const [key,label] of entries) {
        const value=Number(key);
        check(Number.isSafeInteger(value)&&String(value)===key&&typeof label==='string'&&label.trim(),'Invalid enum entry: '+field.name);
        parseValue({...field,enum:undefined,readOnly:false},key,map.format);
      }
    }
  }
}

/** @brief Normalize a decimal lexeme without rounding its digits.
 * @param [in] text Decimal lexeme.
 * @return Exact comparison key, integer and zero flags.
 */
function decimalParts(text) {
  const m=/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(text);
  check(m,'Invalid decimal.');
  const fraction=m[3]??m[4]??'';
  const digits=((m[2]??'')+fraction).replace(/^0+/,'');
  const sign=m[1]==='-'?'-':'';
  if (!digits) return {key:sign+'0',integer:true,zero:true};
  const trimmed=digits.replace(/0+$/,'');
  const exponent=Number(m[5]??0);
  const scale=exponent-fraction.length+digits.length-trimmed.length;
  const key=Number.isSafeInteger(exponent)&&Number.isSafeInteger(scale)?sign+trimmed+'e'+scale:'literal:'+text;
  return {key,integer:scale>=0,zero:false};
}

/** @brief Format a value without changing its numeric meaning.
 * @param [in] value Original value.
 * @param [in] display Numeric representation.
 * @return Display text.
 */
export function formatValue(value,display='dec') {
  if (Object.is(value,-0)) return display==='hex'?'-0x0':display==='bin'?'-0b0':'-0';
  if (!Number.isSafeInteger(value)||display==='dec') return String(value);
  const prefix=display==='hex'?'0x':'0b';
  return (value<0?'-':'')+prefix+Math.abs(value).toString(display==='hex'?16:2).toUpperCase();
}

/**
 * @brief Convert and validate one edit.
 * @param [in] field Resolved field.
 * @param [in] input Proposed input.
 * @param [in] format Format identifier.
 * @return Validated value.
 */
export function parseValue(field,input,format) {
  check(!field.readOnly,'Read-only field.');
  if (field.type==='bool'||field.type==='boolean') {
    check(typeof input==='boolean','Expected boolean.');
    return input;
  }
  if (field.type==='string') return String(input);
  check(typeof input==='string','Enter a number.');
  const text=input.trim();
  const based=/^(-?)(0x[0-9a-f]+|0b[01]+)$/i.exec(text);
  check(based||/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text),'Enter DEC, HEX or BIN.');
  const value=based?(based[1]? -1:1)*Number(based[2]):Number(text);
  check(!based||Number.isSafeInteger(value),'Unsafe integer.');
  check(!field.enum||Object.hasOwn(field.enum,String(value)),'Select a defined enum value.');
  check(Number.isFinite(value),'Expected finite number.');
  const parts=based?null:decimalParts(text);
  check(!parts||parts.zero||value!==0,'Number underflow.');
  if (field.enum) {
    check(!parts||parts.integer,'Enum requires an exact integer.');
  }
  if (format==='binary') {
    const [,,min,max]=TYPES[field.type];
    if (min!==undefined) { check((!parts||parts.integer)&&Number.isInteger(value)&&value>=min&&value<=max,'Integer outside type range or not an exact integer.'); }
    if (field.type==='f32') {
      check(Number.isFinite(Math.fround(value)),'Float32 overflow.');
      check(value===0||Math.fround(value)!==0,'Float32 underflow.');
      return Math.fround(value);
    }
  } else {
    check(!Number.isInteger(value)||Number.isSafeInteger(value),'Unsafe JSON integer.');
    check(!parts||parts.key===decimalParts(formatValue(value)).key,'JSON number precision loss.');
  }
  return value;
}

/**
 * @brief Apply edits without changing the original.
 * @param [in] raw Original document.
 * @param [in] map Mapping definition.
 * @param [in] edits Proposed field edits.
 * @return Modified bytes or text.
 */
export function modify(raw,map,edits) {
  const fields=new Map(resolve(raw,map).map(f=>[f.name,f]));
  const bytes=raw.format==='binary'?raw.data.slice():null;
  const view=bytes?new DataView(bytes.buffer):null;
  const replacements=[];
  for (const [name,input] of edits) {
    const field=fields.get(name);
    check(field,'Unknown field: '+name);
    const value=parseValue(field,input,raw.format);
    if (Object.is(value,field.value)) continue;
    if (view) {
      const [method]=TYPES[field.type];
      view['set'+method](field.offset,field.type==='bool'?Number(value):value,field.endian==='le');
    } else {
      replacements.push({...raw.tokens.get(JSON.stringify(field.path)),replacement:Object.is(value,-0)?'-0':JSON.stringify(value)});
    }
  }
  if (bytes) return bytes;
  let source=raw.data;
  for (const t of replacements.sort((a,b)=>b.start-a.start)) {
    source=source.slice(0,t.start)+t.replacement+source.slice(t.end);
  }
  return source;
}

/** @brief Report Map definition and compatibility errors by row.
 * @param [in] map Proposed Map.
 * @param [in] raw Optional Raw.
 * @return Global and row-level error messages.
 */
export function inspectDefinition(map,raw=null) {
  const errors=new Map(),compatibility=new Map();
  let error='',rawError='';
  try { validateDefinition(map); } catch(e) { error=e.message; }
  if (!map||!Array.isArray(map.fields)||!['binary','json'].includes(map.format)||map.fields.length>MAX_FIELDS) return {error,rawError,errors,compatibility};
  const names=new Map(),locations=new Map(),ranges=[];
  for (const [i,field] of map.fields.entries()) {
    try { validateDefinition({...map,fields:[field]}); } catch(e) { errors.set(i,e.message);continue; }
    if (names.has(field.name)) {
      errors.set(i,'Duplicate name: '+field.name);errors.set(names.get(field.name),'Duplicate name: '+field.name);
    }
    names.set(field.name,i);
    if (map.format==='binary') {
      const end=field.offset+TYPES[field.type][1];
      for (const other of ranges) {
        if (field.offset<other.end&&end>other.start) {
          errors.set(i,'Overlapping fields.');errors.set(other.i,'Overlapping fields.');
        }
      }
      ranges.push({start:field.offset,end,i});
    } else {
      const path=JSON.stringify(field.path);
      if (locations.has(path)) {
        errors.set(i,'Duplicate path.');errors.set(locations.get(path),'Duplicate path.');
      }
      locations.set(path,i);
    }
    if (raw&&raw.format===map.format) {
      try { resolve(raw,{...map,fields:[field]}); } catch(e) { compatibility.set(i,e.message); }
    }
  }
  if (raw) {
    if (raw.format!==map.format) { rawError='Raw and Map formats differ.'; }
    else if (compatibility.size) { rawError=compatibility.values().next().value; }
  }
  return {error,rawError,errors,compatibility};
}

/** @brief Choose an applicable integer radix for a resolved value.
 * @param [in] field Resolved field.
 * @param [in] requested Requested display radix.
 * @return Effective radix; non-integer fields use decimal.
 */
export function editingRadix(field,requested) {
  const integer=['u8','i8','u16','i16','u32','i32'].includes(field.type)||field.type==='number'&&Number.isSafeInteger(field.value);
  return integer&&['hex','bin'].includes(requested)?requested:'dec';
}

/** @brief Normalize unprefixed integer input according to the selected radix.
 * @param [in] input User-entered text.
 * @param [in] radix Effective radix.
 * @return Input with an unambiguous base, including invalid text for validation.
 */
export function normalizeRadixInput(input,radix) {
  const text=input.trim();
  if (radix==='dec'||/^-?0x/i.test(text)||/^-?0b[01]+$/.test(text)||radix==='bin'&&/^-?0b/i.test(text)) return text;
  const sign=text.startsWith('-')?'-':'';
  return sign+(radix==='hex'?'0x':'0b')+(sign?text.slice(1):text);
}

/** @brief Parse a nonnegative safe integer position in DEC or prefixed HEX.
 * @param [in] input User-entered position.
 * @return Position, or NaN for invalid input.
 */
export function parseOffset(input) {
  const text=String(input).trim();
  if (!/^(?:[0-9]+|0x[0-9a-f]+)$/i.test(text)) return NaN;
  const value=Number(text);
  return Number.isSafeInteger(value)&&value>=0?value:NaN;
}
