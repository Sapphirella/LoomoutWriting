/* ============================================================
   炉猫写作 Loomout · 存储层
   100% 本地优先，双保险持久化：
   - File System Access API：真正的本地文件夹（永久存储）
   - IndexedDB 镜像：文件夹的每一处写入都会自动镜像一份到浏览器内
     授权丢失 / 浏览器不支持时，直接读取镜像 → 永不丢失数据、永不需要重选文件夹
   - 记住上次仓库模式与文件夹句柄，重进自动恢复；
     授权降级时提供「继续上次的仓库」一键重新连接
   ============================================================ */
window.LM = window.LM || {};

LM.Storage = (function () {
  const DB_NAME = 'loomout-db';
  const DB_VER = 2;

  let adapter = null;      // 'fsa' | 'idb'
  let root = null;         // FileSystemDirectoryHandle (fsa)
  let rootName = '';       // 展示用路径
  let initState = false;   // 'ok' | 'restorable' | 'mirror' | false

  let mirrorQueue = Promise.resolve(); // 镜像写入串行队列

  /* ---------------- IndexedDB 基础 ---------------- */
  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('fs')) d.createObjectStore('fs');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function kvGet(k) {
    const d = await openDB();
    return new Promise((res, rej) => {
      const q = d.transaction('kv', 'readonly').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  }
  async function kvSet(k, v) {
    const d = await openDB();
    return new Promise((res, rej) => {
      const q = d.transaction('kv', 'readwrite').objectStore('kv').put(v, k);
      q.onsuccess = () => res();
      q.onerror = () => rej(q.error);
    });
  }
  async function kvDel(k) {
    const d = await openDB();
    return new Promise((res, rej) => {
      const q = d.transaction('kv', 'readwrite').objectStore('kv').delete(k);
      q.onsuccess = () => res();
      q.onerror = () => rej(q.error);
    });
  }
  async function fsGet(path) {
    const d = await openDB();
    return new Promise((res, rej) => {
      const q = d.transaction('fs', 'readonly').objectStore('fs').get(path);
      q.onsuccess = () => res(q.result === undefined ? null : q.result);
      q.onerror = () => rej(q.error);
    });
  }
  async function fsPut(path, content) {
    const d = await openDB();
    return new Promise((res, rej) => {
      const q = d.transaction('fs', 'readwrite').objectStore('fs').put(content, path);
      q.onsuccess = () => res();
      q.onerror = () => rej(q.error);
    });
  }
  async function fsDel(path) {
    const d = await openDB();
    return new Promise((res, rej) => {
      const q = d.transaction('fs', 'readwrite').objectStore('fs').delete(path);
      q.onsuccess = () => res();
      q.onerror = () => rej(q.error);
    });
  }
  async function fsAllKeys() {
    const d = await openDB();
    return new Promise((res, rej) => {
      const q = d.transaction('fs', 'readonly').objectStore('fs').getAllKeys();
      q.onsuccess = () => res(q.result || []);
      q.onerror = () => rej(q.error);
    });
  }

  /* ---------------- 路径工具 ---------------- */
  function cleanRel(rel) {
    let p = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = p.split('/').filter(Boolean);
    for (const part of parts) if (part === '..' || part === '.') return null;
    return parts.join('/');
  }

  /* ---------------- FSA 实现 ---------------- */
  async function fsaResolve(rel, kind, create) {
    if (!root) throw new Error('仓库未打开');
    const parts = cleanRel(rel).split('/');
    let dir = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: !!create });
    }
    const last = parts[parts.length - 1];
    if (!last) return kind === 'dir' ? dir : null;
    if (kind === 'dir') return dir.getDirectoryHandle(last, { create: !!create });
    return dir.getFileHandle(last, { create: !!create });
  }
  async function fsaReadText(rel) {
    const h = await fsaResolve(rel, 'file', false).catch(() => null);
    if (!h) return null;
    const f = await h.getFile();
    return f.text();
  }
  async function fsaWriteText(rel, text) {
    const h = await fsaResolve(rel, 'file', true);
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
  }
  async function fsaReadBlob(rel) {
    const h = await fsaResolve(rel, 'file', false).catch(() => null);
    if (!h) return null;
    return h.getFile();
  }
  async function fsaWriteBlob(rel, blob) {
    const h = await fsaResolve(rel, 'file', true);
    const w = await h.createWritable();
    await w.write(blob);
    await w.close();
  }
  async function fsaExists(rel) {
    return !!(await fsaResolve(rel, 'file', false).catch(() => null));
  }
  async function fsaList(rel) {
    const dir = rel ? await fsaResolve(rel, 'dir', false).catch(() => null) : root;
    if (!dir) return [];
    const out = [];
    for await (const entry of dir.values()) {
      out.push({ name: entry.name, kind: entry.kind === 'directory' ? 'dir' : 'file' });
    }
    return out;
  }
  async function fsaRemove(rel) {
    const parts = cleanRel(rel).split('/');
    const name = parts.pop();
    const parent = parts.length ? await fsaResolve(parts.join('/'), 'dir', false) : root;
    await parent.removeEntry(name, { recursive: true });
  }
  async function fsaListTree(rel) {
    const out = [];
    async function walk(dirPath, handle) {
      for await (const entry of handle.values()) {
        const p = dirPath ? dirPath + '/' + entry.name : entry.name;
        if (entry.kind === 'directory') {
          out.push({ path: p, kind: 'dir' });
          await walk(p, entry);
        } else {
          out.push({ path: p, kind: 'file' });
        }
      }
    }
    const start = rel ? await fsaResolve(rel, 'dir', false).catch(() => null) : root;
    if (start) await walk(rel || '', start);
    return out;
  }

  /* ---------------- IDB 虚拟仓库实现 ---------------- */
  async function idbReadText(rel) { return fsGet(cleanRel(rel)); }
  async function idbWriteText(rel, text) { await fsPut(cleanRel(rel), text); }
  async function idbReadBlob(rel) {
    const s = await fsGet(cleanRel(rel));
    return s === null ? null : new Blob([s], { type: 'text/plain' });
  }
  async function idbWriteBlob(rel, blob) { await fsPut(cleanRel(rel), await blob.text()); }
  async function idbExists(rel) { return (await fsGet(cleanRel(rel))) !== null; }
  async function idbList(rel) {
    const prefix = cleanRel(rel);
    const keys = await fsAllKeys();
    const seen = new Set();
    const out = [];
    for (const k of keys) {
      if (!prefix) {
        const first = k.split('/')[0];
        if (seen.has(first)) continue;
        seen.add(first);
        out.push({ name: first, kind: k === first ? 'file' : 'dir' });
      } else if (k === prefix || k.startsWith(prefix + '/')) {
        const rest = k.slice(prefix.length + 1);
        if (!rest) continue;
        const first = rest.split('/')[0];
        if (seen.has(first)) continue;
        seen.add(first);
        out.push({ name: first, kind: k === prefix + '/' + first ? 'file' : 'dir' });
      }
    }
    return out;
  }
  async function idbRemove(rel) {
    const prefix = cleanRel(rel);
    const keys = await fsAllKeys();
    for (const k of keys) {
      if (k === prefix || k.startsWith(prefix + '/')) await fsDel(k);
    }
  }
  async function idbListTree(rel) {
    const prefix = cleanRel(rel);
    const keys = await fsAllKeys();
    const out = [];
    for (const k of keys) {
      if (!prefix || k.startsWith(prefix + '/')) {
        out.push({ path: prefix ? k.slice(prefix.length + 1) : k, kind: 'file' });
      }
    }
    const dirs = new Set();
    for (const k of keys) {
      const rel2 = prefix ? k.slice(prefix.length + 1) : k;
      const parts = rel2.split('/');
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    }
    for (const d of dirs) out.push({ path: d, kind: 'dir' });
    return out;
  }

  /* ---------------- 镜像（文件夹数据自动镜像到浏览器内） ---------------- */
  /** 记录某路径的最后写入时间（毫秒） */
  const mtKey = (p) => 'mt:' + p;
  async function mtGet(p) { return kvGet(mtKey(p)).catch(() => null); }
  async function mtSet(p, t) { return kvSet(mtKey(p), t).catch(() => {}); }
  async function mtDel(p) { return kvDel(mtKey(p)).catch(() => {}); }

  function mirrorWrite(path, content) {
    mirrorQueue = mirrorQueue
      .then(async () => { await fsPut(path, content); await mtSet(path, Date.now()); })
      .catch(e => console.warn('镜像写入失败', e));
  }
  function mirrorRemove(path) {
    mirrorQueue = mirrorQueue
      .then(async () => { await fsDel(path); await mtDel(path); })
      .catch(e => console.warn('镜像删除失败', e));
  }

  /** 连接文件夹后：把文件夹内容同步进镜像（时间感知合并，镜像较新的保留） */
  async function syncFolderToMirror() {
    const tree = await fsaListTree('');
    for (const item of tree) {
      if (item.kind !== 'file') continue;
      try {
        const h = await fsaResolve(item.path, 'file', false).catch(() => null);
        if (!h) continue;
        const lm = (await h.getFile()).lastModified || 0;
        const known = await mtGet(item.path);
        if (known != null && known >= lm) continue; // 镜像更新 → 保留
        const content = await fsaReadText(item.path);
        await fsPut(item.path, content);
        await mtSet(item.path, lm);
      } catch (e) { /* 单个文件失败不影响整体 */ }
    }
  }

  /* ---------------- 上层操作（适配器分发 + 镜像） ---------------- */
  const ops = {
    fsa: {
      readText: fsaReadText, readBlob: fsaReadBlob, exists: fsaExists,
      list: fsaList, listTree: fsaListTree,
    },
    idb: {
      readText: idbReadText, readBlob: idbReadBlob, exists: idbExists,
      list: idbList, listTree: idbListTree,
    },
  };
  function op() { return ops[adapter] || ops.idb; }

  async function writeText(rel, text) {
    const p = cleanRel(rel);
    if (adapter === 'fsa') {
      await fsaWriteText(p, text);
      mirrorWrite(p, text);
    } else {
      await idbWriteText(p, text);
    }
  }
  async function writeBlob(rel, blob) {
    const p = cleanRel(rel);
    if (adapter === 'fsa') {
      await fsaWriteBlob(p, blob);
      const t = await blob.text().catch(() => '');
      mirrorWrite(p, t);
    } else {
      await idbWriteBlob(p, blob);
    }
  }
  async function remove(rel) {
    const p = cleanRel(rel);
    if (adapter === 'fsa') {
      await fsaRemove(p);
      mirrorRemove(p);
    } else {
      await idbRemove(p);
    }
  }

  /* ---------------- 仓库生命周期 ---------------- */
  /**
   * 初始化。返回值：
   *  'ok'         → 仓库已恢复（文件夹授权有效 或 内置仓库模式）
   *  'mirror'     → 文件夹授权丢失，但已用浏览器内镜像恢复数据
   *  'restorable' → 有上次文件夹记录但无法访问（可一键重新授权）
   *  false        → 无仓库记录
   */
  async function init() {
    const mode = await kvGet('lastRepoMode').catch(() => null);
    const handle = await kvGet('lastRepoHandle').catch(() => null);
    const path = (await kvGet('lastRepoPath').catch(() => null)) || (handle && handle.name) || '';

    if (mode === 'idb') {
      adapter = 'idb';
      rootName = '本地虚拟仓库（浏览器内）';
      initState = 'ok';
      return initState;
    }

    if (handle && handle.queryPermission) {
      try {
        const p = await handle.queryPermission({ mode: 'readwrite' });
        if (p === 'granted') {
          adapter = 'fsa';
          root = handle;
          // 以实时文件夹名为准（仓库文件夹被外部改名也能正确显示）
          rootName = handle.name || path;
          if (handle.name && handle.name !== path) {
            await kvSet('lastRepoPath', handle.name).catch(() => {});
          }
          initState = 'ok';
          return initState;
        }
        // 授权降级：尝试用浏览器内镜像恢复数据
        if (await fsExists('.loomout/repo.json')) {
          adapter = 'idb';
          rootName = path ? path + '（本地镜像）' : '本地镜像仓库';
          initState = 'mirror';
          return initState;
        }
        rootName = path;
        initState = 'restorable';
        return initState;
      } catch (e) { /* 句柄失效 */ }
    }

    // 旧版本兼容：lastRepoIdb
    if (await kvGet('lastRepoIdb').catch(() => null)) {
      adapter = 'idb';
      rootName = '本地虚拟仓库（浏览器内）';
      initState = 'ok';
      return initState;
    }
    initState = false;
    return initState;
  }

  function isFSA() { return adapter === 'fsa'; }
  function getAdapter() { return adapter; }
  function getRootName() { return rootName; }
  function getRoot() { return root; }
  function getInitState() { return initState; }
  function isRestorable() { return initState === 'restorable'; }
  function isMirrorMode() { return initState === 'mirror'; }

  async function pickRepoFolder() {
    if (!window.showDirectoryPicker) return null;
    try {
      return await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch (e) {
      if (e && e.name === 'AbortError') return null;
      throw e;
    }
  }

  /** 接管一个文件夹作为仓库；不存在仓库元数据则初始化；随后后台镜像同步 */
  async function adoptFolder(handle, pathName) {
    root = handle;
    adapter = 'fsa';
    rootName = pathName || (handle.name ? handle.name : '本地文件夹');
    const metaPath = '.loomout/repo.json';
    if (!(await fsaExists(metaPath))) {
      const hasBooks = (await fsaResolve('books', 'dir', false).catch(() => null)) !== null;
      const meta = JSON.stringify({
        app: 'loomout', name: rootName, version: 1, createdAt: new Date().toISOString(),
      }, null, 2);
      if (hasBooks) {
        // 已有文稿数据但缺元数据（如手动复制的备份文件夹）→ 补建元数据
        await fsaWriteText(metaPath, meta);
        await fsaWriteText('.loomout/settings.json', JSON.stringify(defaultSettings(), null, 2));
      } else {
        // 全新空文件夹 → 初始化
        await fsaWriteText(metaPath, meta);
        await fsaWriteText('.loomout/settings.json', JSON.stringify(defaultSettings(), null, 2));
        await fsaResolve('books', 'dir', true);
      }
    }
    await kvSet('lastRepoMode', 'fsa');
    try { await kvSet('lastRepoHandle', handle); } catch (e) { console.warn('句柄暂存失败（不影响本次使用）', e); }
    await kvSet('lastRepoPath', rootName);
    await kvDel('lastRepoIdb');
    initState = 'ok';
    // 后台把文件夹内容同步进镜像（时间感知，不阻塞进入）
    syncFolderToMirror().catch(e => console.warn('镜像同步失败', e));
    return true;
  }

  /** 一键重新连接上次的文件夹（需用户手势触发） */
  async function tryRestoreFolder() {
    const handle = await kvGet('lastRepoHandle').catch(() => null);
    if (!handle || !handle.requestPermission) return false;
    let p;
    try { p = await handle.requestPermission({ mode: 'readwrite' }); }
    catch (e) { return false; }
    if (p !== 'granted') return false;
    const path = (await kvGet('lastRepoPath').catch(() => null)) || handle.name || '';
    await adoptFolder(handle, path);
    return true;
  }

  /** 使用 IDB 虚拟仓库（保留文件夹句柄，随时可切回） */
  async function useIdbRepo() {
    adapter = 'idb';
    rootName = '本地虚拟仓库（浏览器内）';
    if (!(await idbExists('.loomout/repo.json'))) {
      await idbWriteText('.loomout/repo.json', JSON.stringify({
        app: 'loomout', name: rootName, version: 1, createdAt: new Date().toISOString(),
      }, null, 2));
      await idbWriteText('.loomout/settings.json', JSON.stringify(defaultSettings(), null, 2));
    }
    await kvSet('lastRepoMode', 'idb');
    await kvDel('lastRepoIdb');
    initState = 'ok';
    return true;
  }

  async function forgetRepo() {
    await kvDel('lastRepoHandle');
    await kvDel('lastRepoPath');
    await kvDel('lastRepoMode');
    await kvDel('lastRepoIdb');
    root = null;
    adapter = null;
    initState = false;
  }

  /* ---------------- 设置 ---------------- */
  function defaultSettings() {
    return {
      theme: 'auto',            // 跟随系统（白天余晖 / 夜间池水）
      royaltyPerThousand: 30,
      fontSize: 22,
      lineHeight: 2.0,
      viewMode: 'write',
      autoIndent: false,
      autoParaSpace: false,
      plugins: {},
    };
  }
  async function loadSettings() {
    if (!adapter) return defaultSettings();
    const raw = await op().readText('.loomout/settings.json');
    return Object.assign(defaultSettings(), raw ? JSON.parse(raw) : {});
  }
  async function saveSettings(s) {
    await writeText('.loomout/settings.json', JSON.stringify(s, null, 2));
  }

  /* ---------------- 内部辅助 ---------------- */
  async function fsExists(path) { return (await fsGet(path)) !== null; }

  /* ---------------- 公开 API ---------------- */
  return {
    init,
    isFSA,
    getAdapter,
    getRootName,
    getRoot,
    getInitState,
    isRestorable,
    isMirrorMode,
    pickRepoFolder,
    adoptFolder,
    tryRestoreFolder,
    useIdbRepo,
    forgetRepo,
    // 文件操作
    readText: (rel) => op().readText(cleanRel(rel)),
    writeText,
    readBlob: (rel) => op().readBlob(cleanRel(rel)),
    writeBlob,
    exists: (rel) => op().exists(cleanRel(rel)),
    list: (rel) => op().list(cleanRel(rel)),
    remove,
    listTree: (rel) => op().listTree(cleanRel(rel)),
    loadSettings,
    saveSettings,
  };
})();
