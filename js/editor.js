/* ============================================================
   炉猫写作 Loomout · 核心编辑器
   - 原生 textarea，零重渲染，极致跟手
   - Markdown / Fountain / TXT 三格式 + 实时预览（编辑/分屏/预览）
   - 自动保存：停笔 10 秒（有改动才保存）+ Ctrl+S + 保存按钮
   - 每次保存自动记录写作备份版本
   - 换行自动段首空两格（排版设置开启时）
   - 接近底部自动上提，光标保持在距底部 2/5 处
   - 顶部/底部橡皮筋回弹
   ============================================================ */
window.LM = window.LM || {};

LM.Editor = (function () {
  let book = null;
  let chapter = null;
  let chapters = [];
  let viewMode = 'write';
  let dirty = false;

  let el = null;
  let saveTimer = null, countTimer = null, previewTimer = null, caretTimer = null;
  let onChaptersChanged = null;

  const fmtLabel = { md: 'Markdown', fountain: 'Fountain', txt: 'TXT 纯文本' };
  const AUTOSAVE_MS = 10000;

  function $(id) { return document.getElementById(id); }
  const previewEl = () => $('preview');
  const saveEl = () => $('tb-save');
  const wordsEl = () => $('tb-words');
  const moneyEl = () => $('tb-money');
  const chapterStatEl = () => $('tb-chapter');
  const bookTitleEl = () => $('tb-book-title');
  const fmtBadgeEl = () => $('fmt-badge');

  const escHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function init() {
    el = $('editor');

    el.addEventListener('input', onInput);
    el.addEventListener('blur', () => { if (dirty) saveNow(); });
    el.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('keydown', onKeydown);
    window.addEventListener('beforeunload', () => { if (dirty) saveNow(); });
  }

  /** 绑定顶栏控件（UI 构建完顶栏后调用） */
  function attachTopbar() {
    document.querySelectorAll('#seg-view button').forEach(b => {
      b.addEventListener('click', () => setViewMode(b.dataset.v));
    });
    document.querySelectorAll('#seg-format button').forEach(b => {
      b.addEventListener('click', () => setFormat(b.dataset.f));
    });
    const bind = (id, fn) => { const x = $(id); if (x) x.addEventListener('click', fn); };
    bind('btn-prev-ch', () => stepChapter(-1));
    bind('btn-next-ch', () => stepChapter(1));
    bind('btn-new-ch', () => newChapter());
    bind('btn-save', () => { saveNow(); LM.UI.toast('已保存'); });
  }

  /* ---------------- 键盘 ---------------- */
  function onKeydown(e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveNow();
      return;
    }
    if (document.activeElement !== el) return;

    if (e.key === 'Tab' && viewMode === 'write') {
      e.preventDefault();
      const s = el.selectionStart, t = el.selectionEnd;
      el.value = el.value.slice(0, s) + '  ' + el.value.slice(t);
      el.selectionStart = el.selectionEnd = s + 2;
      onInput();
      return;
    }

    // 排版：开启「段首自动空两格」时，换行后新段落自动缩进（不改动旧段落）
    if (e.key === 'Enter') {
      const st = LM.Session.getSettings();
      if (st && st.autoIndent && chapter && chapter.format !== 'fountain') {
        const before = el.value.slice(0, el.selectionStart);
        const lineStart = before.lastIndexOf('\n') + 1;
        const line = before.slice(lineStart);
        const trimmed = line.trim();
        const isStructure = /^(#{1,6}\s|[-*+]\s|\d+[.、]\s|>\s|```|~~~)/.test(trimmed);
        if (trimmed && !isStructure && !line.startsWith('\u3000\u3000')) {
          e.preventDefault();
          const s = el.selectionStart;
          el.value = el.value.slice(0, s) + '\n\u3000\u3000' + el.value.slice(el.selectionEnd);
          el.selectionStart = el.selectionEnd = s + 3;
          onInput();
          keepCaretVisible();
          return;
        }
      }
      keepCaretVisible();
    }
  }

  /* ---------------- 橡皮筋回弹（顶部/底部） ---------------- */
  let bounceY = 0, bounceTarget = 0, bounceRAF = null, wheelTimer = null;

  function onWheel(e) {
    if (viewMode === 'preview') return;
    const atTop = el.scrollTop <= 0;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    let pull = 0;
    if (atTop && e.deltaY < 0) pull = Math.min(Math.abs(e.deltaY) * 0.45, 26);
    else if (atBottom && e.deltaY > 0) pull = Math.min(e.deltaY * 0.45, 26);
    if (pull) {
      e.preventDefault();
      bounceTarget = Math.max(-60, Math.min(60, bounceTarget + (atTop ? pull : -pull)));
      startBounce();
    } else if (bounceY !== 0) {
      bounceTarget = 0;
      startBounce();
    }
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { if (bounceTarget !== 0) { bounceTarget = 0; startBounce(); } }, 90);
  }

  function startBounce() {
    if (bounceRAF) return;
    bounceRAF = requestAnimationFrame(tickBounce);
  }
  function tickBounce() {
    // 快回弹：高阻尼系数，迅速归位
    bounceY += (bounceTarget - bounceY) * 0.42;
    const area = $('editor-area');
    if (area) area.style.transform = (Math.abs(bounceY) > 0.3) ? 'translateY(' + bounceY.toFixed(2) + 'px)' : '';
    if (Math.abs(bounceY - bounceTarget) < 0.3 && bounceTarget === 0) {
      bounceY = 0;
      bounceRAF = null;
      return;
    }
    bounceRAF = requestAnimationFrame(tickBounce);
  }

  /* ---------------- 光标保持在距底部 2/5 处 ---------------- */
  let mirrorEl = null;
  function caretPixelY() {
    if (!mirrorEl) {
      mirrorEl = document.createElement('div');
      mirrorEl.style.position = 'fixed';
      mirrorEl.style.left = '-9999px';
      mirrorEl.style.top = '0';
      mirrorEl.style.visibility = 'hidden';
      mirrorEl.style.whiteSpace = 'pre-wrap';
      mirrorEl.style.wordBreak = 'break-word';
      document.body.appendChild(mirrorEl);
    }
    const cs = getComputedStyle(el);
    const innerW = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    mirrorEl.style.width = Math.max(innerW, 60) + 'px';
    mirrorEl.style.fontFamily = cs.fontFamily;
    mirrorEl.style.fontSize = cs.fontSize;
    mirrorEl.style.fontWeight = cs.fontWeight;
    mirrorEl.style.lineHeight = cs.lineHeight;
    mirrorEl.style.letterSpacing = cs.letterSpacing;
    mirrorEl.style.padding = '0';
    const text = el.value.slice(0, el.selectionStart);
    mirrorEl.innerHTML = escHtml(text) + '<span id="lmc"></span>';
    const span = mirrorEl.querySelector('#lmc');
    return (span ? span.offsetTop : 0) + parseFloat(cs.paddingTop);
  }

  function keepCaretVisible() {
    if (!el || (viewMode !== 'write' && viewMode !== 'split')) return;
    // 仅在接近底部时计算（省性能）
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 80) return;
    const target = el.clientHeight * 0.6; // 距底部 40%
    const cy = caretPixelY();
    if (cy - el.scrollTop > target) {
      el.scrollTop = Math.max(0, cy - target);
    }
  }

  /* ---------------- 打开书籍 / 章节 ---------------- */
  async function openBook(bookObj, chapterFile) {
    if (dirty) await saveNow();
    book = bookObj;
    chapters = await LM.Books.listChapters(book.folder);
    let target = chapterFile ? chapters.find(c => c.file === chapterFile) : null;
    if (!target) target = chapters[0];
    if (!target) {
      target = await LM.Books.createChapter(book.folder, '', book.format || 'md');
      chapters = await LM.Books.listChapters(book.folder);
    }
    await openChapter(target);
  }

  async function openChapter(meta) {
    if (dirty) await saveNow();
    chapter = meta;
    const content = await LM.Books.readChapter(book.folder, meta.file);
    el.value = content;
    dirty = false;
    setSave('已保存');
    syncToolbar();
    renderPreview(true);
    updateCounts();
    updateChapterStat();
    updateBookTitle();
    if (onChaptersChanged) onChaptersChanged(meta.file);
    LM.Session.setChapter(LM.Storage.getRootName(), meta.file);
    el.focus();
  }

  async function reloadChapterList() {
    chapters = await LM.Books.listChapters(book.folder);
    // 结构重排可能改文件名 → 按标题+格式重定位当前章节
    if (chapter) {
      const hit = chapters.find(c => c.title === chapter.title && c.format === chapter.format)
        || chapters.find(c => c.file === chapter.file);
      if (hit && hit.file !== chapter.file) {
        chapter = hit;
        syncToolbar();
        LM.Session.setChapter(LM.Storage.getRootName(), hit.file);
      }
    }
    if (onChaptersChanged) onChaptersChanged(chapter ? chapter.file : null);
  }

  /* ---------------- 输入流 ---------------- */
  function onInput() {
    dirty = true;
    setSave('未保存');
    clearTimeout(countTimer);
    countTimer = setTimeout(updateCounts, 300);
    if (viewMode !== 'write') {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => renderPreview(false), 250);
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveNow(), AUTOSAVE_MS);
    clearTimeout(caretTimer);
    caretTimer = setTimeout(keepCaretVisible, 120);
  }

  async function saveNow() {
    clearTimeout(saveTimer);
    if (!book || !chapter || !dirty) return;
    setSave('保存中…');
    try {
      await LM.Books.writeChapter(book.folder, chapter.file, el.value);
      dirty = false;
      const d = new Date();
      setSave('已保存 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'));
      LM.History.record(book.folder, chapter.file, el.value);
    } catch (e) {
      setSave('保存失败');
      LM.UI.toast('保存失败：' + e.message, 'err');
    }
  }

  function setSave(text) {
    const s = saveEl();
    if (!s) return;
    s.textContent = text;
    s.classList.toggle('dirty', text === '未保存' || text === '保存中…');
  }

  /* ---------------- 预览 ---------------- */
  function renderPreview(force) {
    if (!chapter) return;
    const p = previewEl();
    if (!p) return;
    const content = el.value;
    let html;
    try {
      if (chapter.format === 'fountain') html = LM.Fountain.render(content);
      else if (chapter.format === 'txt') html = '<pre class="txt-body">' + escHtml(content) + '</pre>';
      else html = marked.parse(content, { gfm: true, breaks: true });
    } catch (e) {
      html = '<p style="color:var(--text-3)">预览渲染失败</p>';
    }
    p.innerHTML = '<div class="page-col md-body">' + html + '</div>';
    if (force || viewMode === 'preview' || viewMode === 'split') {
      p.classList.toggle('hidden', viewMode !== 'preview' && viewMode !== 'split');
    }
  }

  function setViewMode(m) {
    if (m === 'split') m = 'preview'; // 已移除分屏，统一走预览
    viewMode = m;
    const area = $('editor-area');
    const p = previewEl();
    if (!p) return;
    p.classList.toggle('hidden', m === 'write');
    if (m !== 'write') renderPreview(true);
    syncToolbar();
  }

  /* ---------------- 格式切换（快速：直写新文件 + 单次渲染） ---------------- */
  async function setFormat(f) {
    if (!book || !chapter || chapter.format === f) return;
    const oldFile = chapter.file;
    try {
      chapter = await LM.Books.changeChapterFormat(book.folder, oldFile, f, el.value);
    } catch (e) {
      LM.UI.toast('格式切换失败：' + e.message, 'err');
      return;
    }
    chapters = chapters.map(c => c.file === oldFile ? chapter : c);
    // 切换到预览，让格式效果立即可见
    if (viewMode === 'write') setViewMode('preview');
    else { syncToolbar(); renderPreview(true); }
    updateChapterStat();
    if (onChaptersChanged) onChaptersChanged(chapter.file);
    LM.UI.toast('已切换为 ' + fmtLabel[f] + ' 语法');
  }

  /* ---------------- 章节导航 ---------------- */
  function stepChapter(dir) {
    if (!chapters.length || !chapter) return;
    const idx = chapters.findIndex(c => c.file === chapter.file);
    const target = chapters[idx + dir];
    if (target) openChapter(target);
  }

  async function newChapter() {
    if (!book) return;
    const title = await LM.UI.prompt('新章节标题', '第' + (chapters.length + 1) + '章');
    if (title === null) return;
    // 新章节默认 TXT 纯文本模式
    const meta = await LM.Books.createChapter(book.folder, title, 'txt');
    chapters = await LM.Books.listChapters(book.folder);
    await openChapter(meta);
    LM.UI.toast('新章节已创建（TXT）');
  }

  /* ---------------- 统计 ---------------- */
  function updateCounts() {
    if (!el) return;
    const w = wordsEl(), m = moneyEl();
    const { total } = LM.Parse.countWords(el.value);
    if (w) w.innerHTML = '<b>' + total.toLocaleString() + '</b> 字';
    const settings = LM.Session.getSettings();
    const rate = (settings && settings.royaltyPerThousand) || 30;
    const money = total / 1000 * rate;
    if (m) m.innerHTML = '<b>' + money.toFixed(1) + '</b> 元';
  }

  function updateChapterStat() {
    const c = chapterStatEl();
    if (!c || !chapter) return;
    const idx = chapters.findIndex(x => x.file === chapter.file);
    c.innerHTML = '第 <b>' + (idx + 1) + '</b> / ' + chapters.length + ' 章';
  }

  function updateBookTitle() {
    const t = bookTitleEl();
    if (t && book) t.textContent = book.title;
  }

  function syncToolbar() {
    const segV = document.querySelector('#seg-view');
    if (segV) segV.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === viewMode));
    const segF = document.querySelector('#seg-format');
    if (segF) segF.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.f === (chapter ? chapter.format : 'md')));
    const badge = fmtBadgeEl();
    if (badge) badge.textContent = chapter ? '.' + (chapter.format === 'fountain' ? 'fountain' : chapter.format === 'txt' ? 'txt' : 'md') : '';
  }

  function currentChapter() { return chapter; }
  function currentBook() { return book; }
  function isDirty() { return dirty; }
  function getViewMode() { return viewMode; }
  function getValue() { return el ? el.value : ''; }

  return {
    init, attachTopbar, openBook, openChapter, reloadChapterList, saveNow,
    setViewMode, setFormat, newChapter, stepChapter,
    currentChapter, currentBook, isDirty, updateCounts, getViewMode, getValue,
    set onChaptersChanged(v) { onChaptersChanged = v; },
  };
})();
