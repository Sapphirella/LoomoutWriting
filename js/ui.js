/* ============================================================
   炉猫写作 Loomout · UI 层
   - 启动页两步流程：① 选择存储文件夹 → ② 新建/导入入口
   - 主界面：单行顶栏 / 极简纯文字底栏（点击呼出面板）
   - 沉浸模式：鼠标靠近上边缘→显现顶栏；靠近下边缘→显现底栏
     （带迟滞阈值，避免第一行打字误触发）
   - 插件管理（设置内）/ 备份版本对比 / Toast / Modal / Prompt
   ============================================================ */
window.LM = window.LM || {};

/* ---------- 会话记忆（localStorage） ---------- */
LM.Session = {
  key: 'loomout-session',
  get() {
    try { return JSON.parse(localStorage.getItem(this.key) || '{}'); } catch (e) { return {}; }
  },
  save(s) { localStorage.setItem(this.key, JSON.stringify(s)); },
  getBook(repoKey) { const s = this.get(); return (s.books || {})[repoKey]; },
  setBook(repoKey, folder) {
    const s = this.get(); s.books = s.books || {};
    const prev = s.books[repoKey];
    s.books[repoKey] = { folder, chapter: prev && prev.folder === folder ? prev.chapter : null };
    this.save(s);
  },
  getChapter(repoKey) { const s = this.get(); const b = (s.books || {})[repoKey]; return b ? b.chapter : null; },
  setChapter(repoKey, file) {
    const s = this.get(); s.books = s.books || {}; const b = s.books[repoKey] || {}; b.chapter = file; s.books[repoKey] = b; this.save(s);
  },
  getSettings() { return this.get().settings || null; },
  setSettings(s) { const x = this.get(); x.settings = s; this.save(x); },
};

/* ---------- UI ---------- */
LM.UI = (function () {
  const $ = (id) => document.getElementById(id);
  let launchEl, appEl, topbarEl, dockEl, panelEl, toastRoot;
  let settings = null;
  let repoReady = false;
  let pinned = null;
  let lastY = window.innerHeight / 2;
  let edgeMode = null;
  let edgeTimer = null;

  /* ---------------- 常量 ---------------- */
  const DOCK_ITEMS = [
    { id: 'books', label: '书架' },
    { id: 'chapters', label: '章节' },
    { id: 'world', label: '设定台', soon: true },
    { id: 'outline', label: '大纲', soon: true },
    { id: 'notes', label: '灵感', soon: true },
    { id: 'ai', label: 'Agent', soon: true },
    { id: 'audio', label: '音频', soon: true },
    { id: 'tools', label: '工具', soon: true },
    { id: 'typeset', label: '排版' },
    { id: 'backup', label: '备份' },
    { id: 'export', label: '导出' },
    { id: 'settings', label: '设置' },
  ];
  const SOON_INFO = {
    world: ['设定台', '人物库 / 地点库 / 势力体系 / 世界观 / 物件 / 事件 / 文风 / AI规则 / 遗留问题 —— 模块化卡片式管理，可拖拽排序、折叠、置顶。'],
    outline: ['大纲系统', '全书结构分析视图（角色出场统计、剧情线分布热力、章节要素标色）+ 拖拽式节点画布（无限画布、缩放、平移）。'],
    notes: ['灵感便签', '随时捕获灵感碎片，支持分类、标签与快速检索，写作时悬浮取用。'],
    ai: ['梦游学家 Agent', '接入 DeepSeek API 的写作助手：文风锁定、人物记忆、OOC 约束，支持续写、润色、扩写、缩写、修 Bug。'],
    audio: ['音频播放', '全局悬浮迷你播放器：本地音乐轮播、白噪音常驻播放、后台播放。'],
    tools: ['工具集', '写作统计、书签、模板、导出格式等小工具集合，规划中。'],
  };

  /* ---------------- 启动 ---------------- */
  async function boot() {
    launchEl = $('launch');
    appEl = $('app');
    topbarEl = $('topbar');
    dockEl = $('dock');
    panelEl = $('dock-panel');
    toastRoot = $('toast-root');

    const state = await LM.Storage.init();
    // state: 'ok' | 'mirror' | 'restorable' | false
    repoReady = state === 'ok' || state === 'mirror';

    settings = await LM.Storage.loadSettings();
    // 旧主题迁移：只保留 auto / 余晖 / 池水
    if (!['auto', 'afterglow', 'afterglow-dark'].includes(settings.theme)) settings.theme = 'auto';
    const sess = LM.Session.getSettings();
    if (sess) settings = Object.assign(settings, sess);
    if (!['auto', 'afterglow', 'afterglow-dark'].includes(settings.theme)) settings.theme = 'auto';
    applySettings();
    buildTopbar();
    buildDock();
    bindGlobal();

    if (state === 'ok') {
      enterApp(true);
    } else if (state === 'mirror') {
      enterApp(true);
      setTimeout(() => toast('已用浏览器内镜像恢复全部数据（文件夹授权待恢复，可在设置中重新连接）'), 900);
    } else {
      renderLaunch();
    }
    LM.Editor.attachTopbar();
  }

  function applySettings() {
    const t = settings.theme || 'auto';
    document.documentElement.dataset.theme = resolveTheme(t);
    document.documentElement.style.setProperty('--fs', (settings.fontSize || 22) + 'px');
    document.documentElement.style.setProperty('--lh', settings.lineHeight || 2.0);
  }

  /** 解析主题：auto → 跟随系统（白天余晖 / 夜间池水） */
  function resolveTheme(t) {
    if (t === 'afterglow') return 'afterglow';
    if (t === 'afterglow-dark') return 'afterglow-dark';
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return dark ? 'afterglow-dark' : 'afterglow';
  }

  async function saveSettings(patch) {
    Object.assign(settings, patch);
    applySettings();
    LM.Session.setSettings(settings);
    await LM.Storage.saveSettings(settings);
  }

  /* ============================================================
     启动页（两步：① 选仓库 → ② 入口）
     ============================================================ */
  function renderLaunch() {
    appEl.classList.add('hidden');
    launchEl.classList.remove('hidden');
    applyEdge(null);
    const fsa = !!window.showDirectoryPicker;
    const rootName = LM.Storage.getRootName();

    if (!repoReady) {
      const restorable = LM.Storage.isRestorable();
      const lastRepo = LM.Storage.getRootName();
      launchEl.innerHTML = `
        <div class="launch-card">
          <div class="launch-logo" aria-hidden="true">${logoMark()}</div>
          <div class="launch-title">炉猫写作<span class="en">LOOMOUT</span></div>
          <div class="launch-tagline">${restorable ? '欢迎回来 · 继续你的写作' : '先选择你的写作仓库'}</div>

          ${restorable ? `
          <div class="repo-card restore-card">
            <div class="repo-icon">🗄️</div>
            <div class="repo-meta">
              <div class="k">上次的仓库</div>
              <div class="v">${esc(lastRepo)}</div>
            </div>
            <div class="repo-actions">
              <button class="pill-btn primary" id="btn-restore-repo">继续使用该仓库</button>
            </div>
          </div>
          ` : ''}

          <div class="repo-pick">
            <div class="rp-note">${restorable
              ? '点击「继续使用该仓库」只需一次授权，即可回到上次的全部文稿；也可以选择其他文件夹或浏览器内置仓库。'
              : '选择已有文稿的文件夹可直接打开（文件夹里的 .md/.json 就是你的数据）；<br>选择空文件夹则创建新仓库。100% 本地存储 + 浏览器内自动镜像。'}</div>
            ${!restorable && fsa ? `<button class="pill-btn primary big" id="btn-pick-repo">选择存储文件夹</button>` : ''}
            ${restorable && fsa ? `<button class="pill-btn big" id="btn-pick-repo">选择其他文件夹</button>` : ''}
            <button class="pill-btn big ${(!fsa && !restorable) ? 'primary' : ''}" id="btn-idb-repo">使用浏览器内置仓库</button>
            ${fsa ? '' : '<div class="launch-note">当前浏览器不支持文件夹访问，可使用内置仓库（功能等价，仍可导出备份）</div>'}
          </div>

          <div class="launch-note" style="margin-top:26px">💾 备份方式二选一：<b>.zip 备份包</b>（导出下载）或 <b>文件夹</b>（导出到文件夹 / 直接选择文件夹打开）</div>
          <button class="pill-btn big import-backup-link" id="btn-import-backup-step1">从备份包导入（.zip）</button>
          ${fsa ? '<button class="pill-btn big import-backup-link" id="btn-open-dir-step1">从文件夹打开…</button>' : ''}
          <div class="launch-note" style="margin-top:8px">注：导入的备份包只能接收 zip 文件。</div>
        </div>
      `;
      $('btn-pick-repo') && $('btn-pick-repo').addEventListener('click', pickRepoFlow);
      $('btn-idb-repo').addEventListener('click', idbRepoFlow);
      $('btn-restore-repo') && $('btn-restore-repo').addEventListener('click', restoreRepoFlow);
      $('btn-import-backup-step1').addEventListener('click', entryImportBackup);
      const openDir = $('btn-open-dir-step1');
      if (openDir) openDir.addEventListener('click', async () => {
        try {
          const handle = await LM.Storage.pickRepoFolder();
          if (!handle) return;
          toast('正在打开文件夹…');
          await LM.Storage.adoptFolder(handle, handle.name);
          repoReady = true;
          settings = Object.assign(settings, await LM.Storage.loadSettings());
          applySettings();
          await enterApp(true);
          toast('已打开文件夹仓库 ✨');
        } catch (e) {
          toast('打开失败：' + e.message, 'err');
        }
      });
      return;
    }

    launchEl.innerHTML = `
      <div class="launch-card">
        <div class="launch-logo" aria-hidden="true">${logoMark()}</div>
        <div class="launch-title">炉猫写作<span class="en">LOOMOUT</span></div>
        <div class="launch-tagline">仓库已就绪 · 开始创作吧</div>

        <div class="repo-card">
          <div class="repo-icon">🗄️</div>
          <div class="repo-meta">
            <div class="k">当前仓库</div>
            <div class="v">${esc(rootName)}</div>
          </div>
          <div class="repo-actions">
            <button class="pill-btn primary" id="btn-back-write">返回写作</button>
            <button class="pill-btn" id="btn-switch-repo">更换仓库</button>
          </div>
        </div>

        <div class="quick-actions">
          <button class="pill-btn big primary" id="btn-new-dated">＋ 新建空白文档（按时间命名）</button>
          <button class="pill-btn big" id="btn-new-book-quick">新建书籍项目…</button>
        </div>

        <div class="entries">
          <button class="entry" id="entry-new">
            <span class="ic">📖</span>
            <div class="t">新建书籍项目</div>
            <div class="d">开启一本新小说，自动建立书架与章节结构</div>
            <span class="go">→</span>
          </button>
          <button class="entry" id="entry-backup">
            <span class="ic">🗜️</span>
            <div class="t">导入完整备份</div>
            <div class="d">从备份包恢复全部书籍、章节与设置</div>
            <span class="go">→</span>
          </button>
          <button class="entry" id="entry-import">
            <span class="ic">📥</span>
            <div class="t">导入外部文档</div>
            <div class="d">支持 .txt .md .docx .fountain，自动拆分章节</div>
            <span class="go">→</span>
          </button>
        </div>

        <div class="launch-note">🔒 全部数据只保存在你的设备上 · 支持一键导出完整备份 · 写作数据文件夹式存放</div>
      </div>
    `;
    $('btn-back-write').addEventListener('click', () => { enterApp(true); toast('欢迎回来 ✨'); });
    $('btn-new-dated').addEventListener('click', entryNewDatedDoc);
    $('btn-new-book-quick').addEventListener('click', entryNewBook);
    $('btn-switch-repo').addEventListener('click', async () => {
      const ok = await confirm('更换仓库', '更换仓库不会删除当前仓库数据，随时可以换回来。继续？');
      if (!ok) return;
      await LM.Storage.forgetRepo();
      repoReady = false;
      renderLaunch();
    });
    $('entry-new').addEventListener('click', entryNewBook);
    $('entry-backup').addEventListener('click', entryImportBackup);
    $('entry-import').addEventListener('click', entryImportDocs);
  }

  function logoMark() {
    return `
      <svg viewBox="0 0 96 96">
        <defs>
          <linearGradient id="logoGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#8C2C34"/>
            <stop offset="1" stop-color="#B4553D"/>
          </linearGradient>
        </defs>
        <rect x="3" y="3" width="90" height="90" rx="29" fill="url(#logoGrad)"/>
        <text x="48" y="64" text-anchor="middle" font-size="42" font-family="'LXGW WenKai','Songti SC',serif" font-weight="700" fill="#FBF3E6">炉</text>
        <g stroke="#FBF3E6" stroke-width="2.6" stroke-linecap="round" fill="none" opacity=".85">
          <path d="M31 70 C 41 62, 55 62, 65 70"/>
          <path d="M34 76 C 42 70, 54 70, 62 76" opacity=".5"/>
        </g>
        <circle cx="71" cy="24" r="3.2" fill="#F6D9A8" opacity=".85"/>
      </svg>`;
  }

  async function pickRepoFlow() {
    try {
      const handle = await LM.Storage.pickRepoFolder();
      if (!handle) return;
      toast('正在连接文件夹…');
      await LM.Storage.adoptFolder(handle);
      repoReady = true;
      settings = Object.assign(settings, await LM.Storage.loadSettings());
      applySettings();
      toast('仓库已就绪 ✨');
      renderLaunch();
    } catch (e) {
      toast('打开文件夹失败：' + e.message, 'err');
    }
  }

  async function idbRepoFlow() {
    await LM.Storage.useIdbRepo();
    repoReady = true;
    settings = Object.assign(settings, await LM.Storage.loadSettings());
    applySettings();
    toast('内置仓库已就绪 ✨');
    renderLaunch();
  }

  /** 一键重新授权上次的文件夹并恢复 */
  async function restoreRepoFlow() {
    toast('正在重新连接文件夹…');
    const ok = await LM.Storage.tryRestoreFolder();
    if (!ok) {
      toast('授权失败，请重新选择文件夹', 'err');
      renderLaunch();
      return;
    }
    repoReady = true;
    settings = Object.assign(settings, await LM.Storage.loadSettings());
    applySettings();
    toast('已恢复上次的仓库 ✨');
    enterApp(true);
  }

  /* ----- 三大入口 ----- */
  async function entryNewBook() {
    const title = await prompt('新建书籍项目', '给这本书起个名字吧', '');
    if (title === null) return;
    try {
      const book = await LM.Books.createBook(title, 'txt'); // 新书默认 TXT
      toast('「' + book.title + '」已创建，开始写作吧 ✨');
      await enterApp(false);
    } catch (e) {
      toast('创建失败：' + e.message, 'err');
    }
  }

  /** 新建一本以「当前日期+时间」命名的空书 */
  async function entryNewDatedDoc() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const title = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    try {
      const book = await LM.Books.createBook(title, 'txt');
      toast('已创建空白文档「' + book.title + '」，可稍后改书名');
      await enterApp(false);
    } catch (e) {
      toast('创建失败：' + e.message, 'err');
    }
  }

  async function entryImportBackup() {
    const files = await pickFiles('.zip', false);
    if (!files || !files.length) return;
    const zipFile = files[0];

    // 已连接文件夹 → 可恢复到新文件夹 / 当前仓库 / 内置仓库
    if (LM.Storage.isFSA()) {
      const options = [
        { id: 'new', label: '恢复到新文件夹', desc: '选择一个文件夹，备份内容将完整解压进去' },
        { id: 'builtin', label: '恢复到内置仓库', desc: '备份内容恢复到浏览器内置仓库' },
      ];
      if (repoReady) options.splice(1, 0, { id: 'current', label: '恢复到当前仓库', desc: '备份内容将覆盖合并进当前仓库' });
      const target = await choose('导入完整备份', '将备份包恢复到哪个位置？', options);
      if (!target) return;
      try {
        if (target === 'new') {
          const handle = await LM.Storage.pickRepoFolder();
          if (!handle) return;
          await LM.Storage.adoptFolder(handle, handle.name);
          repoReady = true;
        } else if (target === 'builtin') {
          await LM.Storage.useIdbRepo();
          repoReady = true;
        }
        const n = await LM.Backup.importZip(zipFile);
        toast('恢复完成：导入 ' + n + ' 个文件');
        settings = Object.assign(settings, await LM.Storage.loadSettings());
        applySettings();
        await enterApp(false);
      } catch (e) {
        toast('恢复失败：' + e.message, 'err');
      }
      return;
    }

    // 无文件夹权限：确认后恢复到内置仓库（无需先选仓库）
    const ok = await confirm('导入完整备份', '备份内容将恢复到浏览器内置仓库，继续？');
    if (!ok) return;
    try {
      await LM.Storage.useIdbRepo();
      repoReady = true;
      const n = await LM.Backup.importZip(zipFile);
      toast('恢复完成：导入 ' + n + ' 个文件');
      settings = Object.assign(settings, await LM.Storage.loadSettings());
      applySettings();
      await enterApp(false);
    } catch (e) {
      toast('恢复失败：' + e.message, 'err');
    }
  }

  async function entryImportDocs() {
    const files = await pickFiles('.txt,.md,.markdown,.docx,.fountain,.fsp', true);
    if (!files || !files.length) return;
    toast('正在解析 ' + files.length + ' 个文档…');
    let created = 0, failed = 0, firstBook = null;
    for (const f of files) {
      try {
        const parsed = await LM.Parse.parseFile(f);
        const book = await LM.Books.createBook(parsed.title, parsed.format);
        await LM.Books.importChapters(book.folder, parsed);
        created++;
        if (!firstBook) firstBook = book;
      } catch (e) {
        failed++;
        console.error('导入失败', f.name, e);
      }
    }
    if (created) {
      toast('导入完成：' + created + ' 本书' + (failed ? '，' + failed + ' 个失败' : ''));
      await enterApp(false);
      if (firstBook) await enterBook(firstBook);
    } else {
      toast('全部导入失败，请检查文件格式', 'err');
    }
  }

  /* ============================================================
     主界面
     ============================================================ */
  async function enterApp(resume) {
    launchEl.classList.add('hidden');
    appEl.classList.remove('hidden');
    startClock();
    applyEdge(null);
    edgeMode = null;
    if (onChaptersChangedHandler) LM.Editor.onChaptersChanged = onChaptersChangedHandler;

    if (resume) {
      const lastBook = LM.Session.getBook(LM.Storage.getRootName());
      if (lastBook && lastBook.folder) {
        try {
          const book = await LM.Books.loadBook(lastBook.folder);
          await enterBook(book, lastBook.chapter);
          return;
        } catch (e) { /* 书籍可能被删 */ }
      }
    }
    const books = await LM.Books.listBooks();
    if (books.length) { await enterBook(books[0]); return; }
    closePanel();
    applyEdge(null);
    toast(repoReady ? '欢迎回来 ✨' : '欢迎使用炉猫写作 ✨');
  }

  /* ----- 顶栏（单行：导航 + 视图/格式 + 章节 + 统计 + 保存） ----- */
  function buildTopbar() {
    topbarEl.innerHTML = `
      <div class="tb-left">
        <button class="icon-btn" id="btn-launch" title="启动页 / 切换仓库">⌂</button>
        <div class="tb-book">
          <div class="name" id="tb-book-title">未打开书籍</div>
        </div>
        <span class="fmt-badge" id="fmt-badge"></span>
      </div>
      <div class="tb-center">
        <div class="seg" id="seg-view">
          <button data-v="write">编辑</button>
          <button data-v="preview">预览</button>
        </div>
        <div class="seg" id="seg-format">
          <button data-f="txt">TXT</button>
          <button data-f="md">Markdown</button>
          <button data-f="fountain">Fountain</button>
        </div>
        <button class="mini-btn" id="btn-prev-ch" title="上一章">‹</button>
        <button class="mini-btn" id="btn-next-ch" title="下一章">›</button>
        <button class="mini-btn" id="btn-new-ch" title="新建章节">＋</button>
        <span class="spacer"></span>
        <span class="stat" id="tb-words"><b>0</b> 字</span>
        <span class="stat money" id="tb-money" title="按千字稿费估算，可在设置中调整单价"><b>0.0</b> 元</span>
        <span class="stat" id="tb-time"></span>
        <span class="stat" id="tb-chapter">第 <b>0</b>/0 章</span>
      </div>
      <div class="tb-right">
        <span class="save" id="tb-save">已保存</span>
        <button class="pill-btn primary save-btn" id="btn-save">保存</button>
        <select id="theme-select" class="theme-select" title="主题皮肤">
          <option value="auto">跟随系统</option>
          <option value="afterglow">余晖 · 浅</option>
          <option value="afterglow-dark">池水 · 深</option>
        </select>
      </div>
    `;
    $('btn-launch').addEventListener('click', () => { LM.Editor.saveNow(); renderLaunch(); });
    const sel = $('theme-select');
    sel.value = settings.theme || 'afterglow';
    sel.addEventListener('change', () => saveSettings({ theme: sel.value }));
  }

  /* ----- 底栏（极简纯文字，点击呼出面板） ----- */
  function buildDock() {
    const sep = '<span class="dock-sep">·</span>';
    dockEl.innerHTML = DOCK_ITEMS.map(it =>
      `<button class="dock-item" data-dock="${it.id}">${it.label}</button>`
    ).join(sep);

    dockEl.querySelectorAll('.dock-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.dock;
        if (pinned === id) { closePanel(); return; }
        openPanel(id);
      });
    });
  }

  function openPanel(id) {
    pinned = id;
    panelSection = id;
    panelEl.classList.remove('hidden');
    refreshDockPanel(id);
    syncDockActive(id);
    updateEdge(lastY);
  }

  function closePanel() {
    pinned = null;
    panelEl.classList.add('hidden');
    syncDockActive(null);
    updateEdge(lastY);
  }

  function syncDockActive(id) {
    dockEl.querySelectorAll('.dock-item').forEach(i => {
      i.classList.toggle('on', i.dataset.dock === id && !panelEl.classList.contains('hidden'));
    });
  }

  function refreshDockPanel(id) {
    const sec = id || panelSection || 'books';
    panelEl.classList.remove('hidden');
    panelEl.innerHTML = `
      <div class="panel-head">
        <div>
          <h3 id="panel-title"></h3>
          <div class="sub" id="panel-sub"></div>
        </div>
        <div class="spacer"></div>
        <button class="panel-close" id="btn-panel-close">✕</button>
      </div>
      <div class="panel-body" id="panel-body"></div>
    `;
    $('btn-panel-close').addEventListener('click', closePanel);
    renderPanelBody(sec);
  }

  function renderPanelBody(sec) {
    const body = $('panel-body');
    if (!body) return;
    if (sec === 'books') renderBookshelf(body);
    else if (sec === 'chapters') renderChapters(body);
    else if (sec === 'typeset') renderTypeset(body);
    else if (sec === 'backup') renderBackup(body);
    else if (sec === 'export') renderExport(body);
    else if (sec === 'settings') renderSettings(body);
    else renderSoon(body, sec);
  }

  /* ----- 面板：书架 ----- */
  async function renderBookshelf(body) {
    setPanelTitle('书架', LM.Storage.getRootName());
    body = $('panel-body');
    if (!body) return;
    const books = await LM.Books.listBooks();
    if (!body.isConnected) return;
    body.innerHTML = `
      <div class="grid-cards" id="book-grid">
        ${books.map(b => `
          <div class="mini-card" data-folder="${b.folder}">
            <div class="mc-t">${esc(b.title)}</div>
            <div class="mc-d">${b.author ? '作者 ' + esc(b.author) + ' · ' : ''}${fmtBadge(b.format)} · 更新于 ${timeAgo(b.updatedAt)}</div>
            <div class="mc-actions">
              <button class="pill-btn primary" data-act="open">打开</button>
              <button class="pill-btn" data-act="rename">✏️</button>
              <button class="pill-btn" data-act="del">删除</button>
            </div>
          </div>
        `).join('')}
        <button class="new-card" id="btn-new-book">
          <span style="font-size:22px">＋</span>
          <span>新建书籍</span>
        </button>
      </div>
    `;
    $('btn-new-book').addEventListener('click', async () => {
      const title = await prompt('新建书籍项目', '给这本书起个名字吧', '');
      if (title === null) return;
      const book = await LM.Books.createBook(title, 'md');
      toast('「' + book.title + '」已创建');
      await enterBook(book);
    });
    body.querySelectorAll('.mini-card').forEach(card => {
      const folder = card.dataset.folder;
      card.querySelector('[data-act="open"]').addEventListener('click', async () => {
        try { await enterBook(await LM.Books.loadBook(folder)); }
        catch (e) { toast('打开失败：' + e.message, 'err'); }
      });
      card.querySelector('[data-act="rename"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        const curTitle = card.querySelector('.mc-t').textContent;
        const t = await prompt('重命名书籍', '新的书名（文件夹也会同步改名）', curTitle);
        if (t === null || t.trim() === '' || t === curTitle) return;
        try {
          const renamed = await LM.Books.renameBook(folder, t);
          toast('已改名为「' + renamed.title + '」');
          // 若正在编辑这本书 → 无缝切换
          const curBook = LM.Editor.currentBook();
          if (curBook && curBook.folder === folder) {
            await enterBook(renamed, LM.Editor.currentChapter() ? LM.Editor.currentChapter().file : null);
          }
          renderBookshelf(body);
        } catch (err) {
          toast('重命名失败：' + err.message, 'err');
        }
      });
      card.querySelector('[data-act="del"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await confirm('删除书籍', '删除「' + (card.querySelector('.mc-t').textContent) + '」及其全部章节？此操作不可恢复。');
        if (!ok) return;
        await LM.Books.deleteBook(folder);
        toast('已删除');
        renderBookshelf(body);
      });
    });
  }

  /* ----- 面板：章节（卷 + 排序 + 转移） ----- */
  let chaptersSortMode = false;

  async function renderChapters(body) {
    body = $('panel-body');
    if (!body) return;
    const book = LM.Editor.currentBook();
    if (!book) {
      setPanelTitle('章节', '请先从书架打开一本书');
      body.innerHTML = `<div class="soon"><div class="ic">📖</div><div class="d">打开一本书后，这里会显示它的全部章节与卷。</div></div>`;
      return;
    }
    const items = await LM.Books.listStructure(book.folder);
    if (!body.isConnected) return;
    const cur = LM.Editor.currentChapter();
    const chCount = items.filter(i => i.kind === 'ch').length;
    const volCount = items.filter(i => i.kind === 'vol').length;
    setPanelTitle('章节 · ' + book.title, '共 ' + chCount + ' 章 · ' + volCount + ' 卷');
    body.innerHTML = `
      <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;align-items:center">
        <button class="pill-btn" id="btn-import-ch">📥 导入文档</button>
        <button class="pill-btn primary" id="btn-new-ch-panel">＋ 新建章节</button>
        <button class="pill-btn" id="btn-new-vol">＋ 加卷</button>
        <button class="pill-btn ${chaptersSortMode ? 'on' : ''}" id="btn-sort">⇅ 排序</button>
      </div>
      ${chaptersSortMode ? '<div class="sort-hint">长按拖动排序：长按卷头 = 整卷移动（章节跟随）· 长按章节 = 调整位置（拖到卷下即入卷）</div>' : ''}
      <div id="ch-list">${renderStructureRows(items, cur)}</div>
    `;
    $('btn-import-ch').addEventListener('click', () => importDocsToBook());
    $('btn-new-ch-panel').addEventListener('click', () => LM.Editor.newChapter());
    $('btn-new-vol').addEventListener('click', async () => {
      const name = await prompt('新建卷', '卷的名称', '第一卷');
      if (name === null) return;
      await LM.Books.createVolume(book.folder, name);
      toast('已创建卷「' + name + '」');
      renderChapters(body);
    });
    $('btn-sort').addEventListener('click', () => {
      chaptersSortMode = !chaptersSortMode;
      renderChapters(body);
    });
    if (chaptersSortMode) {
      initSortDrag($('ch-list'), async (order) => {
        await LM.Editor.saveNow(); // 先落盘未保存内容，避免结构重排丢失
        await LM.Books.applyStructure(book.folder, order);
        await LM.Editor.reloadChapterList();
        renderChapters(body);
        toast('已按新顺序保存');
      });
    }
    bindStructureRowActions(body, items, cur);
  }

  function renderStructureRows(items, cur) {
    return items.map((it, i) => {
      if (it.kind === 'vol') {
        return `
          <div class="vol-row" data-kind="vol" data-name="${esc(it.name)}" data-i="${i}">
            <span class="vol-badge">卷</span>
            <span class="vol-name">${esc(it.name)}</span>
            <span class="vol-count">${it.chapterCount} 章</span>
            <span class="row-actions">
              <button data-act="vup" title="卷上移">↑</button>
              <button data-act="vdown" title="卷下移">↓</button>
              <button data-act="vrename" title="重命名卷">✏️</button>
              <button data-act="vdel" title="删除卷">🗑</button>
              <button data-act="vmenu" title="卷菜单">⋯</button>
            </span>
          </div>`;
      }
      return `
        <div class="chapter-row ${cur && cur.file === it.file ? 'on' : ''}" data-kind="ch" data-file="${it.file}" data-volume="${esc(it.volume || '')}" data-i="${i}">
          <span class="no">${String(it.n).padStart(4, '0')}</span>
          <span class="ct">${esc(it.title) || '未命名'}</span>
          <span class="cfmt">.${it.format === 'fountain' ? 'fountain' : it.format === 'txt' ? 'txt' : 'md'}</span>
          <span class="row-actions">
            <button data-act="up" title="上移">↑</button>
            <button data-act="down" title="下移">↓</button>
            <button data-act="rename" title="重命名">✏️</button>
            <button data-act="del" title="删除">🗑</button>
            <button data-act="menu" title="章节菜单">⋯</button>
          </span>
        </div>`;
    }).join('');
  }

  function bindStructureRowActions(body, items, cur) {
    const book = LM.Editor.currentBook();
    body.querySelectorAll('.chapter-row').forEach(row => {
      const file = row.dataset.file;
      row.addEventListener('click', async () => {
        if (suppressRowClick) { suppressRowClick = false; return; }
        const meta = items.find(c => c.kind === 'ch' && c.file === file);
        if (meta) await LM.Editor.openChapter(meta);
      });
      row.querySelector('[data-act="up"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await LM.Editor.saveNow();
        await LM.Books.moveChapter(book.folder, file, -1);
        await LM.Editor.reloadChapterList();
        renderChapters(body);
      });
      row.querySelector('[data-act="down"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await LM.Editor.saveNow();
        await LM.Books.moveChapter(book.folder, file, 1);
        await LM.Editor.reloadChapterList();
        renderChapters(body);
      });
      row.querySelector('[data-act="rename"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        const meta = items.find(c => c.kind === 'ch' && c.file === file);
        const t = await prompt('重命名章节', '新的章节标题', meta.title);
        if (t === null || t === meta.title) return;
        await LM.Books.renameChapter(book.folder, file, t);
        await LM.Editor.reloadChapterList();
        renderChapters(body);
      });
      row.querySelector('[data-act="del"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await confirm('删除章节', '确定删除该章节？此操作不可恢复。');
        if (!ok) return;
        await LM.Editor.saveNow();
        await LM.Books.deleteChapter(book.folder, file);
        await LM.Editor.reloadChapterList();
        renderChapters(body);
      });
      row.querySelector('[data-act="menu"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await transferToOtherBook(book.folder, { kind: 'ch', file });
      });
    });
    body.querySelectorAll('.vol-row').forEach(row => {
      const name = row.dataset.name;
      row.querySelector('[data-act="vup"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await LM.Editor.saveNow();
        await LM.Books.moveVolume(book.folder, name, -1);
        await LM.Editor.reloadChapterList();
        renderChapters(body);
      });
      row.querySelector('[data-act="vdown"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await LM.Editor.saveNow();
        await LM.Books.moveVolume(book.folder, name, 1);
        await LM.Editor.reloadChapterList();
        renderChapters(body);
      });
      row.querySelector('[data-act="vrename"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        const t = await prompt('重命名卷', '新的卷名', name);
        if (t === null || t === name) return;
        await LM.Books.renameVolume(book.folder, name, t);
        renderChapters(body);
      });
      row.querySelector('[data-act="vdel"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await confirm('删除卷', '删除卷「' + name + '」？（卷内章节不会被删除，将回到未分卷）');
        if (!ok) return;
        await LM.Editor.saveNow();
        await LM.Books.deleteVolume(book.folder, name);
        renderChapters(body);
      });
      row.querySelector('[data-act="vmenu"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await transferToOtherBook(book.folder, { kind: 'vol', name });
      });
    });
  }

  /* 转移到其他书（单章 / 整卷） */
  async function transferToOtherBook(srcFolder, ref) {
    const books = await LM.Books.listBooks();
    const targets = books.filter(b => b.folder !== srcFolder).map(b => ({ id: b.folder, label: b.title }));
    if (!targets.length) { toast('没有其他书籍可转移', 'err'); return; }
    const target = await choose(
      '转移到其他书',
      ref.kind === 'vol' ? '将整卷「' + esc(ref.name) + '」及其全部章节转移到？' : '将该章节转移到？',
      targets
    );
    if (!target) return;
    try {
      await LM.Editor.saveNow();
      let movedFile = null;
      if (ref.kind === 'vol') {
        await LM.Books.moveVolumeToBook(srcFolder, ref.name, target);
        toast('整卷已转移');
      } else {
        await LM.Books.moveChapterToBook(srcFolder, ref.file, target);
        movedFile = ref.file;
        toast('章节已转移');
      }
      await LM.Editor.reloadChapterList();
      renderChapters($('panel-body'));
      // 若当前正在编辑被转移的章节 → 重新加载
      const cur = LM.Editor.currentChapter();
      if (movedFile && cur && cur.file === movedFile) {
        await LM.Editor.openBook(await LM.Books.loadBook(srcFolder), null);
      }
    } catch (e) {
      toast('转移失败：' + e.message, 'err');
    }
  }

  /* 排序模式：长按拖动（卷头整块移动，章节跟随所在卷） */
  let suppressRowClick = false;
  function initSortDrag(container, onCommit) {
    container.addEventListener('pointerdown', (e) => {
      const row = e.target.closest('.chapter-row, .vol-row');
      if (!row) return;
      const startY = e.clientY;
      let held = false;
      let finished = false;
      const timer = setTimeout(() => {
        held = true;
        suppressRowClick = true;
        row.classList.add('dragging');
      }, 400);
      const onMove = (ev) => {
        if (finished) return;
        if (!held) {
          if (Math.abs(ev.clientY - startY) > 8) { clearTimeout(timer); cleanup(); return; }
          return;
        }
        ev.preventDefault();
        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        const target = under && under.closest('.chapter-row, .vol-row');
        if (!target || target === row) return;
        const rect = target.getBoundingClientRect();
        const before = ev.clientY < rect.top + rect.height / 2;
        if (row.dataset.kind === 'vol') {
          // 整块移动：卷头 + 其后同卷章节
          const block = [row];
          let nxt = row.nextElementSibling;
          while (nxt && nxt.classList && nxt.classList.contains('chapter-row') && nxt.dataset.volume === row.dataset.name) {
            block.push(nxt); nxt = nxt.nextElementSibling;
          }
          if (block.includes(target)) return;
          block.forEach(el => container.removeChild(el));
          if (before) container.insertBefore(block[0], target);
          else if (target.nextElementSibling) container.insertBefore(block[0], target.nextElementSibling);
          else container.appendChild(block[0]);
        } else {
          if (target === row) return;
          container.removeChild(row);
          if (before) container.insertBefore(row, target);
          else if (target.nextElementSibling) container.insertBefore(row, target.nextElementSibling);
          else container.appendChild(row);
        }
      };
      const onUp = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        cleanup();
        if (!held) return; // 未进入拖动 → 视为普通点击
        const order = [];
        container.querySelectorAll('.chapter-row, .vol-row').forEach(r => {
          if (r.dataset.kind === 'vol') order.push({ kind: 'vol', name: r.dataset.name });
          else order.push({ kind: 'ch', file: r.dataset.file });
        });
        onCommit(order);
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        row.classList.remove('dragging');
      };
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
    });
  }

  /* ----- 面板：排版设置 ----- */
  async function renderTypeset(body) {
    body = $('panel-body');
    if (!body) return;
    setPanelTitle('排版设置', '段首缩进 · 段落间距');
    const s = settings;
    body.innerHTML = `
      <div class="typeset-row">
        <div class="sr-k">
          <div class="t">段首自动空两格</div>
          <div class="d">开启后：换行新段落自动缩进，且不改变已有段落</div>
        </div>
        <button class="switch ${s.autoIndent ? 'on' : ''}" id="ts-indent" role="switch" aria-checked="${!!s.autoIndent}"></button>
      </div>
      <div class="typeset-row">
        <div class="sr-k">
          <div class="t">段间自动插入空行</div>
          <div class="d">开启后：当前章节立即整理，新建 / 导入的章节自动沿用</div>
        </div>
        <button class="switch ${s.autoParaSpace ? 'on' : ''}" id="ts-space" role="switch" aria-checked="${!!s.autoParaSpace}"></button>
      </div>
      <div class="typeset-row">
        <div class="sr-k">
          <div class="t">移除全部段首空格</div>
          <div class="d">一键清理当前章节所有段首缩进（不影响「自动空两格」开关）</div>
        </div>
        <button class="pill-btn" id="ts-unindent">执行</button>
      </div>
      <div class="typeset-row">
        <div class="sr-k">
          <div class="t">移除全部段间空行</div>
          <div class="d">一键合并当前章节的所有段落空行</div>
        </div>
        <button class="pill-btn" id="ts-unspace">执行</button>
      </div>
    `;
    $('ts-indent').addEventListener('click', async () => {
      const on = !settings.autoIndent;
      await saveSettings({ autoIndent: on });
      await applyToCurrent(LM.Typeset[on ? 'indentParagraphs' : 'unindentParagraphs'], on ? '已应用段首缩进' : '已移除段首缩进');
      // 同步开关视觉状态
      const sw = $('ts-indent');
      if (sw) { sw.classList.toggle('on', on); sw.setAttribute('aria-checked', String(on)); }
    });
    $('ts-space').addEventListener('click', async () => {
      const on = !settings.autoParaSpace;
      await saveSettings({ autoParaSpace: on });
      await applyToCurrent(LM.Typeset[on ? 'addParaSpacing' : 'removeParaSpacing'], on ? '已插入段间空行' : '已移除段间空行');
      const sw = $('ts-space');
      if (sw) { sw.classList.toggle('on', on); sw.setAttribute('aria-checked', String(on)); }
    });
    $('ts-unindent').addEventListener('click', () => applyToCurrent(LM.Typeset.unindentParagraphs, '已移除全部段首空格'));
    $('ts-unspace').addEventListener('click', () => applyToCurrent(LM.Typeset.removeParaSpacing, '已移除全部段间空行'));
  }

  async function applyToCurrent(fn, msg) {
    const book = LM.Editor.currentBook();
    const ch = LM.Editor.currentChapter();
    if (!book || !ch) { toast('请先打开一个章节', 'err'); return; }
    try {
      const content = await LM.Books.readChapter(book.folder, ch.file);
      await LM.Books.writeChapter(book.folder, ch.file, fn(content));
      await LM.Editor.openChapter(ch);
      toast(msg);
    } catch (e) {
      toast('排版操作失败：' + e.message, 'err');
    }
  }

  /* ----- 面板：备份 ----- */
  async function renderBackup(body) {
    body = $('panel-body');
    if (!body) return;
    setPanelTitle('备份', '完整备份包 · 写作备份记录');
    const book = LM.Editor.currentBook();
    const ch = LM.Editor.currentChapter();
    body.innerHTML = `
      <div class="setting-row">
        <div class="sr-k"><div class="t">完整备份包</div><div class="d">打包整个仓库为单个 .zip 下载</div></div>
        <div class="sr-v">
          <button class="pill-btn primary" id="bk-export">⭳ 导出备份包 (.zip)</button>
          <button class="pill-btn" id="bk-import">⤒ 导入备份包</button>
        </div>
      </div>
      <div class="setting-row">
        <div class="sr-k"><div class="t">文件夹备份</div><div class="d">直接复制整个仓库到一个文件夹；或直接打开已有的文稿文件夹</div></div>
        <div class="sr-v">
          <button class="pill-btn" id="bk-export-dir">⤓ 导出到文件夹…</button>
          <button class="pill-btn" id="bk-open-dir">📂 从文件夹打开…</button>
        </div>
      </div>
      <div style="margin-top:16px;padding-bottom:6px;font-size:12px;color:var(--text-2)">写作备份记录 —— 每 10 秒（有改动时）自动备份，可对比 / 恢复。</div>
      <div style="display:flex;gap:8px;margin:10px 0">
        <button class="pill-btn" id="bk-now">＋ 立即备份当前章节</button>
      </div>
      <div id="bk-list"></div>
    `;
    $('bk-export').addEventListener('click', exportBackup);
    $('bk-import').addEventListener('click', importBackupFlow);
    $('bk-export-dir').addEventListener('click', async () => {
      try {
        await LM.Editor.saveNow();
        toast('正在导出到文件夹…');
        const r = await LM.Backup.exportToFolder();
        if (r) toast('已导出 ' + r.count + ' 个文件到「' + r.name + '」');
      } catch (e) {
        toast('导出失败：' + e.message, 'err');
      }
    });
    $('bk-open-dir').addEventListener('click', async () => {
      try {
        const handle = await LM.Storage.pickRepoFolder();
        if (!handle) return;
        toast('正在打开文件夹…');
        await LM.Storage.adoptFolder(handle, handle.name);
        repoReady = true;
        settings = Object.assign(settings, await LM.Storage.loadSettings());
        applySettings();
        await enterApp(true);
        toast('已打开文件夹仓库 ✨');
      } catch (e) {
        toast('打开失败：' + e.message, 'err');
      }
    });
    $('bk-now').addEventListener('click', async () => {
      if (!book || !ch) { toast('请先打开一个章节', 'err'); return; }
      await LM.Editor.saveNow();
      await LM.History.record(book.folder, ch.file, LM.Editor.getValue());
      toast('已创建备份记录');
      renderBackup(body);
    });

    const list = $('bk-list');
    if (!book || !ch) {
      list.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-3);font-size:12.5px">打开一个章节后，这里会显示它的写作备份记录。</div>';
      return;
    }
    const entries = await LM.History.list(book.folder, ch.file);
    if (!body.isConnected) return;
    if (!entries.length) {
      list.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-3);font-size:12.5px">暂无备份记录 —— 开始写作并保存后自动生成。</div>';
      return;
    }
    list.innerHTML = entries.slice(0, 20).map(e => `
      <div class="hist-row">
        <span class="ht">${fmtTime(e.ts)}</span>
        <span class="hw">${e.words} 字</span>
        <button class="pill-btn" data-compare="${e.ts}">对比</button>
        <button class="pill-btn" data-restore="${e.ts}">恢复</button>
      </div>
    `).join('');
    list.querySelectorAll('[data-compare]').forEach(b => b.addEventListener('click', async () => {
      try {
        const ts = +b.dataset.compare;
        const oldC = await LM.History.readContent(book.folder, ch.file, ts);
        const cur = LM.Editor.getValue();
        const diff = LM.Diff.diffLines((oldC || '').split('\n'), (cur || '').split('\n'));
        await modal({
          title: '版本对比 · ' + fmtTime(ts),
          body: '<div style="margin-bottom:10px;font-size:12px;color:var(--text-3)">绿色＝新增　红色＝删除</div>' + LM.Diff.renderHtml(diff),
          actions: [{ id: 'ok', label: '关闭' }],
          wide: true,
        });
      } catch (e) { toast('对比失败：' + e.message, 'err'); }
    }));
    list.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', async () => {
      const ok = await confirm('恢复写作备份', '将当前章节内容替换为该版本，确定？');
      if (!ok) return;
      try {
        await LM.History.restore(book.folder, ch.file, +b.dataset.restore);
        await LM.Editor.openChapter(LM.Editor.currentChapter());
        toast('已恢复到 ' + fmtTime(+b.dataset.restore) + ' 的版本');
      } catch (e) { toast('恢复失败：' + e.message, 'err'); }
    }));
  }

  async function exportBackup() {
    try {
      await LM.Editor.saveNow();
      toast('正在打包备份…');
      const n = await LM.Backup.exportZip();
      toast('备份已导出（' + n + ' 个文件）');
    } catch (e) {
      toast('导出失败：' + e.message, 'err');
    }
  }

  async function importBackupFlow() {
    const files = await pickFiles('.zip', false);
    if (!files || !files.length) return;
    const ok = await confirm('导入备份', '备份内容将覆盖合并进当前仓库，继续？');
    if (!ok) return;
    try {
      const n = await LM.Backup.importZip(files[0]);
      toast('恢复完成：导入 ' + n + ' 个文件');
      settings = Object.assign(settings, await LM.Storage.loadSettings());
      applySettings();
      await enterApp(false);
    } catch (e) {
      toast('恢复失败：' + e.message, 'err');
    }
  }

  async function importDocsToBook() {
    const book = LM.Editor.currentBook();
    if (!book) { toast('请先从书架打开一本书', 'err'); return; }
    const files = await pickFiles('.txt,.md,.markdown,.docx,.fountain,.fsp', true);
    if (!files || !files.length) return;
    let total = 0, failed = 0;
    for (const f of files) {
      try {
        const parsed = await LM.Parse.parseFile(f);
        total += await LM.Books.importChapters(book.folder, parsed);
      } catch (e) { failed++; }
    }
    if (total) {
      toast('已导入 ' + total + ' 个章节' + (failed ? '，' + failed + ' 个失败' : ''));
      await LM.Editor.reloadChapterList();
    } else {
      toast('没有可导入的内容', 'err');
    }
  }

  /* ----- 面板：导出 ----- */
  let exportScope = 'book';
  let exportVolume = '';
  let exportSelected = [];

  async function renderExport(body) {
    body = $('panel-body');
    if (!body) return;
    const book = LM.Editor.currentBook();
    if (!book) {
      setPanelTitle('导出', '请先打开一本书');
      body.innerHTML = `<div class="soon"><div class="ic">📤</div><div class="d">打开一本书后，可导出整本书 / 单章 / 整卷 / 自定义章节。</div></div>`;
      return;
    }
    const items = await LM.Books.listStructure(book.folder);
    if (!body.isConnected) return;
    const chs = items.filter(i => i.kind === 'ch');
    const vols = items.filter(i => i.kind === 'vol').map(v => v.name);
    setPanelTitle('导出 · ' + book.title, 'TXT / Markdown / PDF');
    body.innerHTML = `
      <div class="setting-row">
        <div class="sr-k"><div class="t">导出范围</div><div class="d">整本书 / 当前章节 / 整卷 / 自定义</div></div>
        <div class="sr-v">
          <div class="swatch-group">
            <button class="swatch ${exportScope === 'book' ? 'on' : ''}" data-scope="book">整本书</button>
            <button class="swatch ${exportScope === 'chapter' ? 'on' : ''}" data-scope="chapter">当前章节</button>
            <button class="swatch ${exportScope === 'volume' ? 'on' : ''}" data-scope="volume">整卷</button>
            <button class="swatch ${exportScope === 'custom' ? 'on' : ''}" data-scope="custom">自定义</button>
          </div>
        </div>
      </div>
      <div id="export-extra"></div>
      <div class="setting-row" style="border-bottom:0">
        <div class="sr-k"><div class="t">导出格式</div><div class="d">txt 纯文本 / markdown / 排版 PDF（打印保存）</div></div>
        <div class="sr-v">
          <button class="pill-btn" id="exp-txt">导出 TXT</button>
          <button class="pill-btn" id="exp-md">导出 MD</button>
          <button class="pill-btn primary" id="exp-pdf">导出 PDF</button>
        </div>
      </div>
    `;
    body.querySelectorAll('[data-scope]').forEach(b => {
      b.addEventListener('click', () => {
        exportScope = b.dataset.scope;
        renderExport(body);
      });
    });
    $('exp-txt').addEventListener('click', () => doExport(book, 'txt'));
    $('exp-md').addEventListener('click', () => doExport(book, 'md'));
    $('exp-pdf').addEventListener('click', () => doExport(book, 'pdf'));

    // 范围附加区
    const extra = $('export-extra');
    if (exportScope === 'volume') {
      extra.innerHTML = `
        <div class="setting-row">
          <div class="sr-k"><div class="t">选择卷</div><div class="d">包括卷内全部章节</div></div>
          <div class="sr-v">
            <select id="exp-vol" class="theme-select" style="flex:1">
              <option value="">未分卷</option>
              ${vols.map(v => `<option value="${esc(v)}" ${exportVolume === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
            </select>
          </div>
        </div>`;
      $('exp-vol').addEventListener('change', (e) => { exportVolume = e.target.value; });
    } else if (exportScope === 'custom') {
      const all = chs.slice();
      extra.innerHTML = `
        <div style="display:flex;gap:8px;margin:4px 0 10px">
          <button class="pill-btn" id="exp-all">全选</button>
          <button class="pill-btn" id="exp-none">清空</button>
          <span class="tip">勾选后可用 ↑↓ 手动排序，导出按当前顺序输出</span>
        </div>
        <div id="exp-custom-list">
          ${all.map(c => `
            <div class="chapter-row exp-row" data-file="${c.file}">
              <input type="checkbox" class="exp-check" data-file="${c.file}" ${exportSelected.includes(c.file) ? 'checked' : ''}>
              <span class="ct" style="flex:1">${esc(c.title) || '未命名'} ${c.volume ? '<span class="tip">（' + esc(c.volume) + '）</span>' : ''}</span>
              <span class="row-actions"><button data-act="up" title="上移">↑</button><button data-act="down" title="下移">↓</button></span>
            </div>`).join('')}
        </div>`;
      $('exp-all').addEventListener('click', () => {
        exportSelected = all.map(c => c.file);
        renderExport(body);
      });
      $('exp-none').addEventListener('click', () => {
        exportSelected = [];
        renderExport(body);
      });
      extra.querySelectorAll('.exp-check').forEach(cb => {
        cb.addEventListener('change', () => {
          if (cb.checked) { if (!exportSelected.includes(cb.dataset.file)) exportSelected.push(cb.dataset.file); }
          else exportSelected = exportSelected.filter(f => f !== cb.dataset.file);
        });
      });
      extra.querySelectorAll('[data-act="up"],[data-act="down"]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const row = e.target.closest('.exp-row');
          const list = row.parentElement;
          const dir = btn.dataset.act === 'up' ? -1 : 1;
          const idx = Array.prototype.indexOf.call(list.children, row);
          const target = idx + dir;
          if (target < 0 || target >= list.children.length) return;
          if (dir < 0) list.insertBefore(row, list.children[target]);
          else list.insertBefore(list.children[target], row);
        });
      });
    }
  }

  async function collectExportChapters(book) {
    const items = await LM.Books.listStructure(book.folder);
    const chs = items.filter(i => i.kind === 'ch');
    let list = [];
    if (exportScope === 'book') list = chs;
    else if (exportScope === 'chapter') list = chs.filter(i => i.file === (LM.Editor.currentChapter() || {}).file);
    else if (exportScope === 'volume') list = chs.filter(i => (i.volume || '') === exportVolume);
    else list = chs.filter(i => exportSelected.includes(i.file));
    const out = [];
    for (const c of list) out.push({ title: c.title || '未命名', content: await LM.Books.readChapter(book.folder, c.file) });
    return out;
  }

  function downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function doExport(book, format) {
    const chapters = await collectExportChapters(book);
    if (!chapters.length) { toast('没有可导出的内容', 'err'); return; }
    const stamp = new Date().toISOString().slice(0, 10);
    const base = book.title + '-' + stamp;
    if (format === 'pdf') {
      exportPdf(book.title, chapters);
      return;
    }
    const parts = chapters.map(c => {
      if (format === 'md') return '# ' + c.title + '\n\n' + c.content.replace(/\n{3,}/g, '\n\n');
      return c.title + '\n' + c.content;
    });
    downloadText(base + '.' + format, parts.join('\n\n\n'), format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8');
    toast('已导出 ' + chapters.length + ' 个章节（' + format.toUpperCase() + '）');
  }

  /** PDF：生成排版好的打印视图，浏览器打印对话框中选择「另存为 PDF」 */
  function exportPdf(bookTitle, chapters) {
    const w = window.open('', '_blank');
    if (!w) { toast('浏览器拦截了弹窗，请允许后重试', 'err'); return; }
    const escPdf = (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const body = chapters.map(c =>
      '<section class="ch"><h2>' + escPdf(c.title) + '</h2><div>' + escPdf(c.content).replace(/\n/g, '<br>') + '</div></section>'
    ).join('');
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + escPdf(bookTitle) + '</title>' +
      '<style>body{font-family:"LXGW WenKai","Noto Serif SC","Songti SC",serif;color:#3a2a26;background:#fffdf8;max-width:46rem;margin:0 auto;padding:2.5rem 2rem;}h1{text-align:center;font-size:1.9em;letter-spacing:.08em;margin-bottom:2.6rem;}h2{font-size:1.3em;margin:0 0 1.1rem;}section.ch{page-break-before:always;}section.ch:first-of-type{page-break-before:auto;}div{line-height:1.95;font-size:1.05em;}p{margin:.55em 0;}@media print{body{padding:1.5rem 2rem;}}</style></head><body>' +
      '<h1>' + escPdf(bookTitle) + '</h1>' + body + '</body></html>');
    w.document.close();
    setTimeout(() => { w.focus(); w.print(); }, 350);
  }

  /* ----- 面板：设置（含插件管理） ----- */
  async function renderSettings(body) {
    body = $('panel-body');
    if (!body) return;
    setPanelTitle('设置', '外观 · 写作 · 插件 · 仓库');
    const s = settings;
    const plugins = (LM.Plugins ? LM.Plugins.list() : []);
    const pMap = s.plugins || {};
    body.innerHTML = `
      <div class="setting-row">
        <div class="sr-k"><div class="t">主题皮肤</div><div class="d">跟随系统（白天余晖 / 夜间池水）/ 余晖·浅 / 池水·深</div></div>
        <div class="sr-v">
          <div class="swatch-group">
            <button class="swatch ${s.theme === 'auto' ? 'on' : ''}" data-t="auto">跟随系统</button>
            <button class="swatch ${s.theme === 'afterglow' ? 'on' : ''}" data-t="afterglow">余晖</button>
            <button class="swatch ${s.theme === 'afterglow-dark' ? 'on' : ''}" data-t="afterglow-dark">池水</button>
          </div>
        </div>
      </div>
      <div class="setting-row">
        <div class="sr-k"><div class="t">字体大小</div><div class="d">${s.fontSize}px</div></div>
        <div class="sr-v"><input type="range" id="set-fs" min="14" max="28" step="1" value="${s.fontSize}"></div>
      </div>
      <div class="setting-row">
        <div class="sr-k"><div class="t">行高</div><div class="d">${s.lineHeight}</div></div>
        <div class="sr-v"><input type="range" id="set-lh" min="1.5" max="2.8" step="0.05" value="${s.lineHeight}"></div>
      </div>
      <div class="setting-row">
        <div class="sr-k"><div class="t">稿费单价</div><div class="d">元 / 千字</div></div>
        <div class="sr-v">
          <input type="number" id="set-rate" min="0" max="10000" step="1" value="${s.royaltyPerThousand || 30}">
          <span class="tip">用于顶栏稿费估算</span>
        </div>
      </div>
      <div class="setting-row">
        <div class="sr-k"><div class="t">仓库</div><div class="d">${LM.Storage.isFSA() ? '本地文件夹' : (LM.Storage.isMirrorMode() ? '本地镜像（文件夹授权待恢复）' : '浏览器内置')} · ${esc(LM.Storage.getRootName())}</div></div>
        <div class="sr-v">
          ${LM.Storage.isMirrorMode() ? '<button class="pill-btn primary" id="set-relink">重新连接文件夹</button>' : ''}
          <button class="pill-btn" id="set-switch-repo">启动页 / 切换仓库</button>
        </div>
      </div>
      <div class="setting-row" style="border-bottom:0">
        <div class="sr-k"><div class="t">数据说明</div><div class="d">文稿实时保存在仓库文件夹（章节 .md + 元数据 .json），并在浏览器内自动镜像；导出的完整备份是单个 .zip 文件</div></div>
        <div class="sr-v"></div>
      </div>
      <div style="margin-top:18px;font-size:12px;color:var(--text-2);letter-spacing:.05em">插　件</div>
      <div class="setting-row" style="border-bottom:0">
        <div class="sr-k"><div class="t">插件系统</div><div class="d">像 Obsidian 一样扩展炉猫：注册 → 启用/禁用</div></div>
        <div class="sr-v"><button class="pill-btn" id="set-install-plugin">安装本地插件…</button></div>
      </div>
      <div id="plugin-list">
        ${plugins.map(p => `
          <div class="typeset-row">
            <div class="sr-k">
              <div class="t">${esc(p.name)} <span class="tip">v${esc(p.version)}</span>${p.ready ? '' : '<span class="badge-mini">开发中</span>'}</div>
              <div class="d">${esc(p.description)}</div>
            </div>
            <button class="switch ${pMap[p.id] && p.ready ? 'on' : ''}" data-plugin="${esc(p.id)}" ${p.ready ? '' : 'disabled'} role="switch" aria-checked="${!!(pMap[p.id] && p.ready)}"></button>
          </div>
        `).join('')}
      </div>
    `;

    body.querySelectorAll('.swatch').forEach(b => b.addEventListener('click', () => saveSettings({ theme: b.dataset.t })));
    $('set-fs').addEventListener('input', (e) => saveSettings({ fontSize: +e.target.value }));
    $('set-lh').addEventListener('input', (e) => saveSettings({ lineHeight: +e.target.value }));
    $('set-rate').addEventListener('change', (e) => { saveSettings({ royaltyPerThousand: Math.max(0, +e.target.value || 0) }); LM.Editor.updateCounts(); });
    $('set-switch-repo').addEventListener('click', () => { LM.Editor.saveNow(); renderLaunch(); });
    const relink = $('set-relink');
    if (relink) relink.addEventListener('click', async () => {
      toast('正在重新连接文件夹…');
      const ok = await LM.Storage.tryRestoreFolder();
      if (ok) {
        toast('已重新连接文件夹 ✨');
        renderSettings($('panel-body'));
      } else {
        toast('授权失败，请通过启动页重新选择文件夹', 'err');
      }
    });
    $('set-install-plugin').addEventListener('click', () => toast('插件安装将在后续版本开放，敬请期待'));
    body.querySelectorAll('[data-plugin]').forEach(sw => {
      sw.addEventListener('click', async () => {
        const id = sw.dataset.plugin;
        const p = LM.Plugins.get(id);
        if (!p || !p.ready) return;
        const pMap2 = Object.assign({}, settings.plugins || {});
        pMap2[id] = !pMap2[id];
        await saveSettings({ plugins: pMap2 });
        sw.classList.toggle('on', pMap2[id]);
        sw.setAttribute('aria-checked', String(!!pMap2[id]));
      });
    });
  }

  /* ----- 面板：占位（第二阶段） ----- */
  function renderSoon(body, id) {
    const [t, d] = SOON_INFO[id] || ['敬请期待', '该模块正在规划中。'];
    setPanelTitle(t, 'A 级 · 第二阶段');
    body.innerHTML = `
      <div class="soon">
        <div class="ic">${(DOCK_ITEMS.find(i => i.id === id) || {}).label || '✨'}</div>
        <div class="t">${t}</div>
        <div class="d">${d}</div>
        <div><span class="badge">第二阶段 · 规划中</span></div>
      </div>
    `;
  }

  function setPanelTitle(t, sub) {
    const el = $('panel-title'); if (el) el.textContent = t;
    const s = $('panel-sub'); if (s) s.textContent = sub;
  }

  /* ----- 进入书籍 ----- */
  async function enterBook(book, chapterFile) {
    LM.Session.setBook(LM.Storage.getRootName(), book.folder);
    if (pinned === 'books') closePanel();
    await LM.Editor.openBook(book, chapterFile);
    if (pinned === 'chapters') refreshDockPanel('chapters');
  }

  const onChaptersChangedHandler = async (file) => {
    if (pinned === 'chapters') refreshDockPanel('chapters');
    if (file) LM.Session.setChapter(LM.Storage.getRootName(), file);
  };

  /* ============================================================
     沉浸模式：边缘显现（带迟滞阈值，避免误触发）
     上边缘：y < 36 才呼出；已呼出时需离开到 y > 92 才隐藏
     下边缘：y > 视口-36 才呼出；已呼出时需离开到 y < 视口-120 才隐藏
     ============================================================ */
  function applyEdge(mode) {
    document.body.classList.remove('edge-top', 'edge-bottom', 'edge-none');
    if (mode) document.body.classList.add('edge-' + mode);
  }

  function setEdge(m) {
    edgeMode = m;
    applyEdge(m);
  }

  function updateEdge(y) {
    lastY = y;
    const panelOpen = panelEl && !panelEl.classList.contains('hidden');
    const modalOpen = $('modal-root').children.length > 0;
    if (modalOpen) { setEdge(null); return; }
    if (panelOpen) { setEdge('bottom'); return; }
    const h = window.innerHeight;
    clearTimeout(edgeTimer);
    if (edgeMode === 'top') {
      if (y > 92) setEdge(y > h - 36 ? 'bottom' : 'none');
    } else if (edgeMode === 'bottom') {
      if (y < h - 120) setEdge(y < 36 ? 'top' : 'none');
    } else {
      if (y < 36) edgeTimer = setTimeout(() => setEdge('top'), 90);
      else if (y > h - 36) edgeTimer = setTimeout(() => setEdge('bottom'), 90);
      else setEdge('none');
    }
  }

  function bindGlobal() {
    document.addEventListener('pointermove', (e) => updateEdge(e.clientY));
    // 点击面板/底栏之外的区域 → 收起面板
    document.addEventListener('pointerdown', (e) => {
      if (!panelEl || panelEl.classList.contains('hidden')) return;
      if (e.target.closest && e.target.closest('#dock, #dock-panel, .modal-mask')) return;
      closePanel();
    });
    // 主题跟随系统：系统深浅变化时实时切换
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onSystemTheme = () => { if ((settings.theme || 'auto') === 'auto') applySettings(); };
      if (mq.addEventListener) mq.addEventListener('change', onSystemTheme);
      else if (mq.addListener) mq.addListener(onSystemTheme);
    }
    setInterval(updateClock, 30000);
  }

  function updateClock() {
    const el = $('tb-time');
    if (!el) return;
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    el.textContent = p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function startClock() { updateClock(); }

  /* ============================================================
     通用组件：Toast / Modal / Prompt / Confirm / 文件选择
     ============================================================ */
  function toast(msg, type) {
    const t = document.createElement('div');
    t.className = 'toast ' + (type === 'err' ? 'err' : 'ok');
    t.textContent = msg;
    toastRoot.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .5s'; setTimeout(() => t.remove(), 500); }, 2600);
  }

  function modal({ title, body, actions, wide }) {
    setEdge(null);
    return new Promise((resolve) => {
      const root = $('modal-root');
      root.innerHTML = `
        <div class="modal-mask">
          <div class="modal-card ${wide ? 'wide' : ''}">
            <h3>${title}</h3>
            <div class="md">${body}</div>
            <div class="modal-actions"></div>
          </div>
        </div>
      `;
      const done = (v) => { root.innerHTML = ''; resolve(v); updateEdge(lastY); };
      const acts = root.querySelector('.modal-actions');
      actions.forEach((a, i) => {
        const b = document.createElement('button');
        b.className = 'pill-btn ' + (a.primary ? 'primary' : '');
        b.textContent = a.label;
        b.addEventListener('click', () => done(a.id));
        acts.appendChild(b);
      });
      root.querySelector('.modal-mask').addEventListener('click', (e) => {
        if (e.target === e.currentTarget) done(null);
      });
    });
  }

  function confirm(title, message) {
    return modal({ title, body: esc(message), actions: [
      { id: false, label: '取消' },
      { id: true, label: '确定', primary: true },
    ] });
  }

  function prompt(title, message, initial) {
    setEdge(null);
    return new Promise((resolve) => {
      const root = $('modal-root');
      root.innerHTML = `
        <div class="modal-mask">
          <div class="modal-card">
            <h3>${title}</h3>
            <div class="md">${message}</div>
            <input type="text" id="modal-input" value="${esc(initial || '')}" placeholder="在此输入…" style="width:100%">
            <div class="modal-actions">
              <button class="pill-btn" id="modal-cancel">取消</button>
              <button class="pill-btn primary" id="modal-ok">确定</button>
            </div>
          </div>
        </div>
      `;
      const input = $('modal-input');
      input.focus();
      input.select();
      const done = (v) => { root.innerHTML = ''; resolve(v); updateEdge(lastY); };
      $('modal-ok').addEventListener('click', () => done(input.value));
      $('modal-cancel').addEventListener('click', () => done(null));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value); if (e.key === 'Escape') done(null); });
      root.querySelector('.modal-mask').addEventListener('click', (e) => { if (e.target === e.currentTarget) done(null); });
    });
  }

  function choose(title, message, options) {
    return modal({ title, body: esc(message), actions: [
      { id: null, label: '取消' },
      ...options.map((o, i) => ({ id: o.id, label: o.label, primary: i === 0 })),
    ] });
  }

  function pickFiles(accept, multiple) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.multiple = multiple;
      input.style.display = 'none';
      document.body.appendChild(input);
      input.addEventListener('change', () => {
        resolve(input.files ? Array.from(input.files) : null);
        input.remove();
      });
      input.addEventListener('cancel', () => { resolve(null); input.remove(); });
      input.click();
    });
  }

  /* ---------------- 工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmtBadge(f) {
    const label = f === 'fountain' ? 'Fountain' : f === 'txt' ? 'TXT' : 'Markdown';
    return '<span style="font-family:var(--font-mono);font-size:10px">' + label + '</span>';
  }
  function timeAgo(iso) {
    if (!iso) return '刚刚';
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    return Math.floor(h / 24) + ' 天前';
  }
  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  return {
    boot, renderLaunch, enterApp, enterBook,
    toast, confirm, prompt, choose, pickFiles,
    openPanel, closePanel, refreshDockPanel,
    getSettings: () => settings,
    saveSettings,
  };
})();
