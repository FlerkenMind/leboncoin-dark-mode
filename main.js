// ==UserScript==
// @name         Leboncoin Dark Mode
// @namespace    https://github.com/FlerkenMind
// @version      1.0.0
// @description  Dark mode for Leboncoin: light, readable text, correct colors, photos left untouched. Controlled from your userscript manager's menu (no keyboard shortcuts).
// @author       FlerkenMind
// @license      MIT
// @homepageURL  https://github.com/FlerkenMind/vinted-dark-mode
// @supportURL   https://github.com/FlerkenMind/vinted-dark-mode/issues
// @match        *://*.leboncoin.fr/*
// @noframes
// @run-at       document-start
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  // Run in the top page only: embedded frames (payment forms, widgets...) are inverted together with the page.
  // Without this guard they would be inverted twice.
  if (window.top !== window.self) return;

  const DEBUG = true; // set to false to silence the console messages (F12)
  const STORAGE_KEY = 'leboncoinDarkEnabled';
  const MODE_KEY = 'leboncoinDarkMode';
  const PAUSE = 'ldm-pause';          // class on <html>: leave the site as it is
  const KEEP = 'data-ldm-keep';       // already-dark zone: kept as the site drew it
  const LIFT = 'data-ldm-lift';       // element raised above images (carousel arrows, buttons...)
  const SCRIM = 'data-ldm-scrim';     // modal backdrop (translucent dark background)
  const HUE = 'data-ldm-hue';         // small colored UI element whose hue is restored (balanced mode)
  const log = (...a) => { if (DEBUG) console.log('[Leboncoin Dark Mode]', ...a); };

  /*
   * How it works: the whole page is inverted (white <-> black, so dark text becomes light text) with a hue
   * rotation that keeps colors recognizable (the orange brand color stays orange, a red error stays red).
   * Then the inversion is undone where it would look wrong: photos, videos, maps, ads, already-dark zones
   * and modal backdrops. SVG icons loaded as <img> are NOT restored: they follow the page, so dark icons turn
   * light instead of disappearing on a dark background.
   */
  const MEDIA = `img:not([src*=".svg" i]):not([src^="data:image/svg" i]), video, canvas, embed, object,
    iframe[src*="youtube" i], iframe[src*="youtu.be" i], iframe[src*="vimeo" i], iframe[src*="dailymotion" i], iframe[src*=".pdf" i],
    iframe[id^="google_ads_iframe" i], iframe[src*="doubleclick" i], iframe[src*="googlesyndication" i],
    [style*="background-image"], [style*="background: url"], [style*="background:url"]`;

  const buildCSS = () => `
    @media not print {
      html {
        background: #fff !important;
        filter: ${filterValue()} !important;
      }
      ${MEDIA} {
        filter: ${filterValue()} !important;
      }
      [style*="background-image"] :is(img, video, canvas),
      [style*="background: url"] :is(img, video, canvas),
      [style*="background:url"] :is(img, video, canvas) {
        filter: none !important;
      }

      /* Already-dark zones: double inversion = the original look */
      [${KEEP}] {
        filter: ${filterValue()} !important;
      }
      [${KEEP}] :is(${MEDIA}) {
        filter: none !important;
      }

      /* A filter creates a layer that covers positioned elements placed before it in the page:
         raise those elements (carousel arrows, buttons over a photo...). */
      [${LIFT}] {
        z-index: 1 !important;
      }

      /* Balanced mode: restore the hue of small colored UI elements (chain: hue-rotate, then the page inversion) */
      [${HUE}] {
        filter: hue-rotate(180deg) !important;
      }

      /* Modal backdrops: their color is pre-inverted so it becomes dark again after the page filter */
      html:not(.${PAUSE}) [${SCRIM}] {
        background-color: var(--ldm-scrim) !important;
      }

      /* Pause: site already dark, or full-screen photo viewer open */
      html.${PAUSE} {
        filter: none !important;
      }
      html.${PAUSE} :is(${MEDIA}, [${KEEP}], [${HUE}]) {
        filter: none !important;
      }
    }
  `;

  let enabled = true;
  try { enabled = GM_getValue(STORAGE_KEY, true); } catch (e) {}

  /*
   * Three color modes (switch from your userscript manager's menu):
   *  - balanced (default): simple inversion for the whole page, so photos get back EXACTLY their colors, plus a hue
   *    rotation on small colored interface elements (buttons, badges, banners, colored text) that contain no photo.
   *    The orange brand color stays orange, a red error stays red, and photos stay faithful.
   *  - hue: the whole page is hue-rotated. Colors are consistent everywhere, but very saturated photos look
   *    slightly washed out.
   *  - exact: simple inversion only. Photos are exact, but interface hues become complementary
   *    (orange -> blue, red -> cyan).
   */
  const MODES = ['balanced', 'hue', 'exact'];
  let mode = 'balanced';
  try { const m = GM_getValue(MODE_KEY, 'balanced'); if (MODES.includes(m)) mode = m; } catch (e) {}
  const filterValue = () => (mode === 'hue' ? 'invert(1) hue-rotate(180deg)' : 'invert(1)');

  /* ───────── Style injection ───────── */
  let styleEl = null;
  let styleSeen = false; // has the style element been seen in the page yet? (some managers add it with a delay)
  let sheet = null;

  function inject() {
    styleSeen = false;
    if (typeof GM_addStyle === 'function') {
      try {
        const el = GM_addStyle(buildCSS());
        if (el && el.setAttribute) { el.setAttribute('data-ldm-style', ''); styleEl = el; styleSeen = !!el.isConnected; return; }
      } catch (e) {}
    }
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(buildCSS());
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      return;
    } catch (e) {}
    styleEl = document.createElement('style');
    styleEl.setAttribute('data-ldm-style', '');
    styleEl.textContent = buildCSS();
    (document.head || document.documentElement).appendChild(styleEl);
    styleSeen = true;
  }

  function remove() {
    document.querySelectorAll('style[data-ldm-style]').forEach((x) => x.remove());
    if (styleEl) { styleEl.remove(); styleEl = null; }
    if (sheet) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
      sheet = null;
    }
  }

  /* ───────── Color helpers ───────── */
  function parseColor(c) {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return null;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    if (p.length < 3 || p.some((x) => Number.isNaN(x))) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  const luminance = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  const hasOwnText = (el) => { for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) return true; return false; };
  const isDarkBg = (el, minAlpha) => {
    const c = parseColor(getComputedStyle(el).backgroundColor);
    return !!c && c.a >= minAlpha && luminance(c) < 0.3;
  };

  /* ───────── 1. Is the site already dark? (native theme turned on, for example) ───────── */
  function pageIsDark() {
    const body = document.body;
    if (!body) return false;
    const vw = window.innerWidth, vh = window.innerHeight;
    // innermost to outermost: the first opaque background covering the window decides
    const chain = [];
    let el = body;
    for (let i = 0; i < 3 && el; i++) { chain.unshift(el); el = el.firstElementChild; }
    chain.push(document.documentElement);
    for (const n of chain) {
      if (n !== document.documentElement) {
        const r = n.getBoundingClientRect();
        if (r.width < vw * 0.95 || r.height < vh * 0.5) continue;
      }
      const c = parseColor(getComputedStyle(n).backgroundColor);
      if (c && c.a >= 0.9) return luminance(c) < 0.3;
    }
    return false;
  }

  /* ───────── 2. Is a full-screen photo viewer open? ───────── */
  function viewerOpen() {
    if (!document.body) return false;
    const vw = window.innerWidth, vh = window.innerHeight;
    let layer = false, photo = false;
    for (const el of document.elementsFromPoint(vw / 2, vh / 2).slice(0, 20)) {
      if (el === document.documentElement || el === document.body) continue;
      const r = el.getBoundingClientRect();
      if (!layer && r.width >= vw * 0.9 && r.height >= vh * 0.9) {
        const cs = getComputedStyle(el);
        const z = parseInt(cs.zIndex, 10);
        if (cs.position === 'fixed' && Number.isFinite(z) && z > 0) layer = true;
      }
      if (!photo && /^(IMG|VIDEO|CANVAS)$/.test(el.tagName) && r.width >= vw * 0.3 && r.height >= vh * 0.3) photo = true;
    }
    return layer && photo;
  }

  function checkPause() {
    const root = document.documentElement;
    if (!root) return;
    let pause = false;
    try { pause = enabled && (pageIsDark() || viewerOpen()); } catch (e) {}
    if (root.classList.contains(PAUSE) !== pause) log(pause ? 'paused (site already dark, or photo viewer open)' : 'resumed');
    root.classList.toggle(PAUSE, pause);
  }

  /* ───────── 3. Already-dark zones + modal backdrops ───────── */
  const PANEL_SEL = 'div, section, aside, header, footer, nav, ul, article, main';
  const label = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''));
  const mark = (el, why) => {
    el.querySelectorAll(`[${KEEP}]`).forEach((x) => x.removeAttribute(KEEP)); // no double inversion
    el.setAttribute(KEEP, '');
    log(why, label(el));
  };

  // A backdrop = a full-screen, fixed, translucent dark element. Inverted with the page it would LIGHTEN the content
  // behind a dialog instead of dimming it. Its color is replaced by the "pre-inverted" color, which turns back into
  // the exact original color after the page filter. Its children (the dialog itself) are not touched.
  const HUE180 = [[-0.574, 1.430, 0.144], [0.426, 0.430, 0.144], [0.426, 1.430, -0.856]];
  function preimage(c) { // color x such that filter(x) = c
    const h = mode === 'hue' ? HUE180.map((row) => row[0] * c.r + row[1] * c.g + row[2] * c.b) : [c.r, c.g, c.b];
    const cl = (v) => Math.max(0, Math.min(255, Math.round(255 - v)));
    return `rgba(${cl(h[0])}, ${cl(h[1])}, ${cl(h[2])}, ${c.a})`;
  }
  function applyScrim(el) {
    const c = parseColor(el.getAttribute(SCRIM));
    if (c) el.style.setProperty('--ldm-scrim', preimage(c));
  }

  function isScrim(el, vw, vh) {
    if (el === document.body || el === document.documentElement) return false;
    const r = el.getBoundingClientRect();
    if (r.width < vw * 0.9 || r.height < vh * 0.9) return false;
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
    const c = parseColor(cs.backgroundColor);
    return !!c && c.a >= 0.15 && c.a <= 0.95 && luminance(c) < 0.3;
  }

  function scanOverlays() {
    if (!document.body) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const cands = new Set(document.querySelectorAll('[role="dialog"], [aria-modal="true"]'));
    for (const c of document.body.children) { cands.add(c); for (const g of c.children) cands.add(g); }
    for (const d of [...cands]) if (d.parentElement) for (const s of d.parentElement.children) cands.add(s);
    for (const el of cands) {
      if (el.hasAttribute(SCRIM)) continue;
      if (isScrim(el, vw, vh)) {
        el.setAttribute(SCRIM, getComputedStyle(el).backgroundColor); // read before our rule applies
        applyScrim(el);
        log('modal backdrop pre-inverted:', label(el));
      }
    }
  }

  function scanDark(root) {
    if (!root || root.nodeType !== 1) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const minArea = vw * vh * 0.06;
    const area = (r) => r.width * r.height;
    const rr = root.getBoundingClientRect();
    if (area(rr) < minArea * 0.5) return; // small element (button, chip...): nothing to do

    const list = root.matches(PANEL_SEL) ? [root] : [];
    let n = 0;
    for (const el of root.querySelectorAll(PANEL_SEL)) { list.push(el); if (++n > 4000) break; }

    for (const el of list) {
      if (el === document.body || el === document.documentElement) continue;
      if (el.hasAttribute(KEEP) || el.closest(`[${KEEP}]`)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 160 || r.height < 100 || area(r) < minArea) continue;
      if (r.width >= vw * 0.98 && r.height >= vh * 0.9) continue; // page wrapper: never
      if (!isDarkBg(el, 0.5)) continue;
      mark(el, 'already-dark zone kept:');
    }
  }

  /* ───────── 3b. Balanced mode: restore the hue of small colored UI elements ─────────
   * With a simple inversion, an orange button turns blue and a red error turns cyan. A colored element that holds no
   * photo can safely get a hue rotation (the chain "hue-rotate then page inversion" keeps its hue and flips its
   * lightness). Photos are never touched, so they keep their exact colors. */
  const chroma = (c) => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / 255;
  const PHOTO_SEL = 'img:not([src*=".svg" i]):not([src^="data:image/svg" i]), video, canvas, iframe, embed, object, [style*="background-image"], [style*="background: url"], [style*="background:url"]';

  function hasPositionedDescendant(el) {
    // a filter makes its element the containing block of absolute / fixed descendants: avoid breaking layouts
    let n = 0;
    for (const d of el.querySelectorAll('*')) {
      if (++n > 40) return true; // too big to be a small UI element
      const pos = getComputedStyle(d).position;
      if (pos === 'absolute' || pos === 'fixed') return true;
    }
    return false;
  }

  function isColoredUi(el, cs) {
    if (el.tagName === 'svg') {
      const fills = [cs.color, cs.fill, cs.stroke].map(parseColor);
      return fills.some((c) => c && c.a >= 0.3 && chroma(c) >= 0.18);
    }
    const bg = parseColor(cs.backgroundColor);
    if (bg && bg.a >= 0.3 && chroma(bg) >= 0.18) return true;
    const fg = parseColor(cs.color);
    return !!fg && fg.a >= 0.3 && chroma(fg) >= 0.18 && hasOwnText(el);
  }

  function markHue(root) {
    if (!root || root.nodeType !== 1) return;
    const list = [root, ...root.querySelectorAll('*')];
    let n = 0;
    for (const el of list) {
      if (++n > 3000) break;
      if (el === document.body || el === document.documentElement || el.hasAttribute(HUE)) continue;
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'IMG' || tag === 'VIDEO' || tag === 'CANVAS' || tag === 'IFRAME') continue;
      if (el.parentElement && el.parentElement.closest(`[${HUE}], [${KEEP}], svg`)) continue; // already covered
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (!isColoredUi(el, cs)) continue;
      if (el.querySelector(PHOTO_SEL)) continue;          // never rotate a photo
      if (tag !== 'svg' && hasPositionedDescendant(el)) continue;
      el.setAttribute(HUE, '');
    }
  }

  function clearHue() { document.querySelectorAll(`[${HUE}]`).forEach((x) => x.removeAttribute(HUE)); }

  /* ───────── 4. Elements covered by images ───────── */
  const lifted = new WeakMap(); // media -> child count of its parent when processed

  function lift(el, depth) {
    if (depth === 0) {
      const media = el.matches('img, video, canvas') ? el : el.querySelector('img, video, canvas');
      if (media) {
        const r = media.getBoundingClientRect();
        if (r.width >= 80 && r.height >= 80) return; // another card / slide, not a control
      }
    }
    const cs = getComputedStyle(el);
    if (cs.position !== 'static' && cs.zIndex === 'auto') el.setAttribute(LIFT, '');
    if (depth >= 3) return;
    let n = 0;
    for (const c of el.children) { if (n++ >= 12) break; lift(c, depth + 1); }
  }

  function liftControls() {
    if (!enabled || !document.body) return;
    for (const m of document.querySelectorAll(`img, video, canvas, [${KEEP}]`)) {
      const count = m.parentElement ? m.parentElement.childElementCount : 0;
      if (lifted.get(m) === count) continue;
      lifted.set(m, count);
      let node = m;
      for (let d = 0; d < 3 && node.parentElement && node !== document.body; d++) {
        let k = 0;
        for (let s = node.previousElementSibling; s && k < 8; s = s.previousElementSibling, k++) lift(s, 0);
        node = node.parentElement;
      }
    }
  }

  /* ───────── 5. Readability audit (diagnostic, from the manager's menu) ─────────
   * Computes, for every visible text, the real contrast AFTER the filter (WCAG: 4.5:1 for normal text,
   * 3:1 for large text) and prints the hard-to-read ones in the console. */
  const clamp255 = (v) => Math.max(0, Math.min(255, v));
  const hue180 = (v) => HUE180.map((row) => clamp255(row[0] * v[0] + row[1] * v[1] + row[2] * v[2]));
  // colour as displayed: global "hue" mode (invert, then hue-rotate) or a hue-marked element (hue-rotate, then invert)
  function afterFilter(c, hueMarked) {
    let v = [c.r, c.g, c.b];
    if (mode === 'hue') v = hue180(v.map((x) => 255 - x));
    else { if (mode === 'balanced' && hueMarked) v = hue180(v); v = v.map((x) => 255 - x); }
    return { r: v[0], g: v[1], b: v[2] };
  }
  const lin = (u) => { u /= 255; return u <= 0.03928 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4); };
  const relLum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const contrast = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a) });
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  function effectiveBg(el) {
    const layers = [];
    let image = false, owner = null;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') image = true;
      const c = parseColor(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (!owner) owner = n; if (c.a >= 0.99) break; }
    }
    let base = { r: 255, g: 255, b: 255 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return { color: base, image, owner };
  }

  function audit() {
    if (!document.body) return null;
    const paused = document.documentElement.classList.contains(PAUSE);
    const rows = [];
    let total = 0, scanned = 0;
    for (const el of document.body.querySelectorAll('*')) {
      if (++scanned > 8000) break;
      if (!hasOwnText(el)) continue;
      if (el.closest(`[${KEEP}]`)) continue; // kept zone: original look
      if (el.closest('svg, script, style, noscript')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) continue;
      const fg0 = parseColor(cs.color);
      if (!fg0) continue;
      const bgInfo = effectiveBg(el);
      let fg = fg0.a < 1 ? over(fg0, bgInfo.color) : fg0;
      let bg = bgInfo.color;
      if (!paused) {
        fg = afterFilter(fg, !!el.closest(`[${HUE}]`));
        bg = afterFilter(bg, !!(bgInfo.owner && bgInfo.owner.closest(`[${HUE}]`)));
      }
      const size = parseFloat(cs.fontSize), weight = parseInt(cs.fontWeight, 10) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const need = large ? 3 : 4.5;
      const ratio = contrast(fg, bg);
      total++;
      if (ratio < need) {
        rows.push({
          element: label(el),
          text: el.textContent.trim().slice(0, 40),
          contrast: Math.round(ratio * 10) / 10,
          required: need,
          text_after: hex(fg),
          background_after: hex(bg),
          note: bgInfo.image ? 'background image: check by eye' : '',
        });
      }
    }
    rows.sort((a, b) => a.contrast - b.contrast);
    console.log(`[Leboncoin Dark Mode] readability audit: ${total} texts checked, ${rows.length} below the threshold` +
      (paused ? ' (paused: the site\'s original colors)' : '') + ` · mode: ${mode}`);
    if (rows.length) console.table(rows.slice(0, 25));
    return { total, rows, paused };
  }

  /* ───────── Orchestration ───────── */
  const pending = new Set();
  let timer = 0;

  function flush() {
    checkPause();
    if (!enabled) { pending.clear(); return; }
    const nodes = [...pending].slice(0, 80);
    pending.clear();
    for (const n of nodes) if (n.isConnected) { try { scanDark(n); } catch (e) {} }
    if (mode === 'balanced') for (const n of nodes) if (n.isConnected) { try { markHue(n); } catch (e) {} }
    try { scanOverlays(); } catch (e) {}
    try { liftControls(); } catch (e) {}
  }

  const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(flush, ms); };
  const rescanAll = () => { if (document.body) pending.add(document.body); schedule(50); };

  function apply() {
    remove();
    if (enabled) { inject(); rescanAll(); }
    else { clearHue(); document.documentElement && document.documentElement.classList.remove(PAUSE); }
    checkPause();
  }

  /* ───────── Menu (the only control: no keyboard shortcuts) ───────── */
  let menuIds = [];
  const canRefreshMenu = typeof GM_unregisterMenuCommand === 'function';

  function registerMenu() {
    try {
      if (canRefreshMenu) { menuIds.forEach((id) => { try { GM_unregisterMenuCommand(id); } catch (e) {} }); menuIds = []; }
      else if (menuIds.length) return; // cannot rename entries: keep the neutral ones registered once
      const add = (title, fn) => menuIds.push(GM_registerMenuCommand(title, fn));
      add(canRefreshMenu ? (enabled ? 'Dark mode: ON (click to turn off)' : 'Dark mode: OFF (click to turn on)') : 'Turn dark mode on / off', toggle);
      const NEXT = { balanced: 'hue', hue: 'exact', exact: 'balanced' };
      add(canRefreshMenu ? `Colors: ${mode} (click for ${NEXT[mode]})` : 'Switch color mode: balanced / hue / exact', cycleMode);
      add('Run readability audit (results in the console)', audit);
    } catch (e) {}
  }

  function toggle() {
    enabled = !enabled;
    try { GM_setValue(STORAGE_KEY, enabled); } catch (e) {}
    log(enabled ? 'dark mode on' : 'dark mode off');
    apply();
    registerMenu();
  }

  function cycleMode() {
    mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
    try { GM_setValue(MODE_KEY, mode); } catch (e) {}
    log('color mode:', mode);
    clearHue();
    document.querySelectorAll(`[${SCRIM}]`).forEach(applyScrim);
    apply();
    registerMenu();
  }

  apply();
  registerMenu();
  log('loaded, enabled:', enabled, '· color mode:', mode);
  if (typeof window.__LDM_TEST !== 'undefined') window.__ldm = { audit, flush, scanOverlays, toggle, cycleMode, markHue };

  new MutationObserver((records) => {
    if (styleEl && styleEl.isConnected) styleSeen = true;
    else if (enabled && styleEl && styleSeen) apply(); // the site removed our style
    for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) pending.add(n);
    schedule(250);
  }).observe(document, { childList: true, subtree: true });

  // The site is a single-page app: rescan after load and hydration
  document.addEventListener('DOMContentLoaded', () => { rescanAll(); setTimeout(rescanAll, 1500); setTimeout(rescanAll, 4000); });
  window.addEventListener('load', () => setTimeout(rescanAll, 300));
  window.addEventListener('resize', () => { clearTimeout(window.__ldmResize); window.__ldmResize = setTimeout(rescanAll, 300); }, { passive: true });
  // A dialog or menu opened (or a button changed state): re-check backdrops, pause state and colored elements
  const afterInteraction = () => { setTimeout(() => { checkPause(); try { scanOverlays(); } catch (e) {} }, 200); setTimeout(checkPause, 600); setTimeout(rescanAll, 400); };
  document.addEventListener('click', afterInteraction, true);
  document.addEventListener('keyup', () => setTimeout(checkPause, 150), true);
})();
