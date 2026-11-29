/** @file core.test.mjs @brief Core regression checks. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openRaw,resolve,modify} from '../core.mjs';
import {createSample} from '../samples.mjs';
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
    assert.deepEqual(fields.map(field=>field.value),format==='binary'?[100,1000,true,5]:[100,'Alice',true]);
    const fresh=createSample(format);
    sample.mapping.fields[0].name='changed';
    assert.equal(fresh.mapping.fields[0].name,'HP');
  }
});
