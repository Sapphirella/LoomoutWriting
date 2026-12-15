/* ============================================================
   炉猫写作 Loomout · 插件注册表
   像 Obsidian 一样支持插件：注册 → 设置中启用/禁用
   当前仅注册内置占位插件，具体实现留待后续版本
   ============================================================ */
window.LM = window.LM || {};

LM.Plugins = (function () {
  const registry = {};

  /** 注册一个插件定义 { id, name, description, version, author, builtin, ready } */
  function register(def) {
    if (!def || !def.id) return;
    registry[def.id] = Object.assign({
      name: def.id,
      description: '',
      version: '0.0.0',
      author: 'Loomout',
      builtin: false,
      ready: false,   // ready=false 表示尚未实现，设置中显示「开发中」
    }, def);
  }

  function list() {
    return Object.values(registry).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }

  function get(id) { return registry[id] || null; }

  return { register, list, get };
})();

// ---- 内置占位插件（已登记，待后续实现） ----
LM.Plugins.register({
  id: 'book-notes',
  name: '读书笔记 · 高亮与批注',
  description: '在正文中高亮段落并添加批注，支持导出读书笔记。',
  version: '0.1.0',
  author: 'Loomout',
  builtin: true,
  ready: false,
});
LM.Plugins.register({
  id: 'white-noise',
  name: '白噪音壁纸',
  description: '沉浸式写作壁纸与白噪音背景音，提升专注力。',
  version: '0.1.0',
  author: 'Loomout',
  builtin: true,
  ready: false,
});
