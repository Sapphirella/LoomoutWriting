/* ============================================================
   炉猫写作 Loomout · 启动脚本
   ============================================================ */
(function () {
  async function boot() {
    try {
      LM.Editor.init();
      await LM.UI.boot();
    } catch (e) {
      console.error('Loomout 启动失败', e);
      document.body.innerHTML = '<div style="padding:40px;font-family:system-ui">启动失败：' + (e && e.message ? e.message : e) + '</div>';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
