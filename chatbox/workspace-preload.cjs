// Appended to the sandboxed preload. File objects cross the isolated bridge;
// paths are resolved by Electron, never supplied by document content.
(() => {
  const { contextBridge, ipcRenderer, webUtils } = require('electron');
  const invoke = (action, args) => ipcRenderer.invoke('pagepilot:workspace', action, args);
  contextBridge.exposeInMainWorld('pagepilotFiles', {
    guide: args => invoke('guide',args),
    summary: (session, directory_id = '', cursor = 0) => invoke('summary', { session, directory_id, cursor }),
    context: session => invoke('context', { session }),
    task: session => invoke('task', { session }),
    offerReferences:(session,workspace_id,input)=>invoke('offerReferences',{session,workspace_id,input}),
    pulse:(session,workspace_id,step,elapsed,phase)=>invoke('pulse',{session,workspace_id,step,elapsed,phase}),
    artifact: (session,workspace_id,request) => invoke('artifact',{session,workspace_id,request}),
    verifyTask: (session, workspace_id) => invoke('verifyTask', { session, workspace_id }),
    checkpoint: (session, workspace_id, task) => invoke('checkpoint', { session, workspace_id, task }),
    clearTask: (session, workspace_id) => invoke('clearTask', { session, workspace_id }),
    workers: count => invoke('workers', { count }),
    adopt: (from, session, workspace_id) => invoke('adopt', { from, session, workspace_id }),
    choose: (session, folder, parent = '') => invoke('choose', { session, folder, parent }),
    collection: (session, args) => invoke('collection', { session, ...args }),
    move: (session, ids, parent, before = '', after = '') => invoke('move', { session, ids, parent, before, after }),
    pdfAccess: (session,workspace_id,id,revision) => invoke('pdfAccess',{session,workspace_id,id,revision}),
    remove: (session, id) => invoke('remove', { session, id }),
    export: (session, id) => invoke('export', { session, id }),
    delete: (session, id) => invoke('delete', { session, id }),
    preferences: value => invoke('preferences', { value }),
    add: (session, files, parent = '') => invoke('add', { session, parent, paths: Array.from(files, file => {
      const resolved = webUtils.getPathForFile(file);
      if (!resolved) throw Error('此文件没有本机路径，请先保存到磁盘，再添加到工作区');
      return resolved;
    }) }),
  });
})();
