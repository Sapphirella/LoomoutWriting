/* ============================================================
   炉猫写作 Loomout · Fountain 剧本语法渲染器
   支持：场景标题 / 动作 / 角色 / 对话 / 括号提示 / 转场 /
   居中 / 歌词 / 章节 & 概要 / 批注删除 / 双人对话
   中英文角色名均支持
   ============================================================ */
window.LM = window.LM || {};

LM.Fountain = (function () {
  const SCENE_RE = /^(INT|EXT|INT\.\/EXT|I\.?\/?E\.?|EST|INT\/EXT|INT\.\/EXT\.)[.\s\/]/i;
  const TRANS_RE = /^(\s*>\s*.*$)|^((\w+\s+)?(CUT TO|FADE OUT|FADE IN|DISSOLVE TO|FADE TO BLACK|SMASH CUT TO|MATCH CUT TO|CUT TO BLACK|IRIS OUT|IRIS IN)):?$/i;
  const CENTERED_RE = /^>.*<$/;
  // 角色名：大写拉丁 / 中文 / 数字 / 空格 / . ' -
  const CHAR_CHARS = /^[A-Z0-9 .'\u4e00-\u9fff-]{1,}$/;
  const PAREN_RE = /^[（(].*[）)]$/;
  const SECTION_RE = /^#+/;
  const SYNOPSIS_RE = /^=/;
  const SENT_PUNCT = /[，。！？；：、,.!?;:]/;

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  /** 行内格式：*斜体* **粗体** _下划线_ [[注释]]删除 */
  function inline(s) {
    let t = esc(s)
      .replace(/\[\[.*?\]\]/g, '')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/_([^_]+)_/g, '<u>$1</u>');
    return t;
  }

  /** 判断一行是否为“角色名” */
  function isCharacter(line, nextNonEmpty) {
    const clean = line.replace(/\(.*\)$/, '').trim();
    if (!clean || clean.length > 24) return false;
    if (!/[A-Za-z\u4e00-\u9fff]/.test(clean)) return false;   // 必须含字母或汉字
    if (!CHAR_CHARS.test(clean)) return false;                // 只允许名字字符
    if (SENT_PUNCT.test(clean)) return false;                 // 含句读 → 不是名字
    if (clean.endsWith(':') || clean.endsWith('.')) return false;

    const n = (nextNonEmpty || '').trim();
    if (!n) return false;
    if (SCENE_RE.test(n) || CENTERED_RE.test(n) || TRANS_RE.test(n) || n.startsWith('>')) return false;
    if (SECTION_RE.test(n) || SYNOPSIS_RE.test(n)) return false;
    // 下一行若是括号提示 → 仍可视为对话前奏
    if (PAREN_RE.test(n)) return true;
    // 下一行若又是一个“角色样”行 → 拒绝（避免把连续短句误判）
    return !(CHAR_CHARS.test(n) && n.length <= 24 && !SENT_PUNCT.test(n));
  }

  function render(text) {
    // 去除注释块 /* ... */ 与批注 [[...]]
    const cleaned = String(text || '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\[\[.*?\]\]/g, '');

    const lines = cleaned.split(/\r?\n/);
    const out = [];
    let dual = false;        // 双人对话块
    let inDialogue = false;  // 对话上下文（角色名之后）

    function closeDual() {
      if (dual) { out.push('</div>'); dual = false; }
      inDialogue = false;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\s+$/, '');
      if (!line.trim()) { closeDual(); continue; }

      const trimmed = line.trim();

      // 章节 / 概要
      if (SECTION_RE.test(trimmed)) {
        closeDual();
        out.push('<div class="section">' + inline(trimmed.replace(/^#+\s*/, '')) + '</div>');
        continue;
      }
      if (SYNOPSIS_RE.test(trimmed)) {
        closeDual();
        out.push('<div class="synopsis">' + inline(trimmed.replace(/^=\s*/, '')) + '</div>');
        continue;
      }

      // 场景标题
      if (SCENE_RE.test(trimmed) || trimmed.startsWith('.')) {
        closeDual();
        out.push('<div class="scene-heading">' + inline(trimmed.replace(/^\./, '')) + '</div>');
        continue;
      }

      // 居中（强制）—— 必须在转场之前判断
      if (trimmed.startsWith('>') && trimmed.endsWith('<')) {
        closeDual();
        out.push('<div class="centered">' + inline(trimmed.slice(1, -1)) + '</div>');
        continue;
      }

      // 转场
      if (TRANS_RE.test(trimmed) || trimmed.startsWith('>')) {
        closeDual();
        out.push('<div class="transition">' + inline(trimmed.replace(/^>\s*/, '')) + '</div>');
        continue;
      }

      // 双人对话标记 ^
      if (trimmed.startsWith('^')) {
        if (!dual) { out.push('<div class="dual">'); dual = true; }
        inDialogue = true;
        out.push('<div class="dialogue">' + inline(trimmed.replace(/^\^/, '')) + '</div>');
        continue;
      }

      // 歌词 ~
      if (trimmed.startsWith('~')) {
        closeDual();
        out.push('<div class="lyrics">' + inline(trimmed.replace(/^~/, '')) + '</div>');
        continue;
      }

      // 角色名（找到下一段非空行）
      let nextNonEmpty = '';
      for (let j = i + 1; j < lines.length; j++) {
        const n = lines[j].trim();
        if (n) { nextNonEmpty = n; break; }
      }
      if (isCharacter(trimmed, nextNonEmpty)) {
        closeDual();
        const paren = trimmed.match(/\(.*\)$/);
        out.push('<div class="character">' + inline(trimmed.replace(/\(.*\)$/, '')) +
          (paren ? ' <span class="parenthetical">' + inline(paren[0]) + '</span>' : '') +
          '</div>');
        inDialogue = true;
        continue;
      }

      // 括号提示（仅在对话上下文）
      if (PAREN_RE.test(trimmed)) {
        out.push(inDialogue
          ? '<div class="parenthetical">' + inline(trimmed) + '</div>'
          : '<div class="action">' + inline(trimmed) + '</div>');
        continue;
      }

      // 对话 / 动作
      out.push(inDialogue
        ? '<div class="dialogue">' + inline(trimmed) + '</div>'
        : '<div class="action">' + inline(trimmed) + '</div>');
    }
    closeDual();

    return '<div class="fountain">' + out.join('') + '</div>';
  }

  return { render };
})();
