/* ============================================================
   炉猫写作 Loomout · 写作备份记录
   每次自动保存都会留下一个版本，可随时恢复 / 对比
   存放位置：<repo>/backups/<书籍>/<章节名(不含扩展名)>/<时间戳>.md
   按「文件名不带扩展名」索引 → 章节切换 md/fountain/txt 格式时备份不丢失
   ============================================================ */
window.LM = window.LM || {};

LM.History = (function () {
  const S = () => LM.Storage;
  const BASE = 'backups';
  const PER_CHAPTER = 30;   // 每章节最多保留的版本数
  const GLOBAL = 500;       // 全仓库最多版本数

  let queue = Promise.resolve(); // 串行化写入，避免并发覆盖索引

  const keyOf = (chapterFile) => String(chapterFile).replace(/\.[^.]+$/, '');

  async function readIndex() {
    const raw = await S().readText(BASE + '/index.json');
    return raw ? JSON.parse(raw) : { entries: [] };
  }
  async function writeIndex(ix) {
    await S().writeText(BASE + '/index.json', JSON.stringify(ix, null, 2));
  }

  /** 记录一个版本（自动去重：内容与上一版本相同则跳过） */
  function record(bookFolder, chapterFile, content) {
    queue = queue
      .then(() => doRecord(bookFolder, chapterFile, content))
      .catch(e => console.warn('备份记录失败', e));
    return queue;
  }

  async function doRecord(bookFolder, chapterFile, content) {
    if (content == null) return;
    const ix = await readIndex();
    const key = bookFolder + '/' + keyOf(chapterFile);
    const mine = ix.entries.filter(e => e.key === key).sort((a, b) => b.ts - a.ts);
    if (mine.length) {
      const last = await S().readText(mine[0].path).catch(() => null);
      if (last === content) return; // 内容无变化，不重复记录
    }
    const ts = Date.now();
    const relDir = BASE + '/' + bookFolder + '/' + keyOf(chapterFile);
    const path = relDir + '/' + ts + '.md';
    await S().writeText(path, content);
    ix.entries.push({
      key, book: bookFolder, chapter: keyOf(chapterFile), ts, path,
      words: LM.Parse.countWords(content).total,
    });
    // 章节内版本上限：删除最旧的
    const mineAll = ix.entries.filter(e => e.key === key).sort((a, b) => a.ts - b.ts);
    const excess = mineAll.length - PER_CHAPTER;
    for (let i = 0; i < excess; i++) {
      await S().remove(mineAll[i].path).catch(() => {});
      ix.entries = ix.entries.filter(e => e !== mineAll[i]);
    }
    // 全局版本上限：删除最旧的
    if (ix.entries.length > GLOBAL) {
      const olds = ix.entries.slice().sort((a, b) => a.ts - b.ts).slice(0, ix.entries.length - GLOBAL);
      for (const o of olds) {
        await S().remove(o.path).catch(() => {});
        ix.entries = ix.entries.filter(e => e !== o);
      }
    }
    await writeIndex(ix);
  }

  function matches(e, bookFolder, chapterFile) {
    if (e.book !== bookFolder) return false;
    const k = keyOf(chapterFile);
    return e.chapter === k || e.chapter === chapterFile; // 兼容旧索引
  }

  /** 列出某章节的备份版本（新→旧） */
  async function list(bookFolder, chapterFile) {
    const ix = await readIndex();
    return ix.entries
      .filter(e => matches(e, bookFolder, chapterFile))
      .sort((a, b) => b.ts - a.ts);
  }

  /** 读取某个版本的内容（不写入章节） */
  async function readContent(bookFolder, chapterFile, ts) {
    const ix = await readIndex();
    const e = ix.entries.find(x => matches(x, bookFolder, chapterFile) && x.ts === ts);
    if (!e) throw new Error('找不到该备份记录');
    const content = await S().readText(e.path);
    if (content === null) throw new Error('备份文件已丢失');
    return content;
  }

  /** 恢复某个版本到章节 */
  async function restore(bookFolder, chapterFile, ts) {
    const content = await readContent(bookFolder, chapterFile, ts);
    await LM.Books.writeChapter(bookFolder, chapterFile, content);
    return content;
  }

  return { record, list, readContent, restore };
})();
