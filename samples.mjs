/** @file samples.mjs @brief Shared sample data and mapping definitions. */

/** @brief Create a fresh sample matching the requested RawData format.
 * @param [in] format RawData format (binary or json).
 * @return Sample file name, original data and mapping definition.
 */
export function createSample(format) {
  if (format === 'binary') {
    return {
      fileName: 'sample.dat',
      data: Uint8Array.of(100, 0, 232, 3, 0, 0, 1, 5, 255),
      mapping: {"version":1,"format":"binary","fields":[{"name":"HP","offset":0,"type":"u16","endian":"le"},{"name":"所持金","offset":2,"type":"u32","endian":"le"},{"name":"解放状態","offset":6,"type":"bool"},{"name":"レベル","offset":7,"type":"u8"}]}
    };
  }
  if (format === 'json') {
    return {
      fileName: 'sample.json',
      data: '{"player":{"hp":100,"name":"Alice","enabled":true},"other":42}\n',
      mapping: {"version":1,"format":"json","fields":[{"name":"HP","path":["player","hp"],"type":"number"},{"name":"名前","path":["player","name"],"type":"string"},{"name":"有効","path":["player","enabled"],"type":"boolean"}]}
    };
  }
  throw new Error('Unsupported sample format: '+format);
}
