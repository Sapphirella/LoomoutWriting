/* ============================================================
   炉猫写作 Loomout · 书籍 / 章节 / 卷 数据层
   文件夹式存放：
   books/<书名-slug-id>/
     ├── book.json          书籍元数据（书名/作者/简介）
     ├── volumes.json       卷结构：{ volumes: [{name, chapters:[文件名]}] }
     └── chapters/
         ├── 0001-第一章.txt
         └── 0002-第二章.md
   卷是纯元数据分组（不移动文件）；书名与文件夹名双向同步；
   支持章节/整卷转移到其他书。
   ============================================================ */
window.LM = window.LM || {};

LM.Books = (function () {
  const S = () => LM.Storage;

  const now = () => new Date().toISOString();
  const pad4 = (n) => String(n).padStart(4, '0');
  const fmtExt = (f) => (f === 'fountain' ? 'fountain' : f === 'txt' ? 'txt' : 'md');

  function slug(s) {
    return (s || '').trim()
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'book';
  }

  /** 解析章节文件名 0001-标题.md → {file, n, title, format} */
  function parseChapterFile(file) {
    const m = file.match(/^(\d+)-(.*)\.([^.]+)$/);
    if (!m) return { file, n: 0, title: file, format: 'md' };
    return {
      file,
      n: parseInt(m[1], 10),
      title: m[2],
      format: m[3] === 'fountain' ? 'fountain' : m[3] === 'txt' ? 'txt' : 'md',
    };
  }
  const chapterPath = (folder, file) => 'books/' + folder + '/chapters/' + file;

  /* ---------------- 卷（volumes.json 元数据） ---------------- */
  async function readVolumes(folder) {
    const raw = await S().readText('books/' + folder + '/volumes.json');
    return raw ? JSON.parse(raw) : { volumes: [] };
  }
  async function writeVolumes(folder, v) {
    await S().writeText('books/' + folder + '/volumes.json', JSON.stringify(v, null, 2));
  }
  /** 章节改名/换格式后同步卷引用 */
  async function fixVolRefs(folder, oldFile, newFile) {
    const vols = await readVolumes(folder);
    let changed = false;
    for (const v of vols.volumes) {
      const i = v.chapters.indexOf(oldFile);
      if (i >= 0) { v.chapters[i] = newFile; changed = true; }
    }
    if (changed) await writeVolumes(folder, vols);
  }
  /** 从所有卷中移除某章节引用 */
  async function removeVolRef(folder, file) {
    const vols = await readVolumes(folder);
    let changed = false;
    for (const v of vols.volumes) {
      const i = v.chapters.indexOf(file);
      if (i >= 0) { v.chapters.splice(i, 1); changed = true; }
    }
    if (changed) await writeVolumes(folder, vols);
  }

  /* ---------------- 书籍 ---------------- */
  function expectedFolder(book) { return slug(book.title) + '-' + (book.id || '').slice(-5); }

  /** 文件夹被外部改名 → 用文件夹名同步书名 */
  async function syncTitleFromFolder(book, folder) {
    if (folder === expectedFolder(book)) return book;
    let title = folder.replace(/-\w{5}$/, '');
    if (!title || title === folder) title = folder;
    book.title = title;
    await S().writeText('books/' + folder + '/book.json', JSON.stringify(book, null, 2));
    return book;
  }

  async function listBooks() {
    const dirs = await S().list('books');
    const books = [];
    for (const d of dirs) {
      if (d.kind !== 'dir') continue;
      const raw = await S().readText('books/' + d.name + '/book.json');
      if (!raw) continue;
      try {
        const book = JSON.parse(raw);
        book.folder = d.name;
        await syncTitleFromFolder(book, d.name);
        books.push(book);
      } catch (e) { /* 跳过损坏的书籍 */ }
    }
    books.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return books;
  }

  async function createBook(title, format) {
    const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const folder = slug(title) + '-' + id.slice(-5);
    const t = now();
    const f = fmtExt(format); // txt 为默认
    const book = {
      id, title: title || '未命名书籍', author: '', intro: '',
      format: f === 'fountain' ? 'fountain' : f === 'txt' ? 'txt' : 'md',
      createdAt: t, updatedAt: t,
    };
    await S().writeText('books/' + folder + '/book.json', JSON.stringify(book, null, 2));
    await S().writeText('books/' + folder + '/chapters/0001-' + (f === 'fountain' ? '第一场' : '第一章') + '.' + f, '');
    return { ...book, folder };
  }

  async function loadBook(folder) {
    const raw = await S().readText('books/' + folder + '/book.json');
    if (!raw) throw new Error('书籍数据缺失: ' + folder);
    const book = JSON.parse(raw);
    book.folder = folder;
    await syncTitleFromFolder(book, folder);
    return book;
  }

  async function updateBookMeta(folder, patch) {
    const book = await loadBook(folder);
    Object.assign(book, patch, { updatedAt: now() });
    await S().writeText('books/' + folder + '/book.json', JSON.stringify(book, null, 2));
    return book;
  }

  /** 修改书名 → 文件夹同步改名 */
  async function renameBook(folder, newTitle) {
    const book = await loadBook(folder);
    book.title = (newTitle || '').trim() || book.title;
    const newFolder = expectedFolder(book);
    if (newFolder !== folder) {
      const tree = await S().listTree('books/' + folder);
      for (const item of tree) {
        if (item.kind !== 'file') continue;
        const content = await S().readText('books/' + folder + '/' + item.path);
        await S().writeText('books/' + newFolder + '/' + item.path, content);
      }
      await S().writeText('books/' + newFolder + '/book.json', JSON.stringify(book, null, 2));
      await S().remove('books/' + folder);
    } else {
      await S().writeText('books/' + folder + '/book.json', JSON.stringify(book, null, 2));
    }
    return { ...book, folder: newFolder };
  }

  async function deleteBook(folder) {
    await S().remove('books/' + folder);
  }

  /* ---------------- 章节 ---------------- */
  async function listChapters(folder) {
    const files = await S().list('books/' + folder + '/chapters');
    const chs = files
      .filter(f => f.kind === 'file')
      .map(f => parseChapterFile(f.name))
      .sort((a, b) => a.n - b.n);
    return chs;
  }

  /** 结构化列表：未分卷章节在前，随后是各卷（卷头 + 卷内章节） */
  async function listStructure(folder) {
    const all = await listChapters(folder);
    const vols = (await readVolumes(folder)).volumes;
    const inVol = new Set();
    vols.forEach(v => v.chapters.forEach(f => inVol.add(f)));
    const items = [];
    all.forEach(c => { if (!inVol.has(c.file)) items.push({ kind: 'ch', ...c, volume: null }); });
    vols.forEach(v => {
      const exist = v.chapters.filter(f => all.some(c => c.file === f));
      items.push({ kind: 'vol', name: v.name, chapterCount: exist.length });
      exist.forEach(f => {
        const c = all.find(x => x.file === f);
        if (c) items.push({ kind: 'ch', ...c, volume: v.name });
      });
    });
    return items;
  }

  async function readChapter(folder, file) {
    const content = await S().readText(chapterPath(folder, file));
    return content === null ? '' : content;
  }

  async function writeChapter(folder, file, content) {
    await S().writeText(chapterPath(folder, file), content);
    await updateBookMeta(folder, {}); // 刷新 updatedAt
  }

  async function createChapter(folder, title, format) {
    const chs = await listChapters(folder);
    const n = chs.length ? Math.max(...chs.map(c => c.n)) + 1 : 1;
    const file = pad4(n) + '-' + (title || ('第' + n + '章')) + '.' + fmtExt(format);
    await S().writeText(chapterPath(folder, file), '');
    // 追加到最后一个卷（如有）
    const vols = await readVolumes(folder);
    if (vols.volumes.length) {
      vols.volumes[vols.volumes.length - 1].chapters.push(file);
      await writeVolumes(folder, vols);
    }
    await updateBookMeta(folder, {});
    return parseChapterFile(file);
  }

  /** 重命名章节（保留序号与格式） */
  async function renameChapter(folder, file, newTitle) {
    const meta = parseChapterFile(file);
    const nfile = pad4(meta.n) + '-' + newTitle + '.' + fmtExt(meta.format);
    if (nfile === file) return meta;
    const content = await readChapter(folder, file);
    await S().writeText(chapterPath(folder, nfile), content);
    await S().remove(chapterPath(folder, file));
    await fixVolRefs(folder, file, nfile);
    await updateBookMeta(folder, {});
    return parseChapterFile(nfile);
  }

  /** 修改章节格式（txt ↔ md ↔ fountain）：重写扩展名。传入 content 时免二次读盘 */
  async function changeChapterFormat(folder, file, format, content) {
    const meta = parseChapterFile(file);
    const nfile = pad4(meta.n) + '-' + meta.title + '.' + fmtExt(format);
    if (nfile === file) return meta;
    const body = content !== undefined
      ? content
      : await readChapter(folder, file);
    await S().writeText(chapterPath(folder, nfile), body);
    await S().remove(chapterPath(folder, file));
    await fixVolRefs(folder, file, nfile);
    await updateBookMeta(folder, {});
    return parseChapterFile(nfile);
  }

  async function deleteChapter(folder, file) {
    await S().remove(chapterPath(folder, file));
    const items = (await listStructure(folder)).filter(i => !(i.kind === 'ch' && i.file === file));
    await applyStructure(folder, items);
  }

  /** 上移 / 下移（同组内交换；组 = 未分卷 或 同一卷） */
  async function moveChapter(folder, file, dir) {
    const items = await listStructure(folder);
    const idx = items.findIndex(i => i.kind === 'ch' && i.file === file);
    if (idx < 0) return null;
    const target = idx + dir;
    if (target < 0 || target >= items.length) return null;
    const a = items[idx], b = items[target];
    if (b.kind !== 'ch' || (a.volume || null) !== (b.volume || null)) return null;
    const arr = items.slice();
    arr[idx] = b; arr[target] = a;
    await applyStructure(folder, arr);
    return true;
  }

  /**
   * 按给定顺序应用结构：全局重编号 + 重建卷（卷头之后的章节归入该卷）
   * items = [{kind:'vol', name} | {kind:'ch', file, ...}]
   */
  async function applyStructure(folder, items) {
    const order = [];
    let cur = null;
    const newVols = [];
    for (const it of items) {
      if (it.kind === 'vol') {
        cur = { name: it.name, chapters: [] };
        newVols.push(cur);
      } else {
        const meta = parseChapterFile(it.file);
        order.push({ file: it.file, title: meta.title, format: meta.format, volume: cur ? cur.name : null });
      }
    }
    for (let i = 0; i < order.length; i++) {
      const o = order[i];
      const want = pad4(i + 1) + '-' + o.title + '.' + fmtExt(o.format);
      if (o.file !== want) {
        const content = await readChapter(folder, o.file);
        await S().writeText(chapterPath(folder, want), content);
        await S().remove(chapterPath(folder, o.file));
        o.file = want;
      }
    }
    for (const v of newVols) {
      v.chapters = order.filter(o => o.volume === v.name).map(o => o.file);
    }
    await writeVolumes(folder, { volumes: newVols });
    await updateBookMeta(folder, {});
  }

  /* ---------------- 卷操作 ---------------- */
  async function createVolume(folder, name) {
    const vols = await readVolumes(folder);
    vols.volumes.push({ name, chapters: [] });
    await writeVolumes(folder, vols);
    await updateBookMeta(folder, {});
    return { name, chapters: [] };
  }
  async function renameVolume(folder, oldName, newName) {
    const vols = await readVolumes(folder);
    for (const v of vols.volumes) if (v.name === oldName) v.name = newName;
    await writeVolumes(folder, vols);
    await updateBookMeta(folder, {});
  }
  async function deleteVolume(folder, name) {
    const vols = await readVolumes(folder);
    vols.volumes = vols.volumes.filter(v => v.name !== name);
    await writeVolumes(folder, vols); // 卷内章节回到未分卷
    await updateBookMeta(folder, {});
  }
  /** 把结构化列表切成「块」：卷=卷头+卷内章节；未分卷章节=连续根章节 */
  function groupBlocks(items) {
    const blocks = [];
    let i = 0;
    while (i < items.length) {
      if (items[i].kind === 'vol') {
        const name = items[i].name;
        let k = i + 1;
        while (k < items.length && items[k].kind === 'ch' && items[k].volume === name) k++;
        blocks.push(items.slice(i, k));
        i = k;
      } else {
        let k = i;
        while (k < items.length && items[k].kind === 'ch' && items[k].volume === null) k++;
        blocks.push(items.slice(i, k));
        i = k;
      }
    }
    return blocks;
  }

  /** 卷上移/下移（整卷含章节一起移动，卷内顺序不变） */
  async function moveVolume(folder, name, dir) {
    const items = await listStructure(folder);
    const blocks = groupBlocks(items);
    const bi = blocks.findIndex(b => b[0].kind === 'vol' && b[0].name === name);
    if (bi < 0) return null;
    const target = bi + dir;
    if (target < 0 || target >= blocks.length) return null;
    const arr = blocks.slice();
    const tmp = arr[bi]; arr[bi] = arr[target]; arr[target] = tmp;
    await applyStructure(folder, arr.flat());
    return true;
  }

  /* ---------------- 转移到其他书 ---------------- */
  async function moveChapterToBook(srcFolder, file, targetFolder) {
    const content = await readChapter(srcFolder, file);
    const tchs = await listChapters(targetFolder);
    const n = tchs.length ? Math.max(...tchs.map(c => c.n)) + 1 : 1;
    const meta = parseChapterFile(file);
    const nfile = pad4(n) + '-' + meta.title + '.' + fmtExt(meta.format);
    await S().writeText(chapterPath(targetFolder, nfile), content);
    const tvols = await readVolumes(targetFolder);
    if (tvols.volumes.length) {
      tvols.volumes[tvols.volumes.length - 1].chapters.push(nfile);
      await writeVolumes(targetFolder, tvols);
    }
    await S().remove(chapterPath(srcFolder, file));
    await removeVolRef(srcFolder, file);
    await updateBookMeta(targetFolder, {});
    await updateBookMeta(srcFolder, {});
    return parseChapterFile(nfile);
  }

  /** 整卷转移到其他书（含卷内全部章节，卷内顺序不变） */
  async function moveVolumeToBook(srcFolder, volName, targetFolder) {
    const items = await listStructure(srcFolder);
    const chs = items.filter(i => i.kind === 'ch' && i.volume === volName);
    for (const c of chs) {
      await moveChapterToBook(srcFolder, c.file, targetFolder);
    }
    await deleteVolume(srcFolder, volName);
    await applyStructure(srcFolder, await listStructure(srcFolder)); // 重排序号
    return chs.length;
  }

  /* ---------------- 导入 ---------------- */
  /** 把解析出的章节追加到书里（自动应用排版默认设置，追加到最后一个卷） */
  async function importChapters(folder, parsed) {
    const chs = await listChapters(folder);
    let n = chs.length ? Math.max(...chs.map(c => c.n)) : 0;
    let count = 0;
    const st = await S().loadSettings();
    const vols = await readVolumes(folder);
    const appended = [];
    for (const c of parsed.chapters) {
      n++;
      const title = c.title || '导入章节 ' + n;
      const file = pad4(n) + '-' + title + '.' + fmtExt(c.format || parsed.format);
      let content = c.content || '';
      if (st.autoIndent) content = LM.Typeset.indentParagraphs(content);
      if (st.autoParaSpace) content = LM.Typeset.addParaSpacing(content);
      await S().writeText(chapterPath(folder, file), content);
      appended.push(file);
      count++;
    }
    if (vols.volumes.length && appended.length) {
      vols.volumes[vols.volumes.length - 1].chapters.push(...appended);
      await writeVolumes(folder, vols);
    }
    await updateBookMeta(folder, {});
    return count;
  }

  return {
    listBooks, createBook, loadBook, updateBookMeta, renameBook, deleteBook,
    listChapters, listStructure, readChapter, writeChapter, createChapter,
    renameChapter, changeChapterFormat, deleteChapter, moveChapter,
    createVolume, renameVolume, deleteVolume, moveVolume,
    moveChapterToBook, moveVolumeToBook,
    importChapters, parseChapterFile, applyStructure,
  };
})();
