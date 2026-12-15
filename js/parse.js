/* ============================================================
   炉猫写作 Loomout · 多格式文档解析
   支持 .txt .md/.markdown .docx .fountain/.fsp
   - 编码识别：UTF-8 → GB18030 回退
   - 长篇小说自动按「第X章」拆分章节
   ============================================================ */
window.LM = window.LM || {};

LM.Parse = (function () {

  /** 解码 Buffer，UTF-8 出现乱码则回退 GB18030 */
  function decodeText(buf) {
    // UTF-8 严格解码
    try {
      const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      // 检测替换字符比例
      const sample = utf8.slice(0, Math.min(utf8.length, 4000));
      const bad = (sample.match(/\uFFFD/g) || []).length;
      if (bad / Math.max(sample.length, 1) < 0.005) return utf8;
    } catch (e) { /* fall through */ }
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch (e) {
      return new TextDecoder('utf-8').decode(buf);
    }
  }

  /** 章节标题匹配：第X章/回/节…、Chapter N、楔子/序章/尾声/番外… */
  const CHAPTER_RE = /^\s*#{0,3}\s*((?:第[0-9零一二三四五六七八九十百千两]+[章回节卷部集篇][^\n]{0,40})|(?:楔子|序章|序言|引子|前言|尾声|终章|后记|番外)(?:[^\n]{0,40})?)\s*$/;
  const CHAPTER_EN_RE = /^\s*#{0,3}\s*(Chapter|CHAPTER|Part|PART)\s+[0-9IVXLC]+[^\n]{0,40}$/;

  function cleanTitle(t) {
    return t.replace(/^[#\s]+/, '').replace(/[*_`~]/g, '').trim() || '未命名章节';
  }

  /** 按章节标题拆分文本 */
  function splitChapters(text) {
    const lines = text.split(/\r?\n/);
    const chapters = [];
    let cur = [];
    let curTitle = '';
    let hasSplit = false;

    const pushCur = () => {
      const content = cur.join('\n').replace(/^\n+|\n+$/g, '');
      if (content || chapters.length === 0) {
        chapters.push({ title: curTitle, content });
      }
      cur = [];
    };

    for (const line of lines) {
      const m = line.match(CHAPTER_RE) || line.match(CHAPTER_EN_RE);
      if (m) {
        if (cur.length > 0 || chapters.length > 0) {
          pushCur();
          hasSplit = true;
        }
        curTitle = cleanTitle(m[1]);
      } else {
        cur.push(line);
      }
    }
    pushCur();

    // 拆不出来（无标题或仅一节）→ 整篇作为一章（保留已有标题）
    if (!hasSplit && chapters.length <= 1) {
      const only = chapters[0];
      return [{ title: only && only.title ? only.title : '', content: only ? only.content : text.replace(/^\n+|\n+$/g, '') }];
    }
    return chapters.filter(c => c.content !== '' || c.title);
  }

  /** 解析一个 File，返回 { title, format, chapters:[{title, content, format}] } */
  async function parseFile(file) {
    const name = file.name || '未命名';
    const ext = (name.split('.').pop() || '').toLowerCase();
    let format = 'md';

    if (ext === 'fountain' || ext === 'fsp') {
      format = 'fountain';
      const text = await file.text();
      return {
        title: name.replace(/\.[^.]+$/, ''),
        format,
        chapters: [{ title: '', content: text.replace(/^\n+|\n+$/g, ''), format }],
      };
    }

    if (ext === 'docx' || ext === 'doc') {
      if (!window.mammoth) throw new Error('docx 解析组件未加载');
      const buf = await file.arrayBuffer();
      const result = await window.mammoth.extractRawText({ arrayBuffer: buf });
      const chapters = splitChapters(result.value || '');
      return {
        title: name.replace(/\.[^.]+$/, ''),
        format: 'md',
        chapters: chapters.map(c => ({ ...c, format: 'md' })),
      };
    }

    // txt / text → 纯文本格式
    if (ext === 'txt' || ext === 'text') {
      const buf = await file.arrayBuffer();
      const text = decodeText(buf);
      const chapters = splitChapters(text);
      return {
        title: name.replace(/\.[^.]+$/, ''),
        format: 'txt',
        chapters: chapters.map(c => ({ ...c, format: 'txt' })),
      };
    }

    // md / markdown → markdown 格式
    if (ext === 'md' || ext === 'markdown') {
      const buf = await file.arrayBuffer();
      const text = decodeText(buf);
      const chapters = splitChapters(text);
      return {
        title: name.replace(/\.[^.]+$/, ''),
        format: 'md',
        chapters: chapters.map(c => ({ ...c, format: 'md' })),
      };
    }

    // 未知扩展名 → 按文本处理
    const text = await file.text();
    const chapters = splitChapters(text);
    return {
      title: name.replace(/\.[^.]+$/, ''),
      format: 'md',
      chapters: chapters.map(c => ({ ...c, format: 'md' })),
    };
  }

  /** 统计字数：中文字符 + 英文单词 */
  function countWords(text) {
    const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
    const words = (text.match(/[A-Za-z0-9]+/g) || []).length;
    const punct = (text.match(/[，。！？；：、“”‘’（）《》【】——…·,.!?;:'"()\[\]]/g) || []).length;
    return { cjk, words, punct, total: cjk + words + punct };
  }

  return { parseFile, splitChapters, countWords, decodeText };
})();
