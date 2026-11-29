/** @file core.test.mjs @brief Core regression checks. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openRaw,resolve,modify,validateDefinition,parseValue,formatValue} from '../core.mjs';
import {createSample} from '../samples.mjs';
import {createHistory,recordEdit,stepHistory,compareRaw} from '../workspace.mjs';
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
