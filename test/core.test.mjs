/** @file core.test.mjs @brief Core regression checks. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openRaw,resolve,modify,validateDefinition,inspectDefinition,parseValue,formatValue,editingRadix,normalizeRadixInput,parseOffset} from '../core.mjs';
import {createSample} from '../samples.mjs';
import {createHistory,recordEdit,stepHistory,compareRaw,createMapPersistence,isMapUnsaved,markMapSaved,markMapApplied} from '../workspace.mjs';
test('binary safe editing',()=>{
  const raw=openRaw('binary',Uint8Array.of(100,0,232,3,0,0,1,5,99));
  const map={version:1,format:'binary',fields:[{name:'HP',offset:0,type:'u16',endian:'le'},{name:'Gold',offset:2,type:'u32',endian:'le'},{name:'Flag',offset:6,type:'bool'}]};
  assert.equal(resolve(raw,map)[1].value,1000);
  assert.deepEqual([...modify(raw,map,new Map([['HP','300'],['Flag',false]]))],[44,1,232,3,0,0,0,5,99]);
  assert.equal(raw.data[0],100);
  assert.equal(resolve(raw,{...map,fields:[{name:'BE',offset:0,type:'u16',endian:'be'}]})[0].value,25600);
  assert.throws(()=>modify(raw,map,new Map([['HP','65536']])));
  assert.throws(()=>resolve(raw,{...map,fields:[...map.fields,{name:'overlap',offset:1,type:'u8'}]}));
  assert.throws(()=>resolve(raw,{...map,fields:[{name:'bad',offset:8,type:'u16',endian:'le'}]}));
});
test('JSON exact source preservation',()=>{
  const source='{"player":{"hp":100,"name":"Alice"},"huge":123456789012345678901234567890,"a":[1,2]}';
  const raw=openRaw('json',source);
  const map={version:1,format:'json',fields:[{name:'HP',type:'number',path:['player','hp']},{name:'Name',type:'string',path:['player','name']},{name:'Huge',type:'number',path:['huge']},{name:'A',type:'number',path:['a',1]}]};
  assert.equal(resolve(raw,map)[2].readOnly,true);
  assert.equal(modify(raw,map,new Map([['HP','200'],['Name','Bob'],['A','4']])),source.replace('100','200').replace('"Alice"','"Bob"').replace('[1,2]','[1,4]'));
  assert.throws(()=>modify(raw,map,new Map([['Huge','2']])));
  assert.throws(()=>openRaw('json','{"x":1,"x":2}'));
  assert.throws(()=>resolve(raw,{...map,fields:[{name:'missing',path:['missing'],type:'number'}]}));
});

test('downloadable sample definitions match their raw data',()=>{
  for (const format of ['binary','json']) {
    const sample=createSample(format);
    const raw=openRaw(format,sample.data);
    const mapping=JSON.parse(JSON.stringify(sample.mapping));
    const fields=resolve(raw,mapping);
    assert.deepEqual(fields.map(field=>field.value),format==='binary'?[100,1000,true,5]:[100,'Sensor A',true,1]);
    const fresh=createSample(format);
    sample.mapping.fields[0].name='changed';
    assert.equal(fresh.mapping.fields[0].name,'Device ID');
  }
});

test('Map registration without Raw, group, enum and representations',()=>{
  const sample=createSample('json');
  validateDefinition(sample.mapping);
  const raw=openRaw('json',sample.data);
  const fields=resolve(raw,sample.mapping);
  assert.equal(fields[3].group,'Settings');
  assert.equal(parseValue(fields[3],'0x2','json'),2);
  assert.throws(()=>parseValue(fields[3],'3','json'));
  assert.equal(formatValue(-255,'hex'),'-0xFF');
  assert.equal(formatValue(5,'bin'),'0b101');
  assert.equal(JSON.parse(modify(raw,sample.mapping,new Map([['Mode','0b10']]))).device.mode,2);
  assert.throws(()=>validateDefinition({...sample.mapping,fields:[{name:'x',path:['device','mode'],type:'number',enum:{'bad':'Bad'}}]}));
  assert.throws(()=>resolve(openRaw('binary',Uint8Array.of(0)),sample.mapping));
  const binary=createSample('binary');
  validateDefinition(binary.mapping);
  assert.throws(()=>resolve(openRaw('binary',Uint8Array.of(0)),binary.mapping));
});
test('undo and redo retain independent edits',()=>{
  const h=createHistory();
  recordEdit(h,'a','1');recordEdit(h,'b','2');recordEdit(h,'a',undefined);
  assert.equal(h.edits.has('a'),false);
  stepHistory(h,'undo');assert.equal(h.edits.get('a'),'1');
  stepHistory(h,'undo');assert.equal(h.edits.has('b'),false);
  stepHistory(h,'redo');assert.equal(h.edits.get('b'),'2');
  recordEdit(h,'a','3');assert.equal(h.redo.length,0);
});
test('bounded binary and JSON differences',()=>{
  const a=openRaw('binary',Uint8Array.of(1,2,3));
  const b=openRaw('binary',Uint8Array.of(1,4,3,5));
  assert.deepEqual(compareRaw(a,b,0,1),{count:2,rows:[{location:1,before:2,after:4,token:undefined}]});
  assert.equal(compareRaw(a,b,1,1).rows[0].location,3);
  const x=openRaw('json','{"a":1,"b":true}');
  const y=openRaw('json','{"a":2,"c":false}');
  const result=compareRaw(x,y);
  assert.equal(result.count,3);
  assert.equal(result.rows[0].token.type,'number');
  assert.equal(result.rows[2].before,undefined);
  assert.throws(()=>compareRaw(a,x));
});

test('integer lexemes, underflow, JSON precision and signed zero',()=>{
  for (const value of ['1.00000000000000001','1e-999','0.999999999999999999','-0.00000000000000001']) {
    assert.throws(()=>parseValue({type:'u32'},value,'binary'));
  }
  for (const [value,expected] of [['1.00',1],['100e-2',1],['0xFF',255],['0b101',5],['0e-999',0]]) {
    assert.equal(parseValue({type:'u32'},value,'binary'),expected);
  }
  assert.throws(()=>parseValue({type:'f32'},'1e-100','binary'));
  assert.throws(()=>parseValue({type:'number'},'0.1234567890123456789','json'));
  assert.equal(parseValue({type:'number'},'0.10','json'),0.1);
  const raw=openRaw('json','{"x":1,"precise":1.00000000000000001}');
  const map={version:1,format:'json',fields:[{name:'x',path:['x'],type:'number'},{name:'p',path:['precise'],type:'number'}]};
  assert.equal(resolve(raw,map)[1].readOnly,true);
  assert.equal(modify(raw,map,new Map([['x','-0']])),'{"x":-0,"precise":1.00000000000000001}');
});
test('JSON structural and semantic differences',()=>{
  const before=openRaw('json','{"a":{},"x":"A","n":1.00,"z":9007199254740992}');
  const after=openRaw('json','{"a":[],"x":"\\u0041","n":1e0,"z":9007199254740993,"new":{}}');
  const result=compareRaw(before,after);
  assert.equal(result.count,3);
  assert.equal(result.rows[0].location,'["a"]');
  assert.equal(result.rows[0].token,undefined);
  assert.equal(result.rows[1].location,'["z"]');
  assert.equal(result.rows[2].location,'["new"]');
});
test('Map application and export are independent',()=>{
  const state=createMapPersistence();
  markMapSaved(state,'A','A');
  assert.equal(isMapUnsaved(state,'A','A',true),false);
  assert.equal(isMapUnsaved(state,'A','B',true),true);
  markMapApplied(state,'B','A');
  assert.equal(isMapUnsaved(state,'B','B',true),true);
  markMapSaved(state,'B','B');
  assert.equal(isMapUnsaved(state,'B','B',true),false);
  assert.equal(isMapUnsaved(state,'B',null,true),true);
  markMapSaved(state,'C','B');
  assert.equal(isMapUnsaved(state,'B','C',true),false);
});
test('row-level Map validation separates compatibility and definition errors',()=>{
  const raw=openRaw('binary',Uint8Array.of(1,2,3));
  const map={version:1,format:'binary',fields:[{name:'a',offset:0,type:'u16',endian:'le'},{name:'b',offset:1,type:'u8'},{name:'c',offset:10,type:'u8'}]};
  const report=inspectDefinition(map,raw);
  assert.equal(report.errors.size,2);
  assert.equal(report.compatibility.size,1);
  assert.equal(inspectDefinition({...map,fields:[map.fields[2]]}).error,'');
});

test('radix editing is unambiguous and offsets are exact',()=>{
  assert.equal(normalizeRadixInput('FF','hex'),'0xFF');
  assert.equal(normalizeRadixInput('0B','hex'),'0x0B');
  assert.equal(normalizeRadixInput('0B10','hex'),'0x0B10');
  assert.equal(normalizeRadixInput('0b10','hex'),'0b10');
  assert.equal(normalizeRadixInput('10','hex'),'0x10');
  assert.equal(parseValue({type:'u16'},normalizeRadixInput('10','hex'),'binary'),16);
  assert.equal(parseValue({type:'i16'},normalizeRadixInput('-FF','hex'),'binary'),-255);
  assert.equal(parseValue({type:'u8'},normalizeRadixInput('101','bin'),'binary'),5);
  assert.equal(parseValue({type:'u8'},normalizeRadixInput('0b11','hex'),'binary'),3);
  assert.throws(()=>parseValue({type:'u8'},normalizeRadixInput('1.5','hex'),'binary'));
  assert.throws(()=>parseValue({type:'u8'},normalizeRadixInput('100','hex'),'binary'));
  assert.equal(editingRadix({type:'f32',value:10},'hex'),'dec');
  assert.equal(editingRadix({type:'number',value:1.5},'hex'),'dec');
  assert.equal(editingRadix({type:'number',value:10},'hex'),'hex');
  assert.equal(parseOffset('0xFF'),255);
  assert.equal(parseOffset('100'),100);
  assert.equal(Number.isNaN(parseOffset('1.00000000000000001')),true);
});
