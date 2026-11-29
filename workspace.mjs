/** @file workspace.mjs @brief Edit history and bounded Raw comparison. */
const MAX_HISTORY = 200;

/** @brief Create an independent edit history.
 * @return History state.
 */
export function createHistory() {
  return {edits:new Map(),undo:[],redo:[]};
}

/** @brief Record one committed edit and invalidate redo.
 * @param [in,out] history Edit history.
 * @param [in] name Field name.
 * @param [in] value Proposed input; undefined removes an edit.
 */
export function recordEdit(history,name,value) {
  const before=history.edits.get(name);
  if (Object.is(before,value)) return;
  history.undo.push({name,before,after:value});
  if (history.undo.length>MAX_HISTORY) {
    history.undo.shift();
  }
  history.redo.length=0;
  setEdit(history,name,value);
}

/** @brief Restore or remove an edit.
 * @param [in,out] history Edit history.
 * @param [in] name Field name.
 * @param [in] value Stored input.
 */
function setEdit(history,name,value) {
  if (value===undefined) {
    history.edits.delete(name);
  } else {
    history.edits.set(name,value);
  }
}

/** @brief Restore an edit in either direction.
 * @param [in,out] history Edit history.
 * @param [in] direction undo or redo.
 */
export function stepHistory(history,direction) {
  const from=direction==='undo'?history.undo:history.redo;
  const to=direction==='undo'?history.redo:history.undo;
  const change=from.pop();
  if (!change) return;
  setEdit(history,change.name,direction==='undo'?change.before:change.after);
  to.push(change);
}

/** @brief Compare original Raw against another Raw, returning one page of changes.
 * @param [in] before Original Raw.
 * @param [in] after Comparison Raw.
 * @param [in] page Zero-based page.
 * @param [in] size Page size.
 * @return Total difference count and page rows.
 */
export function compareRaw(before,after,page=0,size=50) {
  if (before.format!==after.format) {
    throw new Error('Raw formats differ.');
  }
  const rows=[];
  let count=0;
  /** @brief Collect a difference in the requested page.
   * @param [in] location Offset or JSON path.
   * @param [in] a Original value.
   * @param [in] b Comparison value.
   * @param [in] token JSON token for creating a mapping.
   */
  function collect(location,a,b,token) {
    if (a===b) return;
    if (count>=page*size&&rows.length<size) {
      rows.push({location,before:a,after:b,token});
    }
    count++;
  }
  if (before.format==='binary') {
    for (let i=0;i<Math.max(before.data.length,after.data.length);i++) {
      collect(i,before.data[i],after.data[i]);
    }
  } else {
    for (const [key,node] of before.nodes) {
      const other=after.nodes.get(key);
      if (!other||node.type!==other.type||node.key!==other.key) {
        collect(key,node.raw,other?.raw,before.tokens.get(key));
      }
    }
    for (const [key,node] of after.nodes) {
      if (!before.nodes.has(key)) {
        collect(key,undefined,node.raw);
      }
    }
  }
  return {count,rows};
}

/** @brief Create independent Map persistence state.
 * @return State with exported signature and applied status.
 */
export function createMapPersistence() {
  return {saved:null,activeSaved:true};
}
/** @brief Determine whether a draft or applied Map remains unexported.
 * @param [in] state Persistence state.
 * @param [in] active Applied signature.
 * @param [in] draft Draft signature; null for invalid JSON.
 * @param [in] hasDraft Whether draft exists.
 * @retval true Unexported changes exist.
 * @retval false No unexported changes.
 */
export function isMapUnsaved(state,active,draft,hasDraft) {
  return (active!==null&&!state.activeSaved)||(hasDraft&&(draft===null||draft!==state.saved&&!(state.activeSaved&&draft===active)));
}
/** @brief Record a registered or exported definition.
 * @param [in,out] state Persistence state.
 * @param [in] signature Registered or exported signature.
 * @param [in] active Applied signature.
 */
export function markMapSaved(state,signature,active) {
  state.saved=signature;
  if (signature===active) {
    state.activeSaved=true;
  }
}
/** @brief Track whether a newly applied definition was already exported.
 * @param [in,out] state Persistence state.
 * @param [in] signature Newly applied signature.
 * @param [in] previous Previous applied signature.
 */
export function markMapApplied(state,signature,previous) {
  state.activeSaved=signature===state.saved||signature===previous&&state.activeSaved;
}
