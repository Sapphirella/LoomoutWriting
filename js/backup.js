/* ============================================================
   炉猫写作 Loomout · 完整备份系统
   - 导出：整个仓库打包为 zip 下载
   - 导入：解析 zip 恢复到仓库（防目录穿越 / 过滤系统文件）
   ============================================================ */
window.LM = window.LM || {};

LM.Backup = (function () {

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  /** 导出完整备份 zip */
  async function exportZip() {
    if (!window.JSZip) throw new Error('压缩组件未加载');
    const zip = new JSZip();
    const tree = await LM.Storage.listTree('');

    for (const item of tree) {
      if (item.kind !== 'file') continue;
      const content = await LM.Storage.readText(item.path);
      zip.file(item.path, content === null ? '' : content);
    }

    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '炉猫写作-备份-' + stamp() + '.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return zip.length; // 文件条目数
  }

  /** 导入 zip 备份，写入当前仓库 */
  async function importZip(file, onProgress) {
    if (!window.JSZip) throw new Error('压缩组件未加载');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const entries = [];

    zip.forEach((path, entry) => {
      if (entry.dir) return;
      const parts = path.split('/');
      // 过滤系统文件与目录穿越
      if (parts.some(p => p === '..' || p === '.' || p === '')) return;
      if (parts.includes('__MACOSX')) return;
      if (parts[parts.length - 1] === '.DS_Store') return;
      entries.push({ path, entry });
    });

    entries.sort((a, b) => a.path.localeCompare(b.path));
    let count = 0;
    for (const { path, entry } of entries) {
      const content = await entry.async('string');
      await LM.Storage.writeText(path, content);
      count++;
      if (onProgress && count % 10 === 0) onProgress(count, entries.length);
    }
    return count;
  }

  /** 下载任意 Blob（备用） */
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /* ---------------- 文件夹备份（zip 之外的方式） ---------------- */

  /** 按相对路径写入任意文件夹句柄 */
  async function writeIntoDir(dirHandle, relPath, content) {
    const parts = relPath.split('/');
    let dir = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: true });
    }
    const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const w = await fh.createWritable();
    await w.write(content);
    await w.close();
  }

  /**
   * 导出完整备份到用户选择的文件夹（生成带日期的子文件夹，内容与仓库一致）
   * 返回 { name, count }，用户取消返回 null
   */
  async function exportToFolder() {
    if (!window.showDirectoryPicker) throw new Error('当前浏览器不支持文件夹导出');
    const parent = await window.showDirectoryPicker({ mode: 'readwrite' });
    if (!parent) return null;
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
    const dir = await parent.getDirectoryHandle('炉猫写作备份-' + stamp, { create: true });
    const tree = await LM.Storage.listTree('');
    let count = 0;
    for (const item of tree) {
      if (item.kind !== 'file') continue;
      const content = await LM.Storage.readText(item.path);
      if (content === null) continue;
      await writeIntoDir(dir, item.path, content);
      count++;
    }
    return { name: dir.name, count };
  }

  return { exportZip, importZip, exportToFolder, downloadBlob };
})();
