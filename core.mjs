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
      tokens.set(JSON.stringify(path),{...token,path,value,type:value===null?'null':typeof value});
    }
  }
  visit([],next(),0);
  return tokens;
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
  return {format,data,tokens:scan(data)};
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
    const unsafe=token.type==='number'&&(!Number.isFinite(token.value)||Number.isInteger(token.value)&&!Number.isSafeInteger(token.value));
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

/** @brief Format a value without changing its numeric meaning.
 * @param [in] value Original value.
 * @param [in] display Numeric representation.
 * @return Display text.
 */
export function formatValue(value,display='dec') {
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
  if (format==='binary') {
    const [,,min,max]=TYPES[field.type];
    if (min!==undefined) { check(Number.isInteger(value)&&value>=min&&value<=max,'Integer outside type range.'); }
    if (field.type==='f32') {
      check(Number.isFinite(Math.fround(value)),'Float32 overflow.');
      return Math.fround(value);
    }
  } else {
    check(!Number.isInteger(value)||Number.isSafeInteger(value),'Unsafe JSON integer.');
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
      replacements.push({...raw.tokens.get(JSON.stringify(field.path)),replacement:JSON.stringify(value)});
    }
  }
  if (bytes) return bytes;
  let source=raw.data;
  for (const t of replacements.sort((a,b)=>b.start-a.start)) {
    source=source.slice(0,t.start)+t.replacement+source.slice(t.end);
  }
  return source;
}
