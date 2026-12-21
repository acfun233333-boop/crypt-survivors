// Shared GA4 matrix cross-link, share/download & tool-use event tracker
(() => {
  if (typeof window === 'undefined' || window.__matrixGaBound) return;
  window.__matrixGaBound = true;
  const siteSlug = location.pathname.split('/').filter(Boolean)[0] || 'root';
  let lastToolTs = 0;

  const sendEvt = (name, params) => {
    try {
      if (typeof window.gtag === 'function') window.gtag('event', name, { site_slug: siteSlug, ...params });
    } catch { /* ignore analytics errors */ }
  };

  document.addEventListener('click', (e) => {
    const a = e.target?.closest?.('a[href]');
    if (a) {
      const href = a.getAttribute('href') || '';
      if (a.hasAttribute('data-matrix-link') || (href.includes('acfun233333-boop.github.io/') && !href.includes(`/${siteSlug}/`))) {
        const m = href.match(/github\.io\/([^/?#]+)/);
        sendEvt('matrix_cross_click', { target_site: m ? m[1] : href, link_text: (a.textContent || '').trim().slice(0, 60) });
      }
      return;
    }
    const btn = e.target?.closest?.('button, [role="button"]');
    if (!btn) return;
    const label = `${btn.id || ''} ${btn.textContent || ''}`.toLowerCase();
    const actionLabel = (btn.id || btn.textContent || '').trim().slice(0, 60);
    if (/download|share|copy|png|export|certificate|challenge|导出|下载|分享|复制|证书/.test(label)) {
      sendEvt('share_or_download', { action_label: actionLabel });
    } else if (Date.now() - lastToolTs > 4000) {
      lastToolTs = Date.now();
      sendEvt('tool_use', { action_label: actionLabel });
    }
  }, { passive: true });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || Date.now() - lastToolTs <= 4000) return;
    lastToolTs = Date.now();
    sendEvt('tool_use', { action_label: (el.id || el.name || el.tagName).slice(0, 60) });
  }, { passive: true });
})();
