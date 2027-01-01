'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const {log}=require('./event-log.cjs');
const MAX_SOURCES = 500;
// Log decisions only after the checkpoint is durable. Do not log a path,
// prompt, document value, model error, session ID or write arguments.
const loggedStops=new Map();
const loggedSaves=new Map();
function logCheckpoint(task) {
  if(!task||!Number.isSafeInteger(task.steps))return;
  const id=crypto.createHash('sha256').update(JSON.stringify([task.workspace,task.user])).digest('hex').slice(0,12);
  const prefix='task='+id+' step='+task.steps;
  if(Number.isSafeInteger(task.blockedSaveStep)&&loggedSaves.get(id)!==task.blockedSaveStep){
    loggedSaves.set(id,task.blockedSaveStep);
    if(loggedSaves.size>128)loggedSaves.delete(loggedSaves.keys().next().value);
    log('save.duplicate_blocked','task='+id+' step='+task.blockedSaveStep);
  }
  const last=task.actions?.at?.(-1);
  if(last&&last.step===task.steps&&['DENIED','CHANGED','OVERLAP','UNSUPPORTED','AMBIGUOUS','INVALID','ROLLED_BACK'].includes(last.reason))
    log('write.not_applied',prefix+' code='+last.reason);
  if(task.status==='paused'||task.status==='done'){
    const reason=task.pending?'unconfirmed':task.wordReview?'word_review':task.status==='done'?'complete':
      task.planItems?.some?.(item=>item?.status==='blocked')?'blocked':task.pauseCode||'interrupted';
    const marker=task.status+':'+task.steps+':'+reason;
    if(loggedStops.get(id)===marker)return;
    loggedStops.set(id,marker);
    if(loggedStops.size>128)loggedStops.delete(loggedStops.keys().next().value);
    log('task.'+task.status,prefix+' reason='+(['unconfirmed','word_review','save','complete','blocked','interrupted','cycle','access','network','io','space','busy','throttle','input','source','vision','format'].includes(reason)?reason:'other')+(task.pending?' code=PP_UNCONFIRMED':''));
  }else loggedStops.delete(id);
}
const extensions = ['pdf','txt','md','markdown','html','htm','csv','tsv','json','yaml','yml','xml','log','tex','rtf','doc','docx','docm','xls','xlsx','xlsm','ppt','pptx','pptm','odt','ods','odp','epub','png','jpg','jpeg','webp','gif','bmp','tif','tiff'];
extensions.push('wps','wpt','et','ett','dps','dpt','uot','uos','uop','uof','ofd','xps','oxps','fodt','fods','fodp','fodg','odg','otg','odm','odi','oth','msg');
extensions.push('mp4','mov','m4v','3gp','3g2','mkv','webm','avi','flv','wmv','asf','mpeg','mpg','vob','m2ts','mxf','ogv','m2v');
extensions.push('pps','ppsx','ppsm','pot','potx','potm','dot','dotx','dotm','xlt','xltx','xltm','xlsb','ott','ots','otp','jsonl','ndjson','ini','rst','jfif','avif');
extensions.push('zip','rar','7z','tar','tgz','gz','xz','bz2','zst','heic','heif','jpe','jp2','j2k','ico','ppm','pgm','pbm','tga','apng');
extensions.push(
  'py','pyi','pyw','js','mjs','cjs','ts','mts','cts','jsx','tsx','rs','c','h','cc','cpp','cxx','hpp','hh','hxx',
  'cs','csx','go','java','kt','kts','scala','swift','rb','php','lua','r','m','mm','dart','zig',
  'sh','bash','zsh','ps1','psm1','psd1','bat','cmd','sql','proto','graphql','gql','vue','svelte','astro',
  'css','scss','sass','less','toml','cfg','conf','properties','jsonc','json5','xaml','csproj','fsproj','vbproj','sln','props','targets',
  'plist','adoc','asciidoc','org','bib','diff','patch','dockerfile','makefile','mk','cmake','gradle','hcl','tf','nix',
  'eml','mht','mhtml','ics','vcf','srt','vtt','svg','sqlite','sqlite3','db'
);
const namedTextFiles = new Set(['dockerfile','makefile','gnumakefile','cmakelists.txt','readme','license','copying','notice','changelog','authors','contributing','gemfile','rakefile','procfile','brewfile','justfile','vagrantfile']);
function isSupportedFilename(full) {
  const ext = path.extname(full).slice(1).toLowerCase();
  return ext ? extensions.includes(ext) : namedTextFiles.has(path.basename(full).toLowerCase());
}
function pythonExecutable(root) {
  const bundled = path.join(root, 'Python/python.exe');
  if (fs.existsSync(bundled)) return bundled;
  return process.platform === 'win32' ? bundled : (process.env.PAGEPILOT_PYTHON || 'python3');
}
const id = () => crypto.randomBytes(16).toString('hex');
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + '.' + id() + '.tmp';
  try { fs.writeFileSync(temporary, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 }); fs.renameSync(temporary, file); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function read(file, fallback) { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; }
const streamed = new Set('pdf docx docm dotx dotm pptx pptm ppsx ppsm potx potm xlsx xlsm xltx xltm mp4 mov m4v 3gp 3g2 mkv webm avi flv wmv asf mpeg mpg vob m2ts mxf ogv m2v ts mts'.split(' '));
function preferences(folder) {
  const data = read(path.join(folder, 'preferences.json'), {});
  const { maxFileMB = 100, searchDepth = 3, maxStreamMB = data.maxFileMB ?? 4096 } = data;
  if (!Number.isInteger(maxStreamMB) || maxStreamMB < 1 || maxStreamMB > 16384) throw Error('分段读取上限须为 1–16384 MB 的整数');
  if (!Number.isInteger(maxFileMB) || maxFileMB < 1 || maxFileMB > 1024) throw Error('文件大小上限须为 1–1024 MB 的整数');
  if (!Number.isInteger(searchDepth) || searchDepth < 1 || searchDepth > 12) throw Error('递归深度须为 1–12 层');
  return { maxFileMB, maxStreamMB, searchDepth };
}
function savePreferences(folder, value) {
  value = { ...preferences(folder), ...value };
  if (!Number.isInteger(value?.maxFileMB) || value.maxFileMB < 1 || value.maxFileMB > 1024) throw Error('文件大小上限须为 1–1024 MB 的整数');
  if (!Number.isInteger(value.searchDepth) || value.searchDepth < 1 || value.searchDepth > 12) throw Error('递归深度须为 1–12 层');
  if (!Number.isInteger(value.maxStreamMB) || value.maxStreamMB < 1 || value.maxStreamMB > 16384) throw Error('分段读取上限须为 1–16384 MB 的整数');
  atomic(path.join(folder, 'preferences.json'), { maxFileMB:value.maxFileMB, maxStreamMB:value.maxStreamMB, searchDepth:value.searchDepth });
  return preferences(folder);
}
// Only small SQLite operations share a process. File parsers, Office, large
// spills and publication keep their own timeouts and process isolation.
// There is one in-flight request. A lost reply is never replayed by the pipe.
class ResultPipe {
  constructor(store,workspace,readOnly=false,guide=false) {
    this.workspace=workspace;
    const command=guide?['--guide-serve',path.join(store.root,'native/guide.ppi')]:readOnly?[path.join(store.root,'bridge/workspace_files.py'),'--serve']:
      [path.join(store.root,'bridge/workspace_artifacts.py')];
    this.guide=guide;
    const maxBytes=(readOnly?8:1)*1024*1024;
    const child=this.child=spawn(guide?path.join(store.root,'native/pagepilot-core.exe'):pythonExecutable(store.root),command,{
      windowsHide:true,env:{...process.env,PAGEPILOT_WORKSPACES:store.folder,PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','ignore']
    });
    const failed=()=>this.close(Error('本地缓存进程已退出。请核对已保存的任务进度。'));
    child.on('error',failed);child.on('close',failed);child.stdin.on('error',failed);child.stdout.on('error',failed);
    child.stdout.on('data',part=>{
      const current=this.current;
      if(!current||part.length+current.bytes>maxBytes)return failed();
      current.parts.push(part);current.bytes+=part.length;
      if(!part.includes(10))return;
      let reply;
      try{reply=JSON.parse(Buffer.concat(current.parts).toString('utf8'));}
      catch{return failed();}
      clearTimeout(this.timer);
      this.current=null;
      this.timer=setTimeout(()=>this.close(),this.guide?90000:6500);
      this.timer.unref();
      child.unref();child.stdin.unref?.();child.stdout.unref?.();
      if(reply.error)current.reject(Error(reply.error));else current.resolve(reply.result);
    });
  }
  request(line){
    return new Promise((resolve,reject)=>{
      clearTimeout(this.timer);
      const c=this.child;
      c.ref();c.stdout.ref?.();c.stdin.ref?.();
      this.current={resolve,reject,bytes:0,parts:[]};
      this.timer=setTimeout(()=>this.close(Error('本地缓存操作超时，未自动重试。')),this.guide?2500:45000);
      try{c.stdin.write(line+'\n');}catch(e){this.close(e);}
    });
  }
  close(error){
    if(this.closed)return;
    this.closed=true;
    clearTimeout(this.timer);
    this.current?.reject(error||Error('本地缓存已关闭。'));this.current=null;
    if(error)this.child.kill();else this.child.stdin.end();
  }
}
class WorkspaceStore {
  constructor(folder, root) { this.folder = folder; this.root = root; fs.mkdirSync(folder, { recursive: true }); }
  get(session) {
    if (typeof session !== 'string' || !session.length || session.length > 160) throw Error('无效聊天');
    const indexFile = path.join(this.folder, 'sessions.json'), index = read(indexFile, {});
    const key = crypto.createHash('sha256').update(session).digest('hex');
    if (!index[key]) {
      index[key] = id();
      atomic(path.join(this.folder, index[key] + '.json'), { id: index[key], sources: [] });
      atomic(indexFile, index);
    }
    const data = read(path.join(this.folder, index[key] + '.json'), { id: index[key], sources: [] });
    data.collections ||= [];
    return data;
  }
  save(data) { atomic(path.join(this.folder, data.id + '.json'), data); }
  task(session, workspaceId, task, spill=false) {
    // Derive both slots exclusively from the trusted session index. The
    // recovery slot is authoritative while present, even across a restart.
    const id = this.get(session).id;
    if (!/^[a-f0-9]{32}$/.test(id) || (workspaceId !== undefined && workspaceId !== id))
      throw Error('工作区已变化，不能访问上次任务');
    const file = path.join(this.folder, '.tasks', id + '.json');
    const journal=file+'.recovery';
    if (task === undefined) {
      let current;
      try { current=JSON.parse(fs.readFileSync(journal,'utf8')); }
      catch(error){
        // A corrupt or locked journal might contain a newer pending write.
        // Never silently revert to an older snapshot.
        if(error.code!=='ENOENT')throw error;
        return read(file,null);
      }
      if(current?.workspace!==id||current.session!==session||current.version!==1)
        throw Error('恢复记录与当前任务不符，无法安全接续。');
      return current;
    }
    if (task === null) {
      const db = path.join(this.folder, '.tasks', id + '.artifacts.sqlite3');
      for (const suffix of ['','-journal','-wal','-shm']) fs.rmSync(db+suffix,{force:true});
      fs.rmSync(file, { force: true });
      fs.rmSync(journal, { force: true }); return;
    }
    if (task.workspace !== id || task.session !== session || task.version !== 1 ||
        Buffer.byteLength(JSON.stringify(task)) > 8 * 1024 * 1024)
      throw Error('任务记录无效或超过 8 MB，请先分章写入并清理记录');
    const inRecovery=spill||fs.existsSync(journal);
    if(inRecovery){
      atomic(journal,task);
      if(spill)return;
    }
    try { atomic(file, task); }
    catch(error){
      if(inRecovery&&error.syscall==='rename'&&error.dest===file&&['EBUSY','EPERM'].includes(error.code))return;
      throw error;
    }
    // A crash between these operations leaves two identical complete slots.
    if(inRecovery)fs.rmSync(journal,{force:true});
  }
  async checkpoint(session, workspaceId, task) {
    // On Windows a concurrent scanner/reader may temporarily deny renaming
    // over the snapshot. Retry only this local, idempotent file replacement.
    // Never remove the prior checkpoint or repeat the agent/tool operation.
    const delays = [20, 50, 100, 200, 400, 800, 1250, 2000];
    for (let i=0; ; i++) {
      try { return this.task(session, workspaceId, task); }
      catch (error) {
        if(i>=3 && error.syscall==='rename' && ['EBUSY','EPERM'].includes(error.code) &&
           error.dest===path.join(this.folder,'.tasks',workspaceId+'.json'))
          return this.task(session,workspaceId,task,true);
        if (i>=delays.length || !['EPERM','EACCES','EBUSY'].includes(error.code)) throw error;
        await new Promise(resolve=>setTimeout(resolve,delays[i]));
      }
    }
  }
  workers(count) {
    const file = path.join(this.folder, 'agent-settings.json');
    if (count === undefined) return read(file, { count: 3 }).count;
    if (!Number.isInteger(count) || count < 0 || count > 6) throw Error('并发数须为 0–6 的整数');
    atomic(file, { count });
    return count;
  }
  outputCount(data) {
    return ['results','documents'].filter(area=>{
      const folder=path.join(this.folder,area,data.id);
      return fs.existsSync(folder) && fs.readdirSync(folder).some(name=>!name.startsWith('.'));
    }).length;
  }
  resultPath(session, identifier) {
    const data = this.get(session);
    if (typeof identifier !== 'string' || !/^(results|documents):[\w-]+$/.test(identifier)) throw Error('只能管理工作区生成的文件');
    const [area, encoded] = identifier.split(':');
    const name = Buffer.from(encoded, 'base64url').toString('utf8');
    const allowed = area==='results'?['.xlsx']:['.docx','.md','.txt'];
    if (!name || name !== path.basename(name) || /[\\/:]/.test(name) || name.startsWith('.') || !allowed.includes(path.extname(name))) throw Error('无效的工作区成果');
    const folder = path.resolve(this.folder, area, data.id), target = path.resolve(folder, name);
    if (path.dirname(target) !== folder || fs.lstatSync(target).isSymbolicLink() || fs.realpathSync.native(folder).toLowerCase() !== folder.toLowerCase()) throw Error('底稿路径发生变化');
    return target;
  }
  adopt(from, to, workspaceId) {
    if (from === to) return;
    const next = this.get(to);
    if (workspaceId && next.id === workspaceId) return;
    const previous = this.get(from);
    if (workspaceId && previous.id !== workspaceId) throw Error('参考工作区已变化，请重新发送消息');
    if (next.sources.length || next.collections.length || this.outputCount(next)) throw Error('目标聊天已有工作区资料，无法继承新聊天的资料');
    // Keep even an empty captured workspace: MCP may create working papers in it.
    const indexFile = path.join(this.folder, 'sessions.json'), index = read(indexFile, {});
    const hash = x => crypto.createHash('sha256').update(x).digest('hex');
    index[hash(to)] = previous.id;
    delete index[hash(from)];
    atomic(indexFile, index);
  }
  parent(data, value) {
    const identifier = value?.startsWith('virtual:') ? value.slice(8) : value || '';
    if (identifier && !data.collections.some(c => c.id === identifier)) throw Error('虚拟文件夹已变化，请刷新');
    return identifier;
  }
  collection(session, action, args) {
    if (!['create','rename','delete'].includes(action)) throw Error('无效文件夹操作');
    const data = this.get(session), parent = this.parent(data, args.parent), identifier = String(args.id || '').replace(/^virtual:/, '');
    const current = data.collections.find(c => c.id === identifier);
    if (action !== 'create' && !current) throw Error('虚拟文件夹不存在');
    const name = String(args.name || '').trim();
    if (action !== 'delete' && (!name || name.length > 80 || /[\\/\x00-\x1f]/.test(name))) throw Error('文件夹名称须为 1–80 个字符，不能包含路径分隔符');
    if (action !== 'delete' && data.collections.some(c => c.id !== identifier && (c.parent || '') === (current ? current.parent || '' : parent) && c.name.toLowerCase() === name.toLowerCase())) throw Error('此位置已有同名文件夹');
    if (action === 'create') {
      if (data.collections.length >= 200) throw Error('最多创建 200 个虚拟文件夹');
      let depth = 1, ancestor = parent;
      while (ancestor) { depth++; ancestor = data.collections.find(c => c.id === ancestor)?.parent || ''; }
      if (depth > 12) throw Error('虚拟文件夹最多嵌套 12 层');
      data.collections.push({ id: id(), name, parent, order: Date.now() });
    } else if (action === 'rename') current.name = name;
    else {
      const removed = new Set([identifier]);
      for (let i = 0; i < 12; i++) for (const c of data.collections) if (removed.has(c.parent)) removed.add(c.id);
      data.collections = data.collections.filter(c => !removed.has(c.id));
      data.sources = data.sources.filter(s => !removed.has(s.parent));
    }
    this.save(data);
    if(action==='delete')this.clearIndex(data.id);
    return { saved: true };
  }
  move(session, identifiers, target, before = '', after = '') {
    const data = this.get(session), parent = this.parent(data, target);
    if (!Array.isArray(identifiers) || !identifiers.length || identifiers.length > MAX_SOURCES) throw Error(`每次可整理 1–${MAX_SOURCES} 个条目`);
    const selected = [...new Set(identifiers)];
    if (selected.some(s => typeof s !== 'string')) throw Error('无效条目');
    if ((before && selected.includes(before)) || (after && selected.includes(after))) return { moved: 0 };
    const entries = [];
    for (const identifier of selected) {
      if (identifier.startsWith('virtual:')) {
        const c = data.collections.find(c => 'virtual:' + c.id === identifier);
        if (!c) throw Error('文件夹已被移除');
        let ancestor = parent, depth = 1;
        while (ancestor) { if (ancestor === c.id) throw Error('不能将文件夹放入自身或其子文件夹'); depth++; ancestor = data.collections.find(x => x.id === ancestor)?.parent || ''; }
        const subtreeDepth = root => 1 + Math.max(0, ...data.collections.filter(x => x.parent === root).map(x => subtreeDepth(x.id)));
        if (depth + subtreeDepth(c.id) - 1 > 12) throw Error('虚拟文件夹最多嵌套 12 层');
        entries.push(c);
      } else {
        const [sourceId, encoded = ''] = identifier.split(':');
        let source = data.sources.find(s => s.id === sourceId);
        if (encoded || sourceId === 'results' || sourceId === 'documents') {
          let full;
          if (sourceId === 'results' || sourceId === 'documents') full = this.resultPath(session, identifier);
          else {
            if (!source || source.kind !== 'folder') throw Error('无效文件引用');
            const rel = Buffer.from(encoded, 'base64url').toString('utf8');
            if (/[\\:\x00]/.test(rel) || rel.startsWith('/') || rel.split('/').some(p => p === '..' || p.startsWith('.'))) throw Error('无效文件引用');
            full = path.resolve(source.path, rel); const relative = path.relative(source.path, fs.realpathSync.native(full));
            if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('文件已移出授权文件夹');
            for (let check = full; check !== path.dirname(check); check = path.dirname(check)) if (fs.lstatSync(check).isSymbolicLink()) throw Error('不支持链接');
          }
          const stat = fs.statSync(full);
          source = data.sources.find(s => s.path.toLowerCase() === full.toLowerCase() && (s.parent || '') === parent);
          if (!source) {
            source = { id: id(), path: full, kind: stat.isDirectory() ? 'folder' : 'file', parent, order: Date.now() };
            if (data.sources.length >= MAX_SOURCES) throw Error(`最多添加 ${MAX_SOURCES} 个来源`);
            data.sources.push(source); // A virtual reference; the disk item is not moved.
          }
        }
        if (!source) throw Error('文件引用已被移除');
        entries.push(source);
      }
    }
    // If both a folder and a descendant are selected, retain the subtree intact.
    const groupIds = new Set(entries.filter(e => 'name' in e).map(e => e.id));
    const moving = entries.filter(e => { let p = e.parent; while (p) { if (groupIds.has(p)) return false; p = data.collections.find(c => c.id === p)?.parent; } return true; });
    for (const e of moving) e.parent = parent;
    const siblings = [...data.collections, ...data.sources].filter(e => (e.parent || '') === parent && !moving.includes(e)).sort((a, b) => (a.order || 0) - (b.order || 0));
    const names = new Set(siblings.filter(e => 'name' in e).map(e => e.name.toLowerCase()));
    for (const e of moving.filter(e => 'name' in e)) { const name = e.name.toLowerCase(); if (names.has(name)) throw Error('目标位置已有同名文件夹'); names.add(name); }
    const publicId = e => 'name' in e ? 'virtual:' + e.id : e.id + ':';
    const anchor = before || after;
    let position = anchor ? siblings.findIndex(e => publicId(e) === anchor) : siblings.length;
    if (after && position >= 0) position++;
    if (position < 0) position = siblings.length;
    siblings.splice(position, 0, ...moving); siblings.forEach((e, i) => e.order = i + 1);
    this.save(data); return { moved: moving.length };
  }
  add(session, paths, destination = '', filesOnly = false) {
    if (!Array.isArray(paths) || paths.length > MAX_SOURCES) throw Error(`每次最多添加 ${MAX_SOURCES} 个文件`);
    const data = this.get(session), errors = [], added = [];
    const parent = this.parent(data, destination);
    // A fast multi-select can otherwise share a timestamp and be sorted by filename.
    let order = [...data.sources, ...data.collections].reduce((n, s) => Math.max(n, s.order || 0), Date.now());
    const {maxFileMB,maxStreamMB} = preferences(this.folder);
    const byPath = new Map(data.sources.filter(s => (s.parent || '') === parent).map(s => [s.path.toLowerCase(), s]));
    for (const input of paths) {
      try {
        if (typeof input !== 'string' || !path.isAbsolute(input) || input.startsWith('\\\\')) throw Error('请选择本机文件');
        let check = path.resolve(input);
        while (true) {
          if (fs.lstatSync(check).isSymbolicLink()) throw Error('请直接选择原文件，不支持符号链接');
          const parent = path.dirname(check); if (parent === check) break; check = parent;
        }
        const full = fs.realpathSync.native(input), stat = fs.statSync(full);
        if ((!stat.isDirectory() || filesOnly) && !stat.isFile()) throw Error('不是普通文件');
        if (stat.isFile() && !isSupportedFilename(full)) throw Error('不支持此文件格式');
        if (stat.isFile() && stat.size > (streamed.has(path.extname(full).slice(1).toLowerCase())?maxStreamMB:maxFileMB)*1024*1024) throw Error('超过文件大小上限，可在首选项修改');
        let source = byPath.get(full.toLowerCase());
        if (!source) {
          if (data.sources.length >= MAX_SOURCES) throw Error(`工作区最多添加 ${MAX_SOURCES} 个来源，请使用文件夹`);
          source = { id: id(), path: full, kind: stat.isDirectory() ? 'folder' : 'file', parent, order: ++order };
          data.sources.push(source);
          byPath.set(full.toLowerCase(), source);
        }
        added.push({ id: source.id + ':', name: path.basename(full), kind: source.kind });
      } catch (error) { errors.push({ name: path.basename(String(input)), message: error.message }); }
    }
    this.save(data);
    return { workspace_id: data.id, added, errors };
  }
  clearIndex(workspace) {
    if(!/^[a-f0-9]{32}$/.test(workspace))return;
    const dir=path.join(this.folder,'.search');
    try {
      if(!fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())return;
      for(const suffix of ['','-journal','-wal','-shm']){
        const file=path.join(dir,workspace+'.sqlite3'+suffix);
        try { if(fs.lstatSync(file).isFile())fs.unlinkSync(file); } catch {}
      }
    } catch {}
  }
  remove(session, identifier) {
    const data = this.get(session);
    data.sources = data.sources.filter(s => s.id + ':' !== identifier);
    this.save(data);
    this.clearIndex(data.id);
    return { removed: true };
  }
  worker(operation, args) {
    // Isolated read-only Rust process. No paths, workspace IDs or data
    // operations are accepted by the guide protocol.
    if(operation==='guide'){
      const {query,available,offset=0,limit=3}=args;
      if(typeof query!=='string'||query.length>140||!Number.isSafeInteger(offset)||offset<0||
         !Number.isInteger(limit)||limit<1||limit>5||!Array.isArray(available)||available.length>512||
         !available.every(n=>typeof n==='string'&&/^[a-z][a-z0-9_]{0,99}$/.test(n)))throw Error('无效检索参数');
      const line=JSON.stringify({query:query.normalize('NFKC'),available,offset,limit});
      const next=(this.guideQueue||Promise.resolve()).then(()=>{
        if(!this.guide||this.guide.closed)this.guide=new ResultPipe(this,null,true,true);
        return this.guide.request(line);
      });
      this.guideQueue=next.catch(()=>{});
      return next;
    }
    // The desktop browser has its own serial, read-only channel. Never
    // enqueue Office, publication or artifact writes onto that channel.
    if(operation==='list'||operation==='verify_task'){
      const line=JSON.stringify({operation,arguments:args});
      const next=(this.directoryQueue||Promise.resolve()).then(()=>{
        if(this.directory?.workspace!==args.workspace_id)this.directory?.close();
        if(!this.directory||this.directory.closed)this.directory=new ResultPipe(this,args.workspace_id,true);
        return this.directory.request(line);
      });
      this.directoryQueue=next.catch(()=>{});
      return next;
    }
    if(operation==='artifact' && ['read','append','recall_result'].includes(args.action)){
      const line=JSON.stringify(args);
      if(line.length<=250000){
        const next=(this.cacheQueue||Promise.resolve()).then(()=>{
          if(this.pipe?.workspace!==args.workspace_id)this.pipe?.close();
          if(!this.pipe||this.pipe.closed)this.pipe=new ResultPipe(this,args.workspace_id);
          return this.pipe.request(line);
        });
        this.cacheQueue=next.catch(()=>{});
        return next;
      }
    }
    return this.singleWorker(operation,args);
  }
  singleWorker(operation,args){
    return new Promise((resolve, reject) => {
      const child = spawn(pythonExecutable(this.root), [path.join(this.root, 'bridge/workspace_files.py')], {
        windowsHide: true, env: { ...process.env, PAGEPILOT_WORKSPACES: this.folder, PYTHONIOENCODING: 'utf-8' }, stdio: ['pipe', 'pipe', 'ignore'],
      });
      const chunks = []; let bytes = 0, settled = false;
      const done = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
      const timer = setTimeout(() => { child.kill(); done(Error('文件处理超时，请缩小读取范围')); }, operation==='pdf_access'?130000:45000);
      child.stdout.on('data', chunk => { bytes += chunk.length; if (bytes > 8 * 1024 * 1024) { child.kill(); done(Error('结果过大')); } else chunks.push(chunk); });
      child.on('error', error => done(error));
      child.on('close', () => { try { const data = JSON.parse(Buffer.concat(chunks).toString('utf8')); done(data.error ? Error(data.error) : null, data.result); } catch { done(Error('文件处理组件未就绪，请重新解压完整发布包')); } });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({ operation, arguments: args }));
    });
  }
  async summary(session, directory_id = '', cursor = 0) {
    const data = this.get(session);
    const result = await this.worker('list', { workspace_id: data.id, directory_id, cursor, limit: 40 });
    // A virtual reference can be removed without deleting the managed file.
    // Derive its display badge from the managed directory, never the filename.
    const papers = ['results','documents'].map(a=>path.resolve(this.folder, a, data.id).toLowerCase());
    const aliases = new Set(data.sources.filter(s => s.kind === 'file' &&
      papers.includes(path.dirname(path.resolve(s.path)).toLowerCase())).map(s => s.id + ':'));
    for (const entry of result.entries) if (aliases.has(entry.id)) entry.paperReference = true;
    return { ...result, collections: data.collections, sourceCount: data.sources.length + this.outputCount(data) };
  }
}
// Only direct user input enters this helper. No stat, globbing or ambient
// directory access before the user confirms the literal files in a native UI.
function referencePaths(input){
  if(typeof input!=='string'||input.length>65536)return [];
  const paths=new Map();
  const re=/(?:^|[^a-zA-Z0-9_:/\\])([a-zA-Z]:[\\/][^<>:"|?*\r\n\t，。；、“”【】（）\x60]{1,480}?\.[a-zA-Z0-9]{1,10})(?=$|[\s，。；、：！？“”【】（）\x60"',;)\]]|[\u3400-\u9fff])/gu;
  for(const match of input.replace(/\x60{3}[\s\S]*?\x60{3}/g,'').matchAll(re)){
    const raw=match[1];
    if(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(raw)||
       raw.split(/[\\/]/).slice(1).some(s=>!s||/[. ]$/.test(s)||/^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)))continue;
    const file=path.win32.normalize(raw);
    if(isSupportedFilename(file))paths.set(file.toLowerCase(),file);
  }
  return paths.size>6?[]:[...paths.values()];
}
async function offerReferences(store,dialog,win,{session,workspace_id,input},timeout=30000){
  const data=store.get(session);
  if(data.id!==workspace_id)throw Error('工作区已变化');
  const paths=referencePaths(input).filter(file=>!data.sources.some(src=>{
    const dest=file.toLowerCase(),source=src.path.toLowerCase();
    return source===dest||src.kind==='folder'&&dest.startsWith(source.replace(/[\\/]$/,'')+'\\');
  }));
  if(!paths.length)return {status:'none'};
  const cancel=new AbortController();
  let timer,answer;
  try{
    const expired=new Promise(resolve=>{timer=setTimeout(()=>{cancel.abort();resolve({response:1});},timeout);});
    answer=await Promise.race([expired,dialog.showMessageBox(win,{type:'question',title:'PagePilot',
      message:'将以下文件添加到当前工作区？',detail:paths.join('\n')+'\n\n模型可按需读取文件内容。',
      buttons:['添加文件','跳过'],defaultId:1,cancelId:1,noLink:true,signal:cancel.signal})]);
  }finally{clearTimeout(timer);}
  if(cancel.signal.aborted||answer?.response!==0||win.isDestroyed()||store.get(session).id!==workspace_id)
    return {status:'skipped'};
  const result=store.add(session,paths,'',true);
  return {status:result.errors.length?'unavailable':'added',added:result.added.length};
}

function install({ ipcMain, dialog, primary, folder, root }) {
  const store = new WorkspaceStore(folder, root);
  ipcMain.handle('pagepilot:workspace', async (event, action, args = {}) => {
    const win = primary();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !event.senderFrame.url.startsWith('file:')) throw Error('Invalid sender');
    const session = args.session;
    if (action === 'guide') return store.worker('guide',args);
    if (action === 'workers') return store.workers(args.count);
    if (action === 'offerReferences') return offerReferences(store,dialog,win,args);
    if (action === 'pulse') {
      if(store.get(session).id!==args.workspace_id||!Number.isSafeInteger(args.step)||!Number.isSafeInteger(args.elapsed))return;
      log('model.wait','step='+args.step+' elapsed_s='+args.elapsed+' phase='+
        (['tool','reasoning','response','waiting'].includes(args.phase)?args.phase:'waiting'));
      return;
    }
    if (action === 'task') return store.task(session);
    if (action === 'artifact') {
      const id=store.get(session).id;
      if (id!==args.workspace_id || !/^[a-f0-9]{32}$/.test(id)) throw Error('工作区已变化，不能访问中间成果。');
      return store.worker('artifact',{...args.request,workspace_id:id});
    }
    if (action === 'verifyTask') {
      const task = store.task(session, args.workspace_id);
      if (!task) throw Error('没有可恢复的任务');
      const sources = task.sources.filter(s => s.evidence.length || s.used).map(s => ({ id:s.id, revision:s.revision, label:s.name }));
      for (const d of task.outputs || []) sources.push({id:d.file_id,revision:d.revision,label:d.name});
      for (const c of task.cells) sources.push({ id:c.file_id, revision:c.revision, label:c.sheet });
      for(const job of task.jobs||[])for(const f of job.sources||[])sources.push({id:f.id,revision:f.revision,label:f.name||f.ref});
      const unique=[...new Map(sources.map(s=>[JSON.stringify([s.id,s.revision]),s])).values()];
      return unique.length ? store.worker('verify_task', { workspace_id:task.workspace, sources:unique }) : [];
    }
    if (action === 'checkpoint') {
      const result=await store.checkpoint(session,args.workspace_id,args.task);
      try{logCheckpoint(args.task);}catch{} // Diagnostics cannot affect a receipt.
      return result;
    }
    if (action === 'clearTask') return store.task(session, args.workspace_id, null);
    if (action === 'preferences') return args.value ? savePreferences(folder, args.value) : preferences(folder);
    if (action === 'adopt') { store.adopt(args.from, session, args.workspace_id); return {}; }
    if (action === 'summary') return store.summary(session, args.directory_id, args.cursor);
    if (action === 'context') { const data = store.get(session); return { workspace_id: data.id, sourceCount: data.sources.length + store.outputCount(data) }; }
    if (action === 'export') {
      const source = store.resultPath(session, args.id);
      const extension=path.extname(source).slice(1);
      const selected = await dialog.showSaveDialog(win, { title: extension==='xlsx'?'导出分析底稿':'导出文稿', defaultPath: path.basename(source), filters: [{ name: ({xlsx:'Excel 工作簿',docx:'Word 文档',txt:'文本文件',md:'Markdown'})[extension], extensions: [extension] }] });
      if (selected.canceled) return { cancelled: true };
      await fs.promises.copyFile(source, selected.filePath);
      return { exported: true };
    }
    if (action === 'delete') {
      const target = store.resultPath(session, args.id);
      const label=args.id.startsWith('results:')?'底稿':'文稿';
      const answer = await dialog.showMessageBox(win, { type: 'question', title: '删除'+label, message: `删除“${path.basename(target)}”？`, detail: '原始参考文件不会删除。需要留存时，可先导出。', buttons: ['保留', '删除'+label], defaultId: 0, cancelId: 0, noLink: true });
      if (answer.response !== 1) return { cancelled: true };
      const checked = store.resultPath(session, args.id);
      await fs.promises.unlink(checked);
      return { deleted: true,empty:!fs.readdirSync(path.dirname(checked)).some(n=>!n.startsWith('.')) };
    }
    if (action === 'pdfAccess') {
      const workspace_id=store.get(session).id;
      if(args.workspace_id!==workspace_id||!args.revision||typeof args.id!=='string')throw Error('工作区已变化，请刷新后重试。');
      const handle=win.getNativeWindowHandle();
      const parent=handle.length===8?Number(handle.readBigUInt64LE()):handle.readUInt32LE();
      return store.singleWorker('pdf_access',{workspace_id,file_id:args.id,expected_revision:args.revision,parent});
    }
    if (action === 'remove') return store.remove(session, args.id);
    if (action === 'collection') {
      if (args.operation === 'delete') {
        const response = await dialog.showMessageBox(win, { type: 'question', title: '删除虚拟文件夹', message: '移除此虚拟文件夹及其中的参考引用？', detail: '本机原文件和生成的分析底稿都会保留。', buttons: ['保留', '移除文件夹'], defaultId: 0, cancelId: 0, noLink: true });
        if (response.response !== 1) return { cancelled: true };
      }
      return store.collection(session, args.operation, args);
    }
    if (action === 'move') return store.move(session, args.ids, args.parent, args.before, args.after);
    if (action === 'choose') {
      const selection = await dialog.showOpenDialog(win, { title: args.folder ? '选择工作区文件夹' : '添加参考文件',
        properties: args.folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
        ...(args.folder ? {} : { filters: [{ name: '文档、代码与媒体', extensions },{ name:'所有文件',extensions:['*'] }] }) });
      return selection.canceled ? { cancelled: true } : store.add(session, selection.filePaths, args.parent);
    }
    if (action === 'add') return store.add(session, args.paths, args.parent);
    throw Error('Invalid action');
  });
  return store;
}
module.exports = { install, WorkspaceStore, preferences, savePreferences, extensions,referencePaths,offerReferences };
