/* ============================================================
   炉猫写作 Loomout · 排版变换工具
   段首缩进 / 段落间距 的增删变换
   ============================================================ */
window.LM = window.LM || {};

LM.Typeset = (function () {
  const IDENT = '\u3000\u3000'; // 两个全角空格

  /** 段首自动空两格（仅作用于非空行，已缩进的跳过） */
  function indentParagraphs(text) {
    return String(text || '').split('\n').map(l => {
      if (!l.trim()) return l;
      return l.startsWith(IDENT) ? l : IDENT + l;
    }).join('\n');
  }

  /** 移除全部段首空格（全角两格 或 半角两格） */
  function unindentParagraphs(text) {
    return String(text || '').split('\n').map(l => l.replace(/^(\u3000\u3000| {2})/, '')).join('\n');
  }

  /** 段间自动插入空行（段落之间以空行分隔） */
  function addParaSpacing(text) {
    const lines = String(text || '').split('\n');
    const out = [];
    let prevBlank = true;
    for (const l of lines) {
      if (l.trim()) {
        if (!prevBlank) out.push('');
        out.push(l);
        prevBlank = false;
      } else {
        if (!prevBlank) out.push('');
        prevBlank = true;
      }
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  /** 移除全部段间空行（段落之间只保留单个换行） */
  function removeParaSpacing(text) {
    return String(text || '').replace(/\r?\n[ \t]*\r?\n+/g, '\n');
  }

  return { indentParagraphs, unindentParagraphs, addParaSpacing, removeParaSpacing };
})();
