/* ============================================================
   炉猫写作 Loomout · 行级 Diff
   用于备份版本对比：删去的内容标红，增加的内容标绿
   ============================================================ */
window.LM = window.LM || {};

LM.Diff = (function () {

  /** 行级 LCS diff。a/b 为行数组，返回 [{t:'='|'+'|'-', s:line}] */
  function diffLines(a, b) {
    const n = a.length, m = b.length;

    // 超大文本退化为「前后缀裁剪 + 中间整体标记」
    if (n > 1500 || m > 1500) {
      let head = 0, tail = 0;
      const maxHead = Math.min(n, m);
      while (head < maxHead && a[head] === b[head]) head++;
      const maxTail = Math.min(n - head, m - head);
      while (tail < maxTail && a[n - 1 - tail] === b[m - 1 - tail]) tail++;
      const out = [];
      for (let i = 0; i < head; i++) out.push({ t: '=', s: a[i] });
      for (let i = head; i < n - tail; i++) out.push({ t: '-', s: a[i] });
      for (let i = head; i < m - tail; i++) out.push({ t: '+', s: b[i] });
      for (let i = n - tail; i < n; i++) out.push({ t: '=', s: a[i] });
      return out;
    }

    // DP 求 LCS
    const dp = new Array(n + 1);
    for (let i = 0; i <= n; i++) dp[i] = new Array(m + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }

    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { out.push({ t: '=', s: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: '-', s: a[i] }); i++; }
      else { out.push({ t: '+', s: b[j] }); j++; }
    }
    while (i < n) { out.push({ t: '-', s: a[i] }); i++; }
    while (j < m) { out.push({ t: '+', s: b[j] }); j++; }
    return out;
  }

  /** 生成对比 HTML：+ 绿色 / - 红色 / = 灰（连续上下文折叠） */
  function renderHtml(diff, ctxLimit) {
    ctxLimit = ctxLimit || 3;
    const esc = (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const parts = [];
    let ctxRun = 0, ctxBuf = [];
    const flushCtx = () => {
      if (!ctxBuf.length) return;
      if (ctxBuf.length > ctxLimit * 2 + 1) {
        const keep = ctxBuf.slice(0, ctxLimit);
        for (const l of keep) parts.push('<div class="diff-ctx">' + esc(l) + '</div>');
        parts.push('<div class="diff-ellipsis">⋯ 中间未改动内容已折叠 ⋯</div>');
        for (const l of ctxBuf.slice(-ctxLimit)) parts.push('<div class="diff-ctx">' + esc(l) + '</div>');
      } else {
        for (const l of ctxBuf) parts.push('<div class="diff-ctx">' + esc(l) + '</div>');
      }
      ctxBuf = [];
      ctxRun = 0;
    };
    for (const d of diff) {
      if (d.t === '=') { ctxBuf.push(d.s); ctxRun++; continue; }
      flushCtx();
      const mark = d.t === '+' ? '＋' : '－';
      const cls = d.t === '+' ? 'diff-add' : 'diff-del';
      parts.push('<div class="' + cls + '">' + mark + ' ' + (esc(d.s) || '&nbsp;') + '</div>');
    }
    flushCtx();
    return '<div class="diff-wrap">' + parts.join('') + '</div>';
  }

  return { diffLines, renderHtml };
})();
