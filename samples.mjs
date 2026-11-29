/** @file samples.mjs @brief Shared sample data and mapping definitions. */

/** @brief Create independent, matching Raw and Map examples.
 * @param [in] format Raw format.
 * @return Sample data, file name and definition.
 */
export function createSample(format) {
  if (format==='binary') {
    return {fileName:'device.dat',data:Uint8Array.of(100,0,232,3,0,0,1,5,255),mapping:{version:1,format,fields:[
      {name:'Device ID',offset:0,type:'u16',endian:'le',group:'Device',readOnly:true},
      {name:'Counter',offset:2,type:'u32',endian:'le',group:'Statistics'},
      {name:'Enabled',offset:6,type:'bool',group:'Settings'},
      {name:'Threshold',offset:7,type:'u8',group:'Settings',display:'hex'}
    ]}};
  }
  if (format==='json') {
    return {fileName:'device.json',data:'{"device":{"id":100,"name":"Sensor A","enabled":true,"mode":1},"other":42}\n',mapping:{version:1,format,fields:[
      {name:'Device ID',path:['device','id'],type:'number',group:'Device',readOnly:true},
      {name:'Name',path:['device','name'],type:'string',group:'Device'},
      {name:'Enabled',path:['device','enabled'],type:'boolean',group:'Settings'},
      {name:'Mode',path:['device','mode'],type:'number',group:'Settings',enum:{'0':'Standby','1':'Normal','2':'Performance'}}
    ]}};
  }
  throw new Error('Unsupported sample format.');
}
