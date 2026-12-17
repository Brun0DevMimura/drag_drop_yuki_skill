/* ==========================================================================
   Visual Drag-and-Drop + Resize + Multi-Select + Align + Frame Scrubber
   - Toggle ON/OFF via floating pill (bottom-left) or Alt+D
   - Works on ANY visible HTML element + 3D pop-outs (.backdrop-pop, .eclipse-pop)
   - Shift+Click or Ctrl+Click for multi-selection + group drag + alignment
   - Free width/height resize (edge/corner handles) + proportional scale
   - Frame scrubber for BG and selected pop-out
   - Reliable CSS export (clipboard + execCommand + copyable modal fallback)
   ========================================================================== */
(() => {
  'use strict';

  const STORAGE_KEY = 'fisiobazan_drag_offsets_v4';
  const SKIP_TAGS = new Set([
    'HTML', 'BODY', 'MAIN', 'SECTION', 'FOOTER', 'SCRIPT', 'STYLE',
    'BR', 'STRONG', 'EM', 'B', 'I', 'SMALL',
    'PATH', 'CIRCLE', 'POLYLINE', 'TEXT',
  ]);
  const SKIP_CLASSES = [
    'container', 'hero-sticky', 'hero-content', 'hero-chapters',
    'scene-stage', 'scene-window', 'jornada-mobile-window', 'proto-mobile-window',
    'cinema-backdrop', 'backdrop-pops-stage', 'ambient-particles', 'hero-canvas',
    'eclipse-inner', 'constellation-layout', 'faq-grid', 'footer-monument',
  ];

  let enabled = false;
  let drawMode = false;
  let labelsVisible = true;
  let state = {}; // { [key]: { before: {x,y,w,h,scale,fontSize,text}, x, y, scale, width?, height?, fontSize?, text?, note?, action?, vw, vh, bp, media } }
  let globalSteer = '';
  let activeDrag = null;
  let selectedEls = []; // ordered list; last item is primary selection
  const lockedFrames = {}; // { [key]: { before: number, after: number } }
  const history = [];
  let historyIndex = -1;

  function cloneSnapshot() {
    return {
      state: JSON.parse(JSON.stringify(state)),
      lockedFrames: JSON.parse(JSON.stringify(lockedFrames)),
      globalSteer,
    };
  }

  function pushHistory() {
    history.splice(historyIndex + 1);
    history.push(cloneSnapshot());
    if (history.length > 60) history.shift();
    historyIndex = history.length - 1;
    updateUndoRedoButtons();
  }

  function applySnapshot(snap) {
    // Clear all current inline overrides first
    document.querySelectorAll('[data-drag-key]').forEach((el) => {
      const isPop = el.classList.contains('backdrop-pop');
      el.style.translate = '';
      el.style.scale = '';
      if (!isPop) {
        el.style.width = '';
        el.style.height = '';
        el.style.maxWidth = '';
        el.style.opacity = '';
      }
      el.style.fontSize = '';
      el.style.color = '';
      el.style.backgroundColor = '';
      el.style.borderColor = '';
      el.style.borderWidth = '';
      el.style.borderStyle = '';
      el.style.borderRadius = '';
    });
    state = JSON.parse(JSON.stringify(snap.state || {}));
    Object.keys(lockedFrames).forEach((k) => delete lockedFrames[k]);
    Object.assign(lockedFrames, JSON.parse(JSON.stringify(snap.lockedFrames || {})));

    restoreAll();
    const dbg = window.__CINE_DEBUG__;
    if (dbg) {
      dbg.clearAllFrames();
      Object.entries(lockedFrames).forEach(([k, v]) => {
        if (k === 'BG') dbg.setBgFrame(v.after);
        else dbg.setPopFrame(k, v.after);
      });
    }
    saveState();
    updateUI();
    updateUndoRedoButtons();
  }

  function undo() {
    if (historyIndex <= 0) return;
    historyIndex -= 1;
    applySnapshot(history[historyIndex]);
    infoEl.textContent = 'Desfeito (Ctrl+Z)';
  }

  function redo() {
    if (historyIndex >= history.length - 1) return;
    historyIndex += 1;
    applySnapshot(history[historyIndex]);
    infoEl.textContent = 'Refeito (Ctrl+Y)';
  }

  function ensureBefore(el, key) {
    if (state[key] && state[key].before) return state[key].before;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      x: Math.round(r.left),
      y: Math.round(r.top),
      w: Math.round(r.width),
      h: Math.round(r.height),
      scale: 1,
      fontSize: Math.round(parseFloat(cs.fontSize) || 16),
      zIndex: cs.zIndex === 'auto' ? 'auto' : parseInt(cs.zIndex, 10),
      opacity: Number(parseFloat(cs.opacity).toFixed(2)),
      color: cs.color,
      bgColor: cs.backgroundColor,
      borderColor: cs.borderColor,
      text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
    };
  }

  try {
    state = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch (_) {
    state = {};
  }

  function isSkippable(el) {
    if (!el || el.nodeType !== 1) return true;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (
      el.tagName === 'SPAN' &&
      (!el.classList.length ||
        el.classList.contains('mask-word') ||
        el.classList.contains('mask-word__inner') ||
        el.classList.contains('fill-word'))
    ) {
      return true;
    }
    if (
      el.closest('.drag-hud') ||
      el.closest('.drag-export-modal') ||
      el.closest('.drag-layers-pop') ||
      el.closest('.drag-anim-pop') ||
      el.closest('.drag-style-pop') ||
      el.classList.contains('drag-resize-handle') ||
      el.classList.contains('drag-resize-edge-r') ||
      el.classList.contains('drag-resize-edge-b')
    ) {
      return true;
    }
    return SKIP_CLASSES.some((c) => el.classList.contains(c));
  }

  function resolveDraggableTarget(startEl) {
    let cur = startEl;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (!isSkippable(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function getViewportInfo() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    let bp = 'ultrawide';
    let media = '@media (min-width: 2401px)';
    if (w <= 640) { bp = 'mobile'; media = '@media (max-width: 640px)'; }
    else if (w <= 980) { bp = 'tablet'; media = '@media (max-width: 980px)'; }
    else if (w < 1920) { bp = 'laptop'; media = '@media (min-width: 981px) and (max-width: 1919px)'; }
    else if (w <= 2400) { bp = 'desktop2k'; media = '@media (min-width: 1920px) and (max-width: 2400px)'; }
    return { w, h, bp, media };
  }

  function getStableKey(el) {
    if (el.dataset.dragKey) return el.dataset.dragKey;
    if (el.classList.contains('backdrop-pop') && el.dataset.pop) {
      const key = `.backdrop-pop[data-pop="${el.dataset.pop}"]`;
      el.dataset.dragKey = key;
      return key;
    }
    if (el.id) {
      const key = `#${el.id}`;
      el.dataset.dragKey = key;
      return key;
    }
    const section = el.closest('section[id], footer[id], header[id]');
    const secId = section && section.id ? `#${section.id}` : '';
    const cls = Array.from(el.classList)
      .filter((c) => !c.startsWith('is-') && !c.startsWith('drag-'))
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('');
    let base = `${secId} ${cls || el.tagName.toLowerCase()}`.trim();
    if (document.querySelectorAll(base).length > 1 && el.parentElement) {
      const siblings = Array.from(el.parentElement.children).filter((ch) => ch.tagName === el.tagName);
      const nth = siblings.indexOf(el) + 1;
      if (nth > 0) base = `${base}:nth-of-type(${nth})`;
    }
    el.dataset.dragKey = base;
    return base;
  }

  function applyTransform(el, item) {
    const x = Math.round(item.x || 0);
    const y = Math.round(item.y || 0);
    const s = Number((item.scale ?? 1).toFixed(3));
    el.style.translate = x || y ? `${x}px ${y}px` : '';
    el.style.scale = s !== 1 ? `${s}` : '';
    const isPop = el.classList.contains('backdrop-pop');
    if (item.width) {
      el.style.maxWidth = 'none';
      el.style.width = `${Math.round(item.width)}px`;
    } else if (!isPop) {
      el.style.maxWidth = '';
      el.style.width = '';
    }
    if (item.height) {
      el.style.height = `${Math.round(item.height)}px`;
    } else if (!isPop) {
      el.style.height = '';
    }
    if (item.fontSize) {
      el.style.fontSize = `${Math.round(item.fontSize)}px`;
    } else {
      el.style.fontSize = '';
    }
    if (typeof item.zIndex === 'number') {
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      el.style.zIndex = String(item.zIndex);
    } else {
      el.style.zIndex = '';
    }
    if (typeof item.opacity === 'number') {
      el.style.opacity = String(item.opacity);
    } else if (!isPop) {
      el.style.opacity = '';
    }
    el.style.color = item.color || '';
    el.style.backgroundColor = item.bgColor || '';
    el.style.borderColor = item.borderColor || '';
    if (typeof item.borderWidth === 'number') {
      el.style.borderWidth = `${item.borderWidth}px`;
      if (item.borderWidth > 0 && getComputedStyle(el).borderStyle === 'none') {
        el.style.borderStyle = 'solid';
      }
    } else {
      el.style.borderWidth = '';
      el.style.borderStyle = '';
    }
    el.style.borderRadius = typeof item.borderRadius === 'number' ? `${item.borderRadius}px` : '';
  }

  function restoreAll() {
    Object.entries(state).forEach(([sel, item]) => {
      try {
        const el = document.querySelector(sel);
        if (el) {
          el.dataset.dragKey = sel;
          applyTransform(el, item);
        }
      } catch (_) {}
    });
  }

  let currentBp = getViewportInfo().bp;
  function getStorageKey(bp) {
    return `${STORAGE_KEY}_${bp || currentBp}`;
  }

  function loadStateForBp(bp) {
    try {
      state = JSON.parse(localStorage.getItem(getStorageKey(bp)) || '{}') || {};
    } catch (_) {
      state = {};
    }
  }

  function saveState() {
    try {
      localStorage.setItem(getStorageKey(currentBp), JSON.stringify(state));
    } catch (_) {}
  }

  loadStateForBp(currentBp);

  function getPrimaryEl() {
    return selectedEls.length ? selectedEls[selectedEls.length - 1] : null;
  }

  // Inject styles
  const style = document.createElement('style');
  style.textContent = `
    body.drag-editor-on .giant-word,
    body.drag-editor-on .footer-wordmark {
      pointer-events: auto !important;
      cursor: grab !important;
    }
    body.drag-editor-on main,
    body.drag-editor-on footer,
    body.drag-editor-on header {
      touch-action: none !important;
    }
    body.drag-editor-on * {
      user-select: none !important;
      -webkit-user-select: none !important;
    }
    body.drag-editor-on [data-drag-key] {
      outline: 1.5px dashed rgba(92, 225, 242, 0.72) !important;
      outline-offset: 3px;
      cursor: grab !important;
      touch-action: none;
    }
    body.drag-editor-on [data-drag-key].is-selected {
      outline: 2px solid #FF2E63 !important;
      box-shadow: 0 0 0 4px rgba(255, 46, 99, 0.18);
    }
    body.drag-editor-on [data-drag-key].is-dragging {
      cursor: grabbing !important;
      z-index: 999 !important;
    }
    .drag-resize-handle {
      position: fixed;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #FF2E63;
      border: 2px solid #FFFFFF;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
      cursor: nwse-resize;
      z-index: 10001;
      display: none;
      touch-action: none;
    }
    .drag-resize-edge-r, .drag-resize-edge-b {
      position: fixed;
      border-radius: 9999px;
      background: #5CE1F2;
      border: 2px solid #091315;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
      z-index: 10001;
      display: none;
      touch-action: none;
    }
    .drag-resize-edge-r { width: 10px; height: 36px; cursor: ew-resize; }
    .drag-resize-edge-b { width: 36px; height: 10px; cursor: ns-resize; }
    .drag-hud {
      position: fixed;
      left: 1rem;
      bottom: 1rem;
      z-index: 10002;
      display: flex;
      align-items: center;
      gap: 0.4rem;
      flex-wrap: wrap;
      min-width: 280px;
      max-width: calc(100vw - 2rem);
      resize: both;
      overflow: auto;
      background: rgba(9, 19, 21, 0.95);
      color: #F4F2ED;
      border: 1px solid rgba(92, 225, 242, 0.45);
      border-radius: 16px;
      padding: 0.42rem 0.68rem;
      font-family: 'Space Mono', ui-monospace, monospace;
      font-size: 0.72rem;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
    }
    .drag-hud__grip {
      cursor: move;
      color: #5CE1F2;
      background: rgba(92, 225, 242, 0.14);
      border: 1px solid rgba(92, 225, 242, 0.35);
      border-radius: 8px;
      padding: 0.25rem 0.5rem;
      min-width: 34px;
      min-height: 32px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 1rem;
      font-weight: 700;
      letter-spacing: -1px;
      user-select: none;
      touch-action: none;
    }
    .drag-hud.is-vertical {
      flex-direction: column;
      align-items: stretch;
      width: 220px;
      min-width: 180px;
      max-height: calc(100vh - 2rem);
    }
    .drag-hud.is-vertical .drag-hud__group {
      border-left: 0;
      border-top: 1px solid rgba(244, 242, 237, 0.18);
      padding-left: 0;
      padding-top: 0.35rem;
      flex-wrap: wrap;
    }
    .scroll-hud,
    .drop-frame-hud {
      display: none !important;
    }
    .drag-hud__frames-live {
      color: #5CE1F2;
      font-weight: 700;
      font-size: 0.68rem;
      padding: 0.16rem 0.5rem;
      border-radius: 9999px;
      background: rgba(92, 225, 242, 0.12);
      border: 1px solid rgba(92, 225, 242, 0.35);
      white-space: nowrap;
    }
    .drag-layers-pop {
      position: fixed;
      z-index: 10004;
      width: 340px;
      max-height: 360px;
      overflow-y: auto;
      background: rgba(9, 19, 21, 0.97);
      color: #F4F2ED;
      border: 1px solid rgba(92, 225, 242, 0.45);
      border-radius: 12px;
      padding: 0.65rem;
      font-family: 'Space Mono', ui-monospace, monospace;
      font-size: 0.7rem;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
      display: none;
    }
    .drag-layers-pop__group {
      margin-bottom: 0.55rem;
    }
    .drag-layers-pop__z {
      color: #5CE1F2;
      font-weight: 700;
      padding: 0.15rem 0.25rem;
      border-bottom: 1px solid rgba(244, 242, 237, 0.14);
      margin-bottom: 0.25rem;
    }
    .drag-layers-pop__item {
      display: block;
      width: 100%;
      text-align: left;
      background: transparent;
      color: #F4F2ED;
      border: 0;
      border-radius: 6px;
      padding: 0.24rem 0.4rem;
      font: inherit;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .drag-layers-pop__item:hover {
      background: rgba(92, 225, 242, 0.18);
      color: #FFFFFF;
    }
    .drag-anim-pop {
      position: fixed;
      z-index: 10004;
      width: 340px;
      background: rgba(9, 19, 21, 0.97);
      color: #F4F2ED;
      border: 1px solid rgba(92, 225, 242, 0.45);
      border-radius: 14px;
      padding: 0.85rem;
      font-family: 'Space Mono', ui-monospace, monospace;
      font-size: 0.7rem;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
      display: none;
      gap: 0.6rem;
    }
    .drag-anim-pop__existing {
      background: rgba(92, 225, 242, 0.1);
      border: 1px solid rgba(92, 225, 242, 0.3);
      border-radius: 8px;
      padding: 0.35rem 0.55rem;
      color: #5CE1F2;
    }
    .drag-anim-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.32rem;
    }
    .drag-anim-chip {
      background: rgba(244, 242, 237, 0.08);
      color: #F4F2ED;
      border: 1px solid rgba(244, 242, 237, 0.22);
      border-radius: 9999px;
      padding: 0.22rem 0.55rem;
      font: inherit;
      cursor: pointer;
    }
    .drag-anim-chip.is-on {
      background: #148E9F;
      border-color: #5CE1F2;
      color: #FFFFFF;
    }
    .drag-anim-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .drag-anim-row select,
    .drag-anim-row input[type="range"] {
      flex: 1;
    }
    .drag-style-pop {
      position: fixed;
      z-index: 10004;
      width: 310px;
      background: rgba(9, 19, 21, 0.97);
      color: #F4F2ED;
      border: 1px solid rgba(92, 225, 242, 0.45);
      border-radius: 14px;
      padding: 0.8rem;
      font-family: 'Space Mono', ui-monospace, monospace;
      font-size: 0.7rem;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
      display: none;
      gap: 0.55rem;
    }
    .drag-swatches {
      display: flex;
      flex-wrap: wrap;
      gap: 0.38rem;
    }
    .drag-swatch {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      border: 2px solid rgba(244, 242, 237, 0.35);
      cursor: pointer;
      padding: 0;
    }
    .drag-swatch:hover {
      transform: scale(1.15);
      border-color: #FFFFFF;
    }
    .drag-guides-layer {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 10003;
    }
    .drag-guide-v {
      position: fixed;
      top: 0;
      bottom: 0;
      width: 1px;
      background: #FF2E63;
      box-shadow: 0 0 6px rgba(255, 46, 99, 0.7);
    }
    .drag-guide-h {
      position: fixed;
      left: 0;
      right: 0;
      height: 1px;
      background: #FF2E63;
      box-shadow: 0 0 6px rgba(255, 46, 99, 0.7);
    }
    .drag-guide-badge {
      position: fixed;
      background: #FF2E63;
      color: #FFFFFF;
      font-family: 'Space Mono', ui-monospace, monospace;
      font-size: 0.65rem;
      font-weight: 700;
      padding: 2px 6px;
      border-radius: 9999px;
      white-space: nowrap;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
    }
    @media (max-width: 640px) {
      .drag-hud {
        left: 0.5rem;
        bottom: 0.5rem;
        min-width: 0;
        width: calc(100vw - 1rem);
        max-width: calc(100vw - 1rem);
        max-height: 38vh;
        overflow-y: auto;
        padding: 0.45rem 0.55rem;
        gap: 0.35rem;
        font-size: 0.68rem;
        resize: none;
      }
      .drag-hud__grip {
        min-width: 40px;
        min-height: 36px;
        font-size: 1.15rem;
      }
      .drag-hud button,
      .drag-hud select {
        min-height: 30px;
        padding: 0.25rem 0.55rem;
      }
      .drag-resize-handle {
        width: 24px;
        height: 24px;
      }
      .drag-resize-edge-r {
        width: 14px;
        height: 44px;
      }
      .drag-resize-edge-b {
        width: 44px;
        height: 14px;
      }
      .drag-layers-pop,
      .drag-anim-pop,
      .drag-style-pop {
        width: min(330px, calc(100vw - 16px)) !important;
        left: 8px !important;
        max-height: 55vh;
        overflow-y: auto;
      }
    }
    .drag-hud button {
      background: rgba(244, 242, 237, 0.1);
      color: #F4F2ED;
      border: 1px solid rgba(244, 242, 237, 0.22);
      border-radius: 9999px;
      padding: 0.24rem 0.6rem;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    .drag-hud button:hover {
      background: rgba(92, 225, 242, 0.22);
      border-color: #5CE1F2;
    }
    .drag-hud button.is-on {
      background: #148E9F;
      border-color: #5CE1F2;
      color: #FFFFFF;
    }
    .drag-hud__group {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding-left: 0.35rem;
      border-left: 1px solid rgba(244, 242, 237, 0.18);
    }
    .drag-hud input[type="range"] {
      width: 72px;
      accent-color: #5CE1F2;
      cursor: pointer;
    }
    .drag-hud__info {
      color: #5CE1F2;
      padding: 0 0.25rem;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .drag-export-modal {
      position: fixed;
      inset: 0;
      z-index: 10005;
      background: rgba(9, 19, 21, 0.78);
      backdrop-filter: blur(8px);
      display: grid;
      place-items: center;
      padding: 1rem;
    }
    .drag-export-card {
      width: min(100%, 620px);
      background: #0F1D20;
      color: #F4F2ED;
      border: 1px solid rgba(92, 225, 242, 0.45);
      border-radius: 14px;
      padding: 1.2rem;
      font-family: 'Space Mono', ui-monospace, monospace;
      display: grid;
      gap: 0.75rem;
    }
    .drag-export-card textarea {
      width: 100%;
      height: 240px;
      background: #091315;
      color: #5CE1F2;
      border: 1px solid rgba(244, 242, 237, 0.2);
      border-radius: 8px;
      padding: 0.75rem;
      font: 0.78rem/1.45 'Space Mono', ui-monospace, monospace;
      resize: vertical;
    }
    .drag-export-actions {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    .drag-draw-canvas {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      z-index: 10000;
      pointer-events: none;
    }
    body.drag-draw-on .drag-draw-canvas {
      pointer-events: auto;
      cursor: crosshair;
    }
    .drag-hud select {
      background: rgba(244, 242, 237, 0.1);
      color: #F4F2ED;
      border: 1px solid rgba(244, 242, 237, 0.22);
      border-radius: 9999px;
      padding: 0.22rem 0.5rem;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    .drag-hud select option {
      background: #091315;
      color: #F4F2ED;
    }
    body.drop-labels-hidden [data-el-label]::before,
    body.drop-labels-hidden [data-drag-badge]::before,
    body.drop-labels-hidden .scroll-hud,
    body.drop-labels-hidden .drop-frame-hud {
      display: none !important;
    }
    body:not(.drop-labels-hidden) [data-drag-badge]:not([data-el-label]) {
      position: relative;
    }
    body:not(.drop-labels-hidden) [data-drag-badge]:not([data-el-label])::before {
      content: attr(data-drag-badge);
      position: absolute;
      top: -10px;
      left: 8px;
      z-index: 50;
      background: #FF2E63;
      color: #FFFFFF;
      font-family: 'Space Mono', ui-monospace, monospace;
      font-size: 0.64rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      padding: 2px 7px;
      border-radius: 9999px;
      pointer-events: none;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
      white-space: nowrap;
    }
    .drop-frame-hud {
      position: fixed;
      right: 1rem;
      bottom: 1rem;
      z-index: 9998;
      background: rgba(9, 19, 21, 0.88);
      color: #5CE1F2;
      border: 1px solid #5CE1F2;
      border-radius: 9999px;
      padding: 0.42rem 0.9rem;
      font-family: 'Space Mono', ui-monospace, monospace;
      font-size: 0.74rem;
      font-weight: 700;
      letter-spacing: 0.08em;
      pointer-events: none;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    }
  `;
  document.head.appendChild(style);

  // Floating HUD
  const hud = document.createElement('div');
  hud.className = 'drag-hud';
  hud.innerHTML = `
    <span class="drag-hud__grip" id="drag-hud-grip" title="Arraste para mover a barra">⋮⋮</span>
    <button type="button" id="drag-orient" title="Alternar barra Horizontal / Vertical">⇅</button>
    <button type="button" id="drag-toggle">ARRASTAR: OFF</button>
    <div class="drag-hud__group">
      <button type="button" id="drag-undo" title="Desfazer (Ctrl+Z)">↩</button>
      <button type="button" id="drag-redo" title="Refazer (Ctrl+Y)">↪</button>
    </div>
    <div class="drag-hud__group" id="drag-scale-wrap" style="display:none">
      <button type="button" id="drag-scale-down" title="Diminuir escala">−</button>
      <input type="range" id="drag-scale-range" min="0.3" max="2.2" step="0.02" value="1">
      <button type="button" id="drag-scale-up" title="Aumentar escala">+</button>
      <button type="button" id="drag-font-down" title="Diminuir texto (font-size)">A−</button>
      <span id="drag-font-label" style="min-width:34px;text-align:center;color:#5CE1F2;font-weight:700;" title="Tamanho atual da fonte">16px</span>
      <button type="button" id="drag-font-up" title="Aumentar texto (font-size)">A+</button>
      <button type="button" id="drag-parent" title="Selecionar container pai (Alt+↑)">⬆ PAI</button>
      <button type="button" id="drag-z-down" title="Descer camada (z-index −1)">Z−</button>
      <button type="button" id="drag-z-label" style="min-width:56px;text-align:center;color:#5CE1F2;" title="Clique para ver todas as camadas e elementos">Z:0</button>
      <button type="button" id="drag-z-up" title="Subir camada (z-index +1)">Z+</button>
      <button type="button" id="drag-edit-text" title="Editar texto inline">T</button>
      <button type="button" id="drag-anim-btn" title="Animar elemento (combinar presets + preview)">✨ ANIMAR</button>
      <button type="button" id="drag-style-btn" title="Opacidade e cores da paleta do site">🎨 COR</button>
      <select id="drag-action-select" title="Ação de design (estilo Impeccable)">
        <option value="">Ação…</option>
        <option value="polish">Polish</option>
        <option value="bolder">Bolder</option>
        <option value="quieter">Quieter</option>
        <option value="layout">Layout</option>
        <option value="typeset">Typeset</option>
        <option value="colorize">Colorize</option>
        <option value="distill">Distill</option>
      </select>
      <button type="button" id="drag-add-note" title="Adicionar nota/pedido neste elemento">💬</button>
    </div>
    <div class="drag-hud__group">
      <button type="button" id="drag-labels" class="is-on" title="Mostrar/ocultar labels de elementos e frames">🏷 LABELS</button>
      <button type="button" id="drag-steer" title="Instrução geral para a página (Steer)">🧭 STEER</button>
      <button type="button" id="drag-draw" title="Desenhar setas/marcações na tela">✏</button>
    </div>
    <div class="drag-hud__group" id="drag-align-wrap" style="display:none">
      <button type="button" data-align="left" title="Alinhar à esquerda">⫤</button>
      <button type="button" data-align="centerX" title="Centralizar horizontal">⫦</button>
      <button type="button" data-align="right" title="Alinhar à direita">⫥</button>
      <button type="button" data-align="top" title="Alinhar ao topo">⊤</button>
      <button type="button" data-align="centerY" title="Centralizar vertical">┼</button>
      <button type="button" data-align="bottom" title="Alinhar à base">⊥</button>
      <button type="button" data-align="distX" title="Distribuir horizontalmente">↔</button>
    </div>
    <div class="drag-hud__group" id="drag-frame-wrap" style="display:none">
      <span id="drag-frame-label" style="min-width:56px;text-align:center;">BG F1</span>
      <button type="button" id="drag-frame-prev" title="Frame anterior">◀</button>
      <input type="range" id="drag-frame-range" min="1" max="267" step="1" value="1">
      <button type="button" id="drag-frame-next" title="Próximo frame">▶</button>
      <button type="button" id="drag-frame-auto" title="Scroll automático">AUTO</button>
    </div>
    <button type="button" id="drag-copy">COPIAR CSS</button>
    <button type="button" id="drag-reset">RESETAR</button>
    <span id="drag-vp" style="color:#9DB0B3;padding:0 0.25rem;"></span>
    <span class="drag-hud__frames-live" id="drop-unified-hud">BG: 0.0%</span>
    <span class="drag-hud__info" id="drag-info">Alt+D · Shift+Clique = multi</span>
  `;
  document.body.appendChild(hud);

  const handle = document.createElement('div');
  handle.className = 'drag-resize-handle';
  handle.title = 'Arraste para redimensionar (Shift = escala)';
  document.body.appendChild(handle);

  const handleR = document.createElement('div');
  handleR.className = 'drag-resize-edge-r';
  handleR.title = 'Largura (width)';
  document.body.appendChild(handleR);

  const handleB = document.createElement('div');
  handleB.className = 'drag-resize-edge-b';
  handleB.title = 'Altura (height)';
  document.body.appendChild(handleB);

  const toggleBtn = hud.querySelector('#drag-toggle');
  const undoBtn = hud.querySelector('#drag-undo');
  const redoBtn = hud.querySelector('#drag-redo');
  const scaleWrap = hud.querySelector('#drag-scale-wrap');

  function updateUndoRedoButtons() {
    if (!undoBtn || !redoBtn) return;
    undoBtn.disabled = historyIndex <= 0;
    redoBtn.disabled = historyIndex >= history.length - 1;
    undoBtn.style.opacity = undoBtn.disabled ? '0.35' : '1';
    redoBtn.style.opacity = redoBtn.disabled ? '0.35' : '1';
  }
  const scaleRange = hud.querySelector('#drag-scale-range');
  const scaleDownBtn = hud.querySelector('#drag-scale-down');
  const scaleUpBtn = hud.querySelector('#drag-scale-up');
  const fontDownBtn = hud.querySelector('#drag-font-down');
  const fontLabel = hud.querySelector('#drag-font-label');
  const fontUpBtn = hud.querySelector('#drag-font-up');
  const parentBtn = hud.querySelector('#drag-parent');
  const zDownBtn = hud.querySelector('#drag-z-down');

  // Smart Guides overlay layer
  const guidesLayer = document.createElement('div');
  guidesLayer.className = 'drag-guides-layer';
  document.body.appendChild(guidesLayer);

  function clearGuides() {
    guidesLayer.innerHTML = '';
  }

  function renderSmartGuides(movingEl) {
    clearGuides();
    if (!movingEl) return;
    const r = movingEl.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const tol = 4;
    const vLines = new Set();
    const hLines = new Set();

    // Viewport center guides
    if (Math.abs(cx - window.innerWidth / 2) <= tol) vLines.add(Math.round(window.innerWidth / 2));
    if (Math.abs(cy - window.innerHeight / 2) <= tol) hLines.add(Math.round(window.innerHeight / 2));

    let nearestDx = null;
    let nearestDy = null;
    const sec = movingEl.closest('section, footer, header') || document.body;
    sec.querySelectorAll('[data-drag-key], article, .split-header, .manifesto-copy, .metrics-stack, .jornada-top-strip, .eyebrow, .timeline-card, .metric-item').forEach((other) => {
      if (other === movingEl || other.contains(movingEl) || movingEl.contains(other)) return;
      const o = other.getBoundingClientRect();
      if (o.width < 10 || o.height < 10 || o.bottom < 0 || o.top > window.innerHeight) return;
      const ocx = o.left + o.width / 2;
      const ocy = o.top + o.height / 2;
      [r.left, cx, r.right].forEach((x1) => {
        [o.left, ocx, o.right].forEach((x2) => {
          if (Math.abs(x1 - x2) <= tol) vLines.add(Math.round(x2));
        });
      });
      [r.top, cy, r.bottom].forEach((y1) => {
        [o.top, ocy, o.bottom].forEach((y2) => {
          if (Math.abs(y1 - y2) <= tol) hLines.add(Math.round(y2));
        });
      });
      // Nearest gap distances
      const gapX = r.left >= o.right ? r.left - o.right : o.left >= r.right ? o.left - r.right : null;
      if (gapX !== null && (nearestDx === null || gapX < nearestDx)) nearestDx = Math.round(gapX);
      const gapY = r.top >= o.bottom ? r.top - o.bottom : o.top >= r.bottom ? o.top - r.bottom : null;
      if (gapY !== null && (nearestDy === null || gapY < nearestDy)) nearestDy = Math.round(gapY);
    });

    vLines.forEach((x) => {
      const line = document.createElement('div');
      line.className = 'drag-guide-v';
      line.style.left = `${x}px`;
      guidesLayer.appendChild(line);
    });
    hLines.forEach((y) => {
      const line = document.createElement('div');
      line.className = 'drag-guide-h';
      line.style.top = `${y}px`;
      guidesLayer.appendChild(line);
    });
    if (nearestDx !== null || nearestDy !== null) {
      const badge = document.createElement('div');
      badge.className = 'drag-guide-badge';
      badge.style.left = `${Math.min(window.innerWidth - 130, Math.max(8, Math.round(r.right + 8)))}px`;
      badge.style.top = `${Math.max(8, Math.round(r.top))}px`;
      const parts = [];
      if (nearestDx !== null) parts.push(`↔ ${nearestDx}px`);
      if (nearestDy !== null) parts.push(`↕ ${nearestDy}px`);
      badge.textContent = parts.join(' · ');
      guidesLayer.appendChild(badge);
    }
  }

  function selectParent() {
    const cur = getPrimaryEl();
    if (!cur) return;
    const parent = resolveDraggableTarget(cur.parentElement);
    if (parent) {
      selectElement(parent, false);
      infoEl.textContent = `Pai selecionado: ${getStableKey(parent)}`;
    } else {
      infoEl.textContent = 'Já está no container principal';
    }
  }

  parentBtn.addEventListener('click', selectParent);
  const zLabel = hud.querySelector('#drag-z-label');
  const zUpBtn = hud.querySelector('#drag-z-up');
  const editTextBtn = hud.querySelector('#drag-edit-text');
  const animBtn = hud.querySelector('#drag-anim-btn');
  const styleBtn = hud.querySelector('#drag-style-btn');

  function countStackingLayers() {
    const zs = new Set();
    document.querySelectorAll('body *').forEach((el) => {
      if (el.closest('.drag-hud') || el.closest('.drag-export-modal') || el.classList.contains('drag-draw-canvas')) return;
      const z = getComputedStyle(el).zIndex;
      if (z !== 'auto' && z !== '0') zs.add(z);
    });
    return zs.size;
  }

  function updateZLabel() {
    const el = getPrimaryEl();
    if (!el || !zLabel) return;
    const z = getComputedStyle(el).zIndex;
    const total = countStackingLayers();
    zLabel.textContent = `Z:${z} (${total}c)`;
  }

  function adjustZIndex(delta) {
    if (!selectedEls.length) return;
    const vp = getViewportInfo();
    selectedEls.forEach((el) => {
      const key = getStableKey(el);
      const before = ensureBefore(el, key);
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      const curZ = typeof prev.zIndex === 'number'
        ? prev.zIndex
        : (getComputedStyle(el).zIndex === 'auto' ? 0 : parseInt(getComputedStyle(el).zIndex, 10) || 0);
      const nextZ = Math.max(-5, Math.min(999, curZ + delta));
      state[key] = { ...prev, before, zIndex: nextZ, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      applyTransform(el, state[key]);
    });
    saveState();
    pushHistory();
    updateUI();
  }

  zDownBtn.addEventListener('click', () => adjustZIndex(-1));
  zUpBtn.addEventListener('click', () => adjustZIndex(1));

  // Layers dropdown popover
  const layersPop = document.createElement('div');
  layersPop.className = 'drag-layers-pop';
  document.body.appendChild(layersPop);

  function renderLayersDropdown() {
    const groups = new Map();
    document.querySelectorAll('body *').forEach((el) => {
      if (isSkippable(el)) return;
      const cs = getComputedStyle(el);
      if (parseFloat(cs.opacity) < 0.05 || cs.display === 'none' || cs.visibility === 'hidden') return;
      const z = cs.zIndex;
      if (z === 'auto') return;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      if (!groups.has(z)) groups.set(z, []);
      groups.get(z).push(el);
    });
    const sortedKeys = Array.from(groups.keys()).sort((a, b) => Number(b) - Number(a));
    layersPop.innerHTML = '';
    if (!sortedKeys.length) {
      layersPop.innerHTML = '<div style="color:#9DB0B3;padding:0.3rem;">Nenhuma camada com z-index explícito</div>';
      return;
    }
    sortedKeys.forEach((zKey) => {
      const wrap = document.createElement('div');
      wrap.className = 'drag-layers-pop__group';
      const title = document.createElement('div');
      title.className = 'drag-layers-pop__z';
      title.textContent = `z-index: ${zKey} (${groups.get(zKey).length})`;
      wrap.appendChild(title);
      groups.get(zKey).forEach((el) => {
        const key = getStableKey(el);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'drag-layers-pop__item';
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24);
        btn.textContent = txt ? `${key} — "${txt}"` : key;
        btn.addEventListener('click', () => {
          selectElement(el, false);
          layersPop.style.display = 'none';
        });
        wrap.appendChild(btn);
      });
      layersPop.appendChild(wrap);
    });
  }

  zLabel.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = layersPop.style.display === 'block';
    if (isOpen) {
      layersPop.style.display = 'none';
      return;
    }
    renderLayersDropdown();
    const r = zLabel.getBoundingClientRect();
    layersPop.style.display = 'block';
    layersPop.style.left = `${Math.max(8, Math.min(window.innerWidth - 352, Math.round(r.left)))}px`;
    layersPop.style.top = `${Math.max(8, Math.round(r.top - Math.min(360, layersPop.offsetHeight) - 10))}px`;
  });

  window.addEventListener('pointerdown', (e) => {
    if (layersPop.style.display === 'block' && !e.target.closest('.drag-layers-pop') && e.target !== zLabel) {
      layersPop.style.display = 'none';
    }
    if (animPop.style.display === 'grid' && !e.target.closest('.drag-anim-pop') && e.target !== animBtn) {
      animPop.style.display = 'none';
    }
    if (stylePop.style.display === 'grid' && !e.target.closest('.drag-style-pop') && e.target !== styleBtn) {
      stylePop.style.display = 'none';
    }
  });

  // 🎨 COR / OPACIDADE panel (auto-reads site CSS palette from :root)
  const stylePop = document.createElement('div');
  stylePop.className = 'drag-style-pop';
  stylePop.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong>🎨 CORES &amp; OPACIDADE</strong>
      <button type="button" id="style-close" style="background:none;border:0;color:#F4F2ED;font-size:1rem;cursor:pointer;">×</button>
    </div>
    <div class="drag-anim-row">
      <span id="style-op-lbl">Opacidade: 100%</span>
      <input type="range" id="style-op" min="0" max="1" step="0.02" value="1">
    </div>
    <div class="drag-anim-row">
      <span id="style-bgop-lbl">Opac. Fundo: 85%</span>
      <input type="range" id="style-bgop" min="0" max="1" step="0.02" value="0.85">
    </div>
    <div class="drag-anim-row">
      <span id="style-bw-lbl">Borda: 1px</span>
      <input type="range" id="style-bw" min="0" max="10" step="1" value="1">
    </div>
    <div class="drag-anim-row">
      <span id="style-br-lbl">Cantos: 12px</span>
      <input type="range" id="style-br" min="0" max="60" step="1" value="12">
    </div>
    <div style="display:flex;gap:0.35rem;">
      <button type="button" class="drag-anim-chip is-on" data-starget="color">Texto</button>
      <button type="button" class="drag-anim-chip" data-starget="bgColor">Fundo</button>
      <button type="button" class="drag-anim-chip" data-starget="borderColor">Borda</button>
    </div>
    <div style="color:#9DB0B3;">Paleta do site:</div>
    <div class="drag-swatches" id="style-swatches"></div>
  `;
  document.body.appendChild(stylePop);

  const styleOpEl = stylePop.querySelector('#style-op');
  const styleOpLbl = stylePop.querySelector('#style-op-lbl');
  const styleBgOpEl = stylePop.querySelector('#style-bgop');
  const styleBgOpLbl = stylePop.querySelector('#style-bgop-lbl');
  const styleBwEl = stylePop.querySelector('#style-bw');
  const styleBwLbl = stylePop.querySelector('#style-bw-lbl');
  const styleBrEl = stylePop.querySelector('#style-br');
  const styleBrLbl = stylePop.querySelector('#style-br-lbl');
  const styleSwatchesEl = stylePop.querySelector('#style-swatches');

  function parseRgba(str) {
    const m = (str || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] !== undefined ? +m[4] : 1 };
    return { r: 9, g: 19, b: 21, a: 0.85 };
  }
  let styleColorTarget = 'color';

  function extractSitePalette() {
    const colors = [];
    const seen = new Set();
    const add = (label, val) => {
      const v = (val || '').trim();
      if (!v || seen.has(v.toLowerCase())) return;
      seen.add(v.toLowerCase());
      colors.push({ label, val: v });
    };
    const rootCs = getComputedStyle(document.documentElement);
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules || [])) {
          if (rule.selectorText === ':root' && rule.style) {
            for (let i = 0; i < rule.style.length; i++) {
              const prop = rule.style[i];
              if (!prop.startsWith('--')) continue;
              const val = rootCs.getPropertyValue(prop).trim();
              if (/^(#|rgb|hsl|oklch)/i.test(val)) add(prop, val);
            }
          }
        }
      } catch (_) {}
    }
    add('Cyan', '#5CE1F2');
    add('White', '#FFFFFF');
    add('Transparent', 'transparent');
    return colors;
  }

  function renderSwatches() {
    styleSwatchesEl.innerHTML = '';
    extractSitePalette().forEach(({ label, val }) => {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'drag-swatch';
      sw.title = `${label}: ${val}`;
      sw.style.background = val === 'transparent'
        ? 'repeating-conic-gradient(#555 0% 25%, #222 0% 50%) 50% / 10px 10px'
        : val;
      sw.addEventListener('click', () => {
        if (!selectedEls.length) return;
        const vp = getViewportInfo();
        selectedEls.forEach((el) => {
          const key = getStableKey(el);
          const before = ensureBefore(el, key);
          const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
          state[key] = { ...prev, before, [styleColorTarget]: val, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
          applyTransform(el, state[key]);
        });
        saveState();
        pushHistory();
        updateUI();
      });
      styleSwatchesEl.appendChild(sw);
    });
  }

  stylePop.querySelectorAll('[data-starget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      styleColorTarget = btn.dataset.starget;
      stylePop.querySelectorAll('[data-starget]').forEach((b) => b.classList.toggle('is-on', b === btn));
    });
  });

  styleOpEl.addEventListener('input', () => {
    const val = Number(styleOpEl.value);
    styleOpLbl.textContent = `Opacidade: ${Math.round(val * 100)}%`;
    if (!selectedEls.length) return;
    const vp = getViewportInfo();
    selectedEls.forEach((el) => {
      const key = getStableKey(el);
      const before = ensureBefore(el, key);
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      state[key] = { ...prev, before, opacity: val, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      applyTransform(el, state[key]);
    });
    saveState();
    updateUI();
  });
  styleOpEl.addEventListener('change', () => pushHistory());

  styleBgOpEl.addEventListener('input', () => {
    const alpha = Number(styleBgOpEl.value);
    styleBgOpLbl.textContent = `Opac. Fundo: ${Math.round(alpha * 100)}%`;
    if (!selectedEls.length) return;
    const vp = getViewportInfo();
    selectedEls.forEach((el) => {
      const key = getStableKey(el);
      const before = ensureBefore(el, key);
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      const rgba = parseRgba(getComputedStyle(el).backgroundColor);
      const nextBg = `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${alpha})`;
      state[key] = { ...prev, before, bgColor: nextBg, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      applyTransform(el, state[key]);
    });
    saveState();
    updateUI();
  });
  styleBgOpEl.addEventListener('change', () => pushHistory());

  styleBwEl.addEventListener('input', () => {
    const bw = Number(styleBwEl.value);
    styleBwLbl.textContent = `Borda: ${bw}px`;
    if (!selectedEls.length) return;
    const vp = getViewportInfo();
    selectedEls.forEach((el) => {
      const key = getStableKey(el);
      const before = ensureBefore(el, key);
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      state[key] = { ...prev, before, borderWidth: bw, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      applyTransform(el, state[key]);
    });
    saveState();
    updateUI();
  });
  styleBwEl.addEventListener('change', () => pushHistory());

  styleBrEl.addEventListener('input', () => {
    const br = Number(styleBrEl.value);
    styleBrLbl.textContent = `Cantos: ${br}px`;
    if (!selectedEls.length) return;
    const vp = getViewportInfo();
    selectedEls.forEach((el) => {
      const key = getStableKey(el);
      const before = ensureBefore(el, key);
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      state[key] = { ...prev, before, borderRadius: br, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      applyTransform(el, state[key]);
    });
    saveState();
    updateUI();
  });
  styleBrEl.addEventListener('change', () => pushHistory());

  stylePop.querySelector('#style-close').addEventListener('click', () => { stylePop.style.display = 'none'; });

  styleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const el = getPrimaryEl();
    if (!el) return;
    const isOpen = stylePop.style.display === 'grid';
    if (isOpen) { stylePop.style.display = 'none'; return; }
    const cs = getComputedStyle(el);
    const curOp = parseFloat(cs.opacity);
    styleOpEl.value = String(isNaN(curOp) ? 1 : Number(curOp.toFixed(2)));
    styleOpLbl.textContent = `Opacidade: ${Math.round(Number(styleOpEl.value) * 100)}%`;
    const curBg = parseRgba(cs.backgroundColor);
    styleBgOpEl.value = String(Number(curBg.a.toFixed(2)));
    styleBgOpLbl.textContent = `Opac. Fundo: ${Math.round(curBg.a * 100)}%`;
    const curBw = Math.round(parseFloat(cs.borderTopWidth) || 0);
    styleBwEl.value = String(Math.min(10, curBw));
    styleBwLbl.textContent = `Borda: ${curBw}px`;
    const curBr = Math.round(parseFloat(cs.borderTopLeftRadius) || 0);
    styleBrEl.value = String(Math.min(60, curBr));
    styleBrLbl.textContent = `Cantos: ${curBr}px`;
    renderSwatches();
    const r = styleBtn.getBoundingClientRect();
    stylePop.style.display = 'grid';
    stylePop.style.left = `${Math.max(8, Math.min(window.innerWidth - 322, Math.round(r.left)))}px`;
    stylePop.style.top = `${Math.max(8, Math.round(r.top - stylePop.offsetHeight - 10))}px`;
  });

  // ✨ ANIMAR mini-panel (detects existing animation + combinable presets + live preview)
  const ANIM_PRESETS = [
    { id: 'fade-in', label: 'Fade In' },
    { id: 'slide-up', label: 'Slide Up' },
    { id: 'slide-left', label: 'Slide Left' },
    { id: 'slide-right', label: 'Slide Right' },
    { id: 'scale-pop', label: 'Scale Pop' },
    { id: 'blur-in', label: 'Blur In' },
    { id: 'float', label: 'Float suave' },
  ];

  const animPop = document.createElement('div');
  animPop.className = 'drag-anim-pop';
  animPop.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong>✨ ANIMAR ELEMENTO</strong>
      <button type="button" id="anim-close" style="background:none;border:0;color:#F4F2ED;font-size:1rem;cursor:pointer;">×</button>
    </div>
    <div class="drag-anim-pop__existing" id="anim-existing">ATUAL: nenhuma</div>
    <div style="color:#9DB0B3;">Combine 1 ou mais efeitos:</div>
    <div class="drag-anim-chips" id="anim-chips"></div>
    <div class="drag-anim-row">
      <span>Gatilho:</span>
      <select id="anim-trigger">
        <option value="scroll">Ao aparecer no scroll</option>
        <option value="load">Ao carregar (load)</option>
        <option value="hover">No hover</option>
        <option value="loop">Contínuo (loop)</option>
      </select>
    </div>
    <div class="drag-anim-row">
      <span id="anim-dur-lbl">Duração: 0.6s</span>
      <input type="range" id="anim-dur" min="0.2" max="1.5" step="0.05" value="0.6">
    </div>
    <div class="drag-anim-row">
      <span id="anim-del-lbl">Delay: 0ms</span>
      <input type="range" id="anim-del" min="0" max="800" step="40" value="0">
    </div>
    <div style="display:flex;gap:0.4rem;justify-content:flex-end;">
      <button type="button" id="anim-play" style="background:#148E9F;color:#fff;border:0;border-radius:9999px;padding:0.3rem 0.75rem;font:inherit;font-weight:700;cursor:pointer;">▶ PLAY</button>
      <button type="button" id="anim-save" style="background:rgba(92,225,242,0.2);color:#5CE1F2;border:1px solid #5CE1F2;border-radius:9999px;padding:0.3rem 0.75rem;font:inherit;font-weight:700;cursor:pointer;">SALVAR</button>
    </div>
  `;
  document.body.appendChild(animPop);

  const animExistingEl = animPop.querySelector('#anim-existing');
  const animChipsEl = animPop.querySelector('#anim-chips');
  const animTriggerEl = animPop.querySelector('#anim-trigger');
  const animDurEl = animPop.querySelector('#anim-dur');
  const animDurLbl = animPop.querySelector('#anim-dur-lbl');
  const animDelEl = animPop.querySelector('#anim-del');
  const animDelLbl = animPop.querySelector('#anim-del-lbl');
  let activePresets = new Set();

  function detectExistingAnimation(el) {
    const found = [];
    const cs = getComputedStyle(el);
    if (cs.animationName && cs.animationName !== 'none') found.push(`css:${cs.animationName} (${cs.animationDuration})`);
    if (el.dataset.split) found.push(`scroll-split:${el.dataset.split}`);
    if (el.classList.contains('mask-load')) found.push('mask-load');
    if (el.classList.contains('backdrop-pop')) found.push('scroll-pop-3d');
    if (el.classList.contains('giant-word')) found.push('scroll-parallax');
    if (cs.transitionProperty && cs.transitionProperty !== 'all' && cs.transitionProperty !== 'none' && parseFloat(cs.transitionDuration) > 0) {
      found.push(`transition:${cs.transitionProperty}`);
    }
    return found.length ? found.join(' + ') : 'nenhuma';
  }

  function renderAnimChips() {
    animChipsEl.innerHTML = '';
    ANIM_PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `drag-anim-chip${activePresets.has(p.id) ? ' is-on' : ''}`;
      b.textContent = p.label;
      b.addEventListener('click', () => {
        if (activePresets.has(p.id)) activePresets.delete(p.id);
        else activePresets.add(p.id);
        renderAnimChips();
      });
      animChipsEl.appendChild(b);
    });
  }

  function previewCombinedAnimation(el) {
    if (!el || !activePresets.size || !el.animate) return;
    const fromT = [];
    const toT = [];
    const fromKf = {};
    const toKf = {};
    if (activePresets.has('fade-in')) { fromKf.opacity = 0; toKf.opacity = 1; }
    if (activePresets.has('slide-up')) { fromT.push('translateY(28px)'); toT.push('translateY(0)'); }
    if (activePresets.has('slide-left')) { fromT.push('translateX(32px)'); toT.push('translateX(0)'); }
    if (activePresets.has('slide-right')) { fromT.push('translateX(-32px)'); toT.push('translateX(0)'); }
    if (activePresets.has('scale-pop')) { fromT.push('scale(0.88)'); toT.push('scale(1)'); }
    if (activePresets.has('blur-in')) { fromKf.filter = 'blur(8px)'; toKf.filter = 'blur(0px)'; }
    if (fromT.length) { fromKf.transform = fromT.join(' '); toKf.transform = toT.join(' '); }

    const dur = Math.round(Number(animDurEl.value) * 1000);
    const del = Math.round(Number(animDelEl.value));
    if (activePresets.has('float') && activePresets.size === 1) {
      el.animate(
        [{ transform: 'translateY(0px)' }, { transform: 'translateY(-10px)' }, { transform: 'translateY(0px)' }],
        { duration: dur * 2, delay: del, easing: 'ease-in-out' }
      );
      return;
    }
    el.animate([fromKf, toKf], { duration: dur, delay: del, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }

  animDurEl.addEventListener('input', () => { animDurLbl.textContent = `Duração: ${animDurEl.value}s`; });
  animDelEl.addEventListener('input', () => { animDelLbl.textContent = `Delay: ${animDelEl.value}ms`; });
  animPop.querySelector('#anim-close').addEventListener('click', () => { animPop.style.display = 'none'; });
  animPop.querySelector('#anim-play').addEventListener('click', () => previewCombinedAnimation(getPrimaryEl()));
  animPop.querySelector('#anim-save').addEventListener('click', () => {
    const el = getPrimaryEl();
    if (!el) return;
    const key = getStableKey(el);
    const before = ensureBefore(el, key);
    const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
    const vp = getViewportInfo();
    const presetsArr = Array.from(activePresets);
    state[key] = {
      ...prev,
      before,
      anim: presetsArr.length
        ? {
            existing: detectExistingAnimation(el),
            presets: presetsArr,
            trigger: animTriggerEl.value,
            duration: `${animDurEl.value}s`,
            delay: `${animDelEl.value}ms`,
          }
        : undefined,
      vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media,
    };
    saveState();
    pushHistory();
    animPop.style.display = 'none';
    infoEl.textContent = presetsArr.length ? `Animação salva (${presetsArr.join(' + ')})` : 'Animação removida';
  });

  animBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const el = getPrimaryEl();
    if (!el) return;
    const isOpen = animPop.style.display === 'grid';
    if (isOpen) { animPop.style.display = 'none'; return; }
    const key = getStableKey(el);
    const saved = state[key] && state[key].anim;
    animExistingEl.textContent = `ATUAL: ${detectExistingAnimation(el)}`;
    activePresets = new Set(saved ? saved.presets : []);
    animTriggerEl.value = saved ? saved.trigger : 'scroll';
    animDurEl.value = saved ? parseFloat(saved.duration) : 0.6;
    animDelEl.value = saved ? parseInt(saved.delay, 10) : 0;
    animDurLbl.textContent = `Duração: ${animDurEl.value}s`;
    animDelLbl.textContent = `Delay: ${animDelEl.value}ms`;
    renderAnimChips();
    const r = animBtn.getBoundingClientRect();
    animPop.style.display = 'grid';
    animPop.style.left = `${Math.max(8, Math.min(window.innerWidth - 352, Math.round(r.left)))}px`;
    animPop.style.top = `${Math.max(8, Math.round(r.top - animPop.offsetHeight - 10))}px`;
  });
  const actionSelect = hud.querySelector('#drag-action-select');
  const addNoteBtn = hud.querySelector('#drag-add-note');
  const labelsBtn = hud.querySelector('#drag-labels');
  const steerBtn = hud.querySelector('#drag-steer');
  const drawBtn = hud.querySelector('#drag-draw');

  // Auto-create Frame/Scroll HUD only if the page doesn't already provide #scroll-hud
  let ownFrameHud = null;
  if (!document.getElementById('scroll-hud')) {
    ownFrameHud = document.createElement('div');
    ownFrameHud.className = 'drop-frame-hud';
    document.body.appendChild(ownFrameHud);
    const updateOwnHud = () => {
      const maxS = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = ((window.scrollY / maxS) * 100).toFixed(1);
      const dbg = window.__CINE_DEBUG__;
      const bg = dbg ? dbg.getBgInfo() : null;
      ownFrameHud.textContent = bg
        ? `BG: ${pct}% (F${bg.current}/${bg.total})`
        : `SCROLL: ${pct}% (${Math.round(window.scrollY)}px)`;
    };
    window.addEventListener('scroll', updateOwnHud, { passive: true });
    updateOwnHud();
  }

  function applyAutoBadges() {
    document.querySelectorAll('main > section[id] > .container > *, .backdrop-pop').forEach((el) => {
      if (isSkippable(el) || el.hasAttribute('data-el-label') || el.hasAttribute('data-drag-badge')) return;
      el.setAttribute('data-drag-badge', getStableKey(el));
    });
  }

  labelsBtn.addEventListener('click', () => {
    labelsVisible = !labelsVisible;
    document.body.classList.toggle('drop-labels-hidden', !labelsVisible);
    labelsBtn.classList.toggle('is-on', labelsVisible);
    if (labelsVisible) applyAutoBadges();
    infoEl.textContent = labelsVisible ? 'Labels de elementos e frames: ON' : 'Labels ocultas';
  });

  // Transparent drawing canvas for arrows/annotations
  const drawCanvas = document.createElement('canvas');
  drawCanvas.className = 'drag-draw-canvas';
  document.body.appendChild(drawCanvas);
  const drawCtx = drawCanvas.getContext('2d');
  let isDrawing = false;
  function resizeDrawCanvas() {
    drawCanvas.width = window.innerWidth;
    drawCanvas.height = window.innerHeight;
  }
  resizeDrawCanvas();
  window.addEventListener('resize', resizeDrawCanvas);
  drawCanvas.addEventListener('pointerdown', (e) => {
    if (!drawMode) return;
    isDrawing = true;
    drawCtx.strokeStyle = '#FF2E63';
    drawCtx.lineWidth = 3;
    drawCtx.lineCap = 'round';
    drawCtx.beginPath();
    drawCtx.moveTo(e.clientX, e.clientY);
  });
  drawCanvas.addEventListener('pointermove', (e) => {
    if (!isDrawing) return;
    drawCtx.lineTo(e.clientX, e.clientY);
    drawCtx.stroke();
  });
  window.addEventListener('pointerup', () => { isDrawing = false; });

  drawBtn.addEventListener('click', () => {
    drawMode = !drawMode;
    document.body.classList.toggle('drag-draw-on', drawMode);
    drawBtn.classList.toggle('is-on', drawMode);
    if (!drawMode) drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
    infoEl.textContent = drawMode ? 'Desenhe na tela (clique ✏ para limpar)' : 'Desenho limpo';
  });

  steerBtn.addEventListener('click', () => {
    const val = window.prompt('Instrução geral para a página (Steer):', globalSteer);
    if (val === null) return;
    globalSteer = val.trim();
    steerBtn.classList.toggle('is-on', !!globalSteer);
    pushHistory();
    infoEl.textContent = globalSteer ? `Steer salvo` : 'Steer limpo';
  });

  actionSelect.addEventListener('change', () => {
    const el = getPrimaryEl();
    if (!el) return;
    const key = getStableKey(el);
    const before = ensureBefore(el, key);
    const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
    const vp = getViewportInfo();
    state[key] = { ...prev, before, action: actionSelect.value || undefined, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
    saveState();
    pushHistory();
    infoEl.textContent = actionSelect.value ? `Ação "${actionSelect.value}" marcada em ${key}` : 'Ação removida';
  });

  addNoteBtn.addEventListener('click', () => {
    const el = getPrimaryEl();
    if (!el) return;
    const key = getStableKey(el);
    const before = ensureBefore(el, key);
    const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
    const val = window.prompt(`Nota / pedido de design para ${key}:`, prev.note || '');
    if (val === null) return;
    const vp = getViewportInfo();
    state[key] = { ...prev, before, note: val.trim() || undefined, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
    saveState();
    pushHistory();
    infoEl.textContent = val.trim() ? `Nota salva em ${key}` : 'Nota removida';
  });

  editTextBtn.addEventListener('click', () => {
    const el = getPrimaryEl();
    if (!el) return;
    const key = getStableKey(el);
    const before = ensureBefore(el, key);
    const editing = el.getAttribute('contenteditable') === 'true';
    if (!editing) {
      el.setAttribute('contenteditable', 'true');
      el.focus();
      editTextBtn.classList.add('is-on');
      infoEl.textContent = 'Editando texto (clique T novamente para salvar)';
    } else {
      el.removeAttribute('contenteditable');
      editTextBtn.classList.remove('is-on');
      const nextText = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      const vp = getViewportInfo();
      state[key] = { ...prev, before, text: nextText !== before.text ? nextText : undefined, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      saveState();
      pushHistory();
      infoEl.textContent = 'Texto salvo no DE -> PARA';
    }
  });
  const alignWrap = hud.querySelector('#drag-align-wrap');
  const frameWrap = hud.querySelector('#drag-frame-wrap');
  const frameLabel = hud.querySelector('#drag-frame-label');
  const frameRange = hud.querySelector('#drag-frame-range');
  const framePrevBtn = hud.querySelector('#drag-frame-prev');
  const frameNextBtn = hud.querySelector('#drag-frame-next');
  const frameAutoBtn = hud.querySelector('#drag-frame-auto');
  const copyBtn = hud.querySelector('#drag-copy');
  const resetBtn = hud.querySelector('#drag-reset');
  const vpBadge = hud.querySelector('#drag-vp');
  const unifiedFrameHud = hud.querySelector('#drop-unified-hud');
  const infoEl = hud.querySelector('#drag-info');
  const hudGrip = hud.querySelector('#drag-hud-grip');
  const orientBtn = hud.querySelector('#drag-orient');

  orientBtn.addEventListener('click', () => {
    const isVert = hud.classList.toggle('is-vertical');
    orientBtn.classList.toggle('is-on', isVert);
    infoEl.textContent = isVert ? 'Barra em modo vertical' : 'Barra em modo horizontal';
  });

  // Movable toolbar via grip handle
  let hudDrag = null;
  hudGrip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = hud.getBoundingClientRect();
    hud.style.left = `${Math.round(r.left)}px`;
    hud.style.top = `${Math.round(r.top)}px`;
    hud.style.bottom = 'auto';
    hudDrag = { startX: e.clientX, startY: e.clientY, origL: r.left, origT: r.top };
  });
  window.addEventListener(
    'touchmove',
    (e) => {
      if (activeDrag || hudDrag) e.preventDefault();
    },
    { passive: false }
  );

  window.addEventListener('pointermove', (e) => {
    if (!hudDrag) return;
    hud.style.left = `${Math.max(8, Math.round(hudDrag.origL + (e.clientX - hudDrag.startX)))}px`;
    hud.style.top = `${Math.max(8, Math.round(hudDrag.origT + (e.clientY - hudDrag.startY)))}px`;
  });
  window.addEventListener('pointerup', () => { hudDrag = null; });

  // Mirror #scroll-hud (or compute live scroll/BG frame) into the unified toolbar badge (8fps, low overhead)
  const syncUnifiedFrameHud = () => {
    const ext = document.getElementById('scroll-hud');
    if (ext && ext.textContent) {
      unifiedFrameHud.textContent = ext.textContent;
    } else {
      const maxS = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = ((window.scrollY / maxS) * 100).toFixed(1);
      const dbg = window.__CINE_DEBUG__;
      const bg = dbg ? dbg.getBgInfo() : null;
      unifiedFrameHud.textContent = bg ? `BG: ${pct}% (F${bg.current}/${bg.total})` : `SCROLL: ${pct}%`;
    }
  };
  setInterval(syncUnifiedFrameHud, 120);
  syncUnifiedFrameHud();

  function updateViewportBadge() {
    const vp = getViewportInfo();
    vpBadge.textContent = `${vp.w}×${vp.h} (${vp.bp})`;
  }

  function getSelectedPopSlug() {
    const el = getPrimaryEl();
    return el && el.classList.contains('backdrop-pop') ? el.dataset.pop : null;
  }

  function syncFrameUI() {
    const dbg = window.__CINE_DEBUG__;
    if (!enabled || !dbg) {
      frameWrap.style.display = 'none';
      return;
    }
    frameWrap.style.display = 'inline-flex';
    const slug = getSelectedPopSlug();
    const info = slug ? dbg.getPopInfo(slug) : dbg.getBgInfo();
    if (!info) return;
    frameRange.min = '1';
    frameRange.max = String(info.total);
    frameRange.value = String(info.current);
    frameLabel.textContent = `${slug ? 'POP' : 'BG'} F${info.current}/${info.total}`;
  }

  function positionHandles() {
    const el = getPrimaryEl();
    if (!enabled || !el || selectedEls.length !== 1) {
      handle.style.display = 'none';
      handleR.style.display = 'none';
      handleB.style.display = 'none';
      return;
    }
    const r = el.getBoundingClientRect();
    handle.style.display = 'block';
    handle.style.left = `${Math.round(r.right - 9)}px`;
    handle.style.top = `${Math.round(r.bottom - 9)}px`;
    handleR.style.display = 'block';
    handleR.style.left = `${Math.round(r.right - 5)}px`;
    handleR.style.top = `${Math.round(r.top + r.height / 2 - 18)}px`;
    handleB.style.display = 'block';
    handleB.style.left = `${Math.round(r.left + r.width / 2 - 18)}px`;
    handleB.style.top = `${Math.round(r.bottom - 5)}px`;
  }

  function checkLayoutWarnings(el, key, item) {
    const warns = [];
    if (!el || !item) return warns;
    const isPop = el.classList.contains('backdrop-pop') || el.classList.contains('eclipse-pop');
    const r = el.getBoundingClientRect();
    if (!isPop && (r.left < -4 || r.right > window.innerWidth + 4)) {
      warns.push('Corte lateral fora da tela');
    }
    if (Math.abs(item.x || 0) > 420 || Math.abs(item.y || 0) > 420) {
      warns.push('Offset alto (>420px): ideal refatorar grid/flex no CSS');
    }
    if (!isPop && item.width && item.width > 360) {
      warns.push('Largura fixa: isolar em @media desktop para proteger mobile');
    }
    if (el.parentElement) {
      const pKey = el.parentElement.dataset && el.parentElement.dataset.dragKey;
      if (pKey && state[pKey] && (state[pKey].x || state[pKey].y) && (item.x || item.y)) {
        warns.push(`Pai (${pKey}) e filho movidos juntos`);
      }
    }
    return warns;
  }

  function updateUI() {
    const el = getPrimaryEl();
    scaleWrap.style.display = enabled && selectedEls.length >= 1 ? 'inline-flex' : 'none';
    alignWrap.style.display = enabled && selectedEls.length >= 2 ? 'inline-flex' : 'none';
    if (selectedEls.length > 1) {
      infoEl.textContent = `${selectedEls.length} selecionados (arraste ou alinhe)`;
      infoEl.style.color = '#5CE1F2';
    } else if (el) {
      const key = getStableKey(el);
      const item = state[key] || { x: 0, y: 0, scale: 1 };
      scaleRange.value = String(item.scale ?? 1);
      const warns = checkLayoutWarnings(el, key, item);
      const dims = item.width || item.height
        ? ` · ${item.width ? Math.round(item.width) + 'w' : 'auto'}×${item.height ? Math.round(item.height) + 'h' : 'auto'}`
        : '';
      if (warns.length) {
        infoEl.textContent = `⚠ ${warns[0]} (${key})`;
        infoEl.style.color = '#FFB703';
      } else {
        infoEl.textContent = `${key}: ${Math.round(item.x || 0)}px, ${Math.round(item.y || 0)}px · ${Math.round((item.scale ?? 1) * 100)}%${dims}`;
        infoEl.style.color = '#5CE1F2';
      }
    } else {
      infoEl.textContent = enabled ? 'Clique/arraste · Shift+Clique = multi' : 'Alt+D · Shift+Clique = multi';
      infoEl.style.color = '#5CE1F2';
    }
    positionHandles();
    syncFrameUI();
    updateZLabel();
    if (el && fontLabel) {
      fontLabel.textContent = `${Math.round(parseFloat(getComputedStyle(el).fontSize) || 16)}px`;
    }
  }

  function clearSelection() {
    selectedEls.forEach((el) => el.classList.remove('is-selected'));
    selectedEls = [];
    updateUI();
  }

  function selectElement(el, multi) {
    if (!el) {
      clearSelection();
      return;
    }
    getStableKey(el);
    if (multi) {
      const idx = selectedEls.indexOf(el);
      if (idx >= 0) {
        el.classList.remove('is-selected');
        selectedEls.splice(idx, 1);
      } else {
        el.classList.add('is-selected');
        selectedEls.push(el);
      }
    } else {
      if (!selectedEls.includes(el)) {
        selectedEls.forEach((e) => e.classList.remove('is-selected'));
        selectedEls = [el];
        el.classList.add('is-selected');
      }
    }
    updateUI();
  }

  function setScaleForSelection(nextScale) {
    if (!selectedEls.length) return;
    const clamped = Math.max(0.3, Math.min(2.2, Number(nextScale)));
    const vp = getViewportInfo();
    selectedEls.forEach((el) => {
      const key = getStableKey(el);
      const before = ensureBefore(el, key);
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      state[key] = { ...prev, before, scale: Number(clamped.toFixed(3)), vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      applyTransform(el, state[key]);
    });
    saveState();
    updateUI();
  }

  // Alignment tools for multi-selection
  alignWrap.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-align]');
    if (!btn || selectedEls.length < 2) return;
    const mode = btn.dataset.align;
    const vp = getViewportInfo();
    const rects = selectedEls.map((el) => ({ el, key: getStableKey(el), r: el.getBoundingClientRect() }));

    if (mode === 'distX' && rects.length >= 3) {
      const sorted = [...rects].sort((a, b) => a.r.left - b.r.left);
      const first = sorted[0].r.left;
      const last = sorted[sorted.length - 1].r.right;
      const totalW = sorted.reduce((acc, item) => acc + item.r.width, 0);
      const gap = (last - first - totalW) / (sorted.length - 1);
      let cursor = first;
      sorted.forEach((item) => {
        const dx = cursor - item.r.left;
        const before = ensureBefore(item.el, item.key);
        const prev = state[item.key] || { before, x: 0, y: 0, scale: 1 };
        state[item.key] = { ...prev, before, x: (prev.x || 0) + dx, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
        applyTransform(item.el, state[item.key]);
        cursor += item.r.width + gap;
      });
    } else {
      const minL = Math.min(...rects.map((i) => i.r.left));
      const maxR = Math.max(...rects.map((i) => i.r.right));
      const minT = Math.min(...rects.map((i) => i.r.top));
      const maxB = Math.max(...rects.map((i) => i.r.bottom));
      const midX = (minL + maxR) / 2;
      const midY = (minT + maxB) / 2;

      rects.forEach(({ el, key, r }) => {
        let dx = 0;
        let dy = 0;
        if (mode === 'left') dx = minL - r.left;
        if (mode === 'right') dx = maxR - r.right;
        if (mode === 'centerX') dx = midX - (r.left + r.width / 2);
        if (mode === 'top') dy = minT - r.top;
        if (mode === 'bottom') dy = maxB - r.bottom;
        if (mode === 'centerY') dy = midY - (r.top + r.height / 2);
        const before = ensureBefore(el, key);
        const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
        state[key] = {
          ...prev,
          before,
          x: (prev.x || 0) + dx,
          y: (prev.y || 0) + dy,
          vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media,
        };
        applyTransform(el, state[key]);
      });
    }
    saveState();
    pushHistory();
    updateUI();
  });

  function applyFrameValue(val) {
    const dbg = window.__CINE_DEBUG__;
    if (!dbg) return;
    const n = Math.max(1, Math.min(Number(frameRange.max) || 267, Math.round(Number(val))));
    const slug = getSelectedPopSlug();
    const fKey = slug || 'BG';
    if (!lockedFrames[fKey]) {
      const curInfo = slug ? dbg.getPopInfo(slug) : dbg.getBgInfo();
      lockedFrames[fKey] = { before: curInfo ? curInfo.current : n, after: n };
    } else {
      lockedFrames[fKey].after = n;
    }
    if (slug) dbg.setPopFrame(slug, n);
    else dbg.setBgFrame(n);
    pushHistory();
    syncFrameUI();
  }

  function setEnabled(next) {
    enabled = next;
    document.body.classList.toggle('drag-editor-on', enabled);
    toggleBtn.classList.toggle('is-on', enabled);
    toggleBtn.textContent = enabled ? 'ARRASTAR: ON' : 'ARRASTAR: OFF';
    if (enabled) {
      document.querySelectorAll('.backdrop-pop').forEach((el) => getStableKey(el));
    } else {
      clearSelection();
    }
    updateUI();
  }

  function adjustFontSize(delta) {
    if (!selectedEls.length) return;
    const vp = getViewportInfo();
    selectedEls.forEach((el) => {
      const key = getStableKey(el);
      const before = ensureBefore(el, key);
      const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
      const curFs = prev.fontSize || Math.round(parseFloat(getComputedStyle(el).fontSize) || 16);
      const nextFs = Math.max(8, Math.min(180, curFs + delta));
      const nextItem = { ...prev, before, fontSize: nextFs, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      state[key] = nextItem;
      applyTransform(el, nextItem);
      // Auto-release fixed height if increasing font causes overflow
      if (delta > 0 && el.scrollHeight > el.clientHeight + 2 && nextItem.height) {
        delete nextItem.height;
        el.style.height = '';
      }
      const parentCard = el.parentElement;
      if (delta > 0 && parentCard && parentCard.scrollHeight > parentCard.clientHeight + 2 && parentCard.style.height) {
        parentCard.style.height = '';
        const pKey = parentCard.dataset && parentCard.dataset.dragKey;
        if (pKey && state[pKey]) delete state[pKey].height;
      }
    });
    saveState();
    pushHistory();
    updateUI();
  }

  toggleBtn.addEventListener('click', () => setEnabled(!enabled));
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  fontDownBtn.addEventListener('click', (e) => adjustFontSize(e.shiftKey ? -4 : -1));
  fontUpBtn.addEventListener('click', (e) => adjustFontSize(e.shiftKey ? 4 : 1));
  scaleRange.addEventListener('input', (e) => setScaleForSelection(e.target.value));
  scaleRange.addEventListener('change', () => pushHistory());
  scaleDownBtn.addEventListener('click', () => {
    const el = getPrimaryEl();
    const cur = (el && state[getStableKey(el)] && state[getStableKey(el)].scale) || 1;
    setScaleForSelection(cur - 0.05);
    pushHistory();
  });
  scaleUpBtn.addEventListener('click', () => {
    const el = getPrimaryEl();
    const cur = (el && state[getStableKey(el)] && state[getStableKey(el)].scale) || 1;
    setScaleForSelection(cur + 0.05);
    pushHistory();
  });

  frameRange.addEventListener('input', (e) => applyFrameValue(e.target.value));
  framePrevBtn.addEventListener('click', () => applyFrameValue(Number(frameRange.value) - 1));
  frameNextBtn.addEventListener('click', () => applyFrameValue(Number(frameRange.value) + 1));
  frameAutoBtn.addEventListener('click', () => {
    const dbg = window.__CINE_DEBUG__;
    if (!dbg) return;
    const slug = getSelectedPopSlug();
    if (slug) { dbg.clearPopFrame(slug); delete lockedFrames[slug]; }
    else { dbg.clearBgFrame(); delete lockedFrames.BG; }
    syncFrameUI();
  });

  resetBtn.addEventListener('click', () => {
    state = {};
    saveState();
    Object.keys(lockedFrames).forEach((k) => delete lockedFrames[k]);
    if (window.__CINE_DEBUG__) window.__CINE_DEBUG__.clearAllFrames();
    document.querySelectorAll('[data-drag-key]').forEach((el) => {
      const isPop = el.classList.contains('backdrop-pop');
      el.style.translate = '';
      el.style.scale = '';
      if (!isPop) {
        el.style.width = '';
        el.style.height = '';
        el.style.maxWidth = '';
        el.style.opacity = '';
      }
      el.style.fontSize = '';
      el.style.color = '';
      el.style.backgroundColor = '';
      el.style.borderColor = '';
      el.style.borderWidth = '';
      el.style.borderStyle = '';
      el.style.borderRadius = '';
    });
    pushHistory();
    updateUI();
    infoEl.textContent = 'Tudo resetado';
  });

  function getVisibleSectionId() {
    const sections = Array.from(document.querySelectorAll('main > section[id], footer[id]'));
    const midY = window.innerHeight * 0.45;
    for (const sec of sections) {
      const r = sec.getBoundingClientRect();
      if (r.top <= midY && r.bottom >= midY) return `#${sec.id}`;
    }
    return sections[0] ? `#${sections[0].id}` : 'topo';
  }

  function buildExportCss() {
    const curVp = getViewportInfo();
    const secId = getVisibleSectionId();
    const dbg = window.__CINE_DEBUG__;
    const bgInfo = dbg ? dbg.getBgInfo() : null;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const scrollPct = ((window.scrollY / maxScroll) * 100).toFixed(1);

    const headerLines = [
      `/* ==========================================================`,
      `   SNAPSHOT DA TELA — ${secId}`,
      `   VIEWPORT: ${curVp.w}x${curVp.h} (${curVp.bp})`,
      `   SCROLL: ${Math.round(window.scrollY)}px (${scrollPct}%)`,
    ];
    if (bgInfo) {
      headerLines.push(`   BG FRAME: F${bgInfo.current}/${bgInfo.total} (${bgInfo.locked ? 'TRAVADO' : 'auto'})`);
    }
    headerLines.push(`   ========================================================== */`);

    const blocks = [headerLines.join('\n')];

    // 1. Explicit DE -> PARA diff (only altered elements & frames)
    const entries = Object.entries(state).filter(
      ([, v]) => v && (v.x || v.y || v.width || v.height || v.fontSize || typeof v.zIndex === 'number' || typeof v.opacity === 'number' || v.color || v.bgColor || v.borderColor || typeof v.borderWidth === 'number' || typeof v.borderRadius === 'number' || v.anim || v.text || v.note || v.action || (v.scale && v.scale !== 1))
    );
    const frameEntries = Object.entries(lockedFrames);
    const diffLines = [];
    if (globalSteer) {
      diffLines.push(`  - STEER GLOBAL DA PÁGINA: "${globalSteer}"`);
    }
    entries.forEach(([sel, v]) => {
      const el = document.querySelector(sel);
      const r = el ? el.getBoundingClientRect() : null;
      const b = v.before || { x: 0, y: 0, w: 0, h: 0, scale: 1 };
      const a = r
        ? { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), scale: Number((v.scale ?? 1).toFixed(3)) }
        : { x: Math.round(b.x + (v.x || 0)), y: Math.round(b.y + (v.y || 0)), w: Math.round(v.width || b.w), h: Math.round(v.height || b.h), scale: Number((v.scale ?? 1).toFixed(3)) };
      const fsB = v.fontSize && b.fontSize ? ` font=${b.fontSize}px` : '';
      const fsA = v.fontSize ? ` font=${Math.round(v.fontSize)}px` : '';
      const zB = typeof v.zIndex === 'number' ? ` z=${b.zIndex ?? 'auto'}` : '';
      const zA = typeof v.zIndex === 'number' ? ` z=${v.zIndex}` : '';
      const extras = [];
      if (v.action) extras.push(`      AÇÃO IMPECCABLE: ${v.action}`);
      if (v.anim) extras.push(`      ANIMAÇÃO DE: ${v.anim.existing} -> PARA: [${v.anim.presets.join(' + ')}] | trigger=${v.anim.trigger} | duration=${v.anim.duration} | delay=${v.anim.delay}`);
      if (v.note) extras.push(`      NOTA: "${v.note}"`);
      if (v.text) extras.push(`      TEXTO DE: "${b.text || ''}" -> PARA: "${v.text}"`);
      diffLines.push(
        `  - ${sel} [${v.bp || curVp.bp} ${v.vw || curVp.w}x${v.vh || curVp.h}]\n` +
        `      DE:   x=${b.x} y=${b.y} w=${b.w} h=${b.h} scale=${b.scale}${fsB}${zB}\n` +
        `      PARA: x=${a.x} y=${a.y} w=${a.w} h=${a.h} scale=${a.scale}${fsA}${zA}` +
        (extras.length ? `\n${extras.join('\n')}` : '')
      );
    });
    frameEntries.forEach(([fKey, fVal]) => {
      diffLines.push(`  - FRAME ${fKey}: DE F${fVal.before} -> PARA F${fVal.after}`);
    });
    if (diffLines.length) {
      blocks.push(`/* === ALTERAÇÕES (DE -> PARA) — APLICAR APENAS ESTAS ===\n${diffLines.join('\n')}\n*/`);
    } else {
      blocks.push(`/* === ALTERAÇÕES (DE -> PARA): NENHUMA === */`);
    }

    // 1b. Layout Safety Guard warnings
    const allWarns = [];
    entries.forEach(([sel, v]) => {
      const el = document.querySelector(sel);
      const ws = checkLayoutWarnings(el, sel, v);
      ws.forEach((w) => allWarns.push(`  - ${sel}: ${w}`));
    });
    if (allWarns.length) {
      blocks.push(`/* ⚠ ALERTAS DE SEGURANÇA DO LAYOUT (REFATORAR COM CUIDADO):\n${allWarns.join('\n')}\n*/`);
    }

    // 2. Altered CSS rules
    if (entries.length) {
      const byMedia = new Map();
      entries.forEach(([sel, v]) => {
        const mKey = v.media || 'desktop';
        if (!byMedia.has(mKey)) byMedia.set(mKey, []);
        const lines = [];
        if (v.vw) lines.push(`  /* editado em ${v.vw}x${v.vh} (${v.bp}) */`);
        if (v.x || v.y) lines.push(`  translate: ${Math.round(v.x || 0)}px ${Math.round(v.y || 0)}px;`);
        if (v.width) {
          lines.push(`  max-width: none;`);
          lines.push(`  width: ${Math.round(v.width)}px;`);
        }
        if (v.height) lines.push(`  height: ${Math.round(v.height)}px;`);
        if (v.fontSize) lines.push(`  font-size: ${Math.round(v.fontSize)}px;`);
        if (typeof v.zIndex === 'number') lines.push(`  z-index: ${v.zIndex};`);
        if (typeof v.opacity === 'number') lines.push(`  opacity: ${v.opacity};`);
        if (v.color) lines.push(`  color: ${v.color};`);
        if (v.bgColor) lines.push(`  background-color: ${v.bgColor};`);
        if (v.borderColor) lines.push(`  border-color: ${v.borderColor};`);
        if (typeof v.borderWidth === 'number') {
          lines.push(`  border-width: ${v.borderWidth}px;`);
          if (v.borderWidth > 0) lines.push(`  border-style: solid;`);
        }
        if (typeof v.borderRadius === 'number') lines.push(`  border-radius: ${v.borderRadius}px;`);
        if (v.scale && v.scale !== 1) lines.push(`  scale: ${Number(v.scale.toFixed(3))};`);
        byMedia.get(mKey).push(`${sel} {\n${lines.join('\n')}\n}`);
      });
      byMedia.forEach((rules, mKey) => {
        if (mKey === 'desktop') blocks.push(rules.join('\n\n'));
        else {
          const indented = rules.map((r) => r.split('\n').map((l) => `  ${l}`).join('\n')).join('\n\n');
          blocks.push(`${mKey} {\n${indented}\n}`);
        }
      });
    }

    // 3. Read-only reference: visible pop-outs
    const popLines = [];
    document.querySelectorAll('.backdrop-pop').forEach((pop) => {
      if (parseFloat(getComputedStyle(pop).opacity) < 0.05) return;
      const slug = pop.dataset.pop;
      const r = pop.getBoundingClientRect();
      const pInfo = dbg ? dbg.getPopInfo(slug) : null;
      const fTxt = pInfo ? `F${pInfo.current}/${pInfo.total}${pInfo.locked ? ' [TRAVADO]' : ''}` : '';
      popLines.push(
        `  - .backdrop-pop[data-pop="${slug}"] ${fTxt} | rect: x=${Math.round(r.left)}px y=${Math.round(r.top)}px w=${Math.round(r.width)}px h=${Math.round(r.height)}px`
      );
    });
    if (popLines.length) {
      blocks.push(`/* REFERÊNCIA (NÃO ALTERAR SE NÃO ESTIVER NO DE->PARA) — POP-OUTS NA TELA:\n${popLines.join('\n')}\n*/`);
    }

    // 4. Read-only reference: visible HTML elements inside active section
    const activeSec = document.querySelector(secId);
    if (activeSec) {
      const seen = new Set();
      const elLines = [];
      const candidates = activeSec.querySelectorAll('p, h1, h2, h3, article, blockquote, button, a, .split-header, .manifesto-copy, .metrics-stack, .jornada-top-strip, .agenda-list, .pranchas-grid, .eclipse-copy-card, .eclipse-stage, .faq-intro, .faq-list, .footer-top');
      candidates.forEach((el) => {
        if (isSkippable(el)) return;
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) return;
        if (r.bottom < 0 || r.top > window.innerHeight) return;
        const key = getStableKey(el);
        if (seen.has(key)) return;
        seen.add(key);
        const label = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 34);
        elLines.push(
          `  - ${key} | x=${Math.round(r.left)} y=${Math.round(r.top)} w=${Math.round(r.width)} h=${Math.round(r.height)}${label ? ` | "${label}"` : ''}`
        );
      });
      if (elLines.length) {
        blocks.push(`/* REFERÊNCIA (NÃO ALTERAR SE NÃO ESTIVER NO DE->PARA) — ELEMENTOS EM ${secId}:\n${elLines.join('\n')}\n*/`);
      }
    }

    return blocks.join('\n\n');
  }

  function showExportModal(css) {
    const overlay = document.createElement('div');
    overlay.className = 'drag-export-modal';
    overlay.innerHTML = `
      <div class="drag-export-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>CSS EXPORTADO (Ctrl+C para copiar)</strong>
          <button type="button" id="drag-modal-close" style="background:none;border:0;color:#F4F2ED;font-size:1.2rem;cursor:pointer;">×</button>
        </div>
        <textarea readonly id="drag-export-ta"></textarea>
        <div class="drag-export-actions">
          <button type="button" id="drag-modal-copy" style="background:#148E9F;color:#fff;border:0;border-radius:9999px;padding:0.45rem 1rem;font:inherit;font-weight:700;cursor:pointer;">COPIAR NOVAMENTE</button>
          <button type="button" id="drag-modal-ok" style="background:rgba(244,242,237,0.12);color:#fff;border:1px solid rgba(244,242,237,0.25);border-radius:9999px;padding:0.45rem 1rem;font:inherit;cursor:pointer;">FECHAR</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const ta = overlay.querySelector('#drag-export-ta');
    ta.value = css;
    ta.focus();
    ta.select();

    const close = () => overlay.remove();
    overlay.querySelector('#drag-modal-close').addEventListener('click', close);
    overlay.querySelector('#drag-modal-ok').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#drag-modal-copy').addEventListener('click', () => {
      ta.focus();
      ta.select();
      document.execCommand('copy');
      infoEl.textContent = 'CSS copiado!';
    });
  }

  copyBtn.addEventListener('click', async () => {
    const css = buildExportCss();
    if (!css) {
      infoEl.textContent = 'Nada alterado ainda';
      return;
    }
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(css);
        copied = true;
      }
    } catch (_) {}
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = css;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch (_) {}
    }
    infoEl.textContent = copied ? 'CSS copiado!' : 'Copie na janela aberta';
    showExportModal(css);
  });

  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      setEnabled(!enabled);
    } else if (enabled && e.altKey && e.key === 'ArrowUp') {
      e.preventDefault();
      selectParent();
    } else if (enabled && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (enabled && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (enabled && e.key === 'Escape') {
      clearSelection();
    } else if (
      enabled &&
      selectedEls.length &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
    ) {
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) {
        return;
      }
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const vp = getViewportInfo();
      selectedEls.forEach((el) => {
        const key = getStableKey(el);
        const before = ensureBefore(el, key);
        const prev = state[key] || { before, x: 0, y: 0, scale: 1 };
        state[key] = {
          ...prev,
          before,
          x: (prev.x || 0) + dx,
          y: (prev.y || 0) + dy,
          vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media,
        };
        applyTransform(el, state[key]);
      });
      saveState();
      pushHistory();
      updateUI();
    }
  });

  // Prevent native browser link/image drag from hijacking pointer drag
  window.addEventListener('dragstart', (e) => {
    if (enabled) e.preventDefault();
  });

  function startResize(e, mode) {
    const el = getPrimaryEl();
    if (!enabled || !el) return;
    e.preventDefault();
    e.stopPropagation();
    const key = getStableKey(el);
    const prev = state[key] || { x: 0, y: 0, scale: 1 };
    const r = el.getBoundingClientRect();
    const curScale = prev.scale ?? 1;
    const isPop = el.classList.contains('backdrop-pop') || el.classList.contains('eclipse-pop');
    activeDrag = {
      mode: mode === 'corner' && (isPop || e.shiftKey) ? 'scale' : mode,
      el,
      key,
      startX: e.clientX,
      startY: e.clientY,
      origScale: curScale,
      origW: r.width / curScale,
      origH: r.height / curScale,
    };
  }

  handle.addEventListener('pointerdown', (e) => startResize(e, 'corner'));
  handleR.addEventListener('pointerdown', (e) => startResize(e, 'resize-w'));
  handleB.addEventListener('pointerdown', (e) => startResize(e, 'resize-h'));

  function findPopAtPoint(x, y) {
    const pops = Array.from(document.querySelectorAll('.backdrop-pop'));
    for (let i = pops.length - 1; i >= 0; i--) {
      const pop = pops[i];
      if (parseFloat(getComputedStyle(pop).opacity) < 0.05) continue;
      const r = pop.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        getStableKey(pop);
        return pop;
      }
    }
    return null;
  }

  window.addEventListener('pointerdown', (e) => {
    if (!enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (
      e.target.closest('.drag-hud') ||
      e.target.closest('.drag-export-modal') ||
      e.target.closest('.drag-layers-pop') ||
      e.target.closest('.drag-anim-pop') ||
      e.target.closest('.drag-style-pop') ||
      e.target === handle ||
      e.target === handleR ||
      e.target === handleB
    ) {
      return;
    }

    let target = null;
    const stack = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((n) => resolveDraggableTarget(n))
      .filter((n, i, arr) => n && arr.indexOf(n) === i && parseFloat(getComputedStyle(n).opacity) >= 0.05);
    if (e.altKey && stack.length) {
      // Alt+Click cycles through stacked/overlapping elements under the cursor
      const cur = getPrimaryEl();
      const idx = stack.indexOf(cur);
      target = stack[(idx + 1) % stack.length] || findPopAtPoint(e.clientX, e.clientY);
    } else {
      target = resolveDraggableTarget(e.target) || stack[0] || findPopAtPoint(e.clientX, e.clientY);
    }
    if (!target) {
      clearSelection();
      return;
    }
    if (parseFloat(getComputedStyle(target).opacity) < 0.05) return;

    e.preventDefault();
    e.stopPropagation();
    const isMulti = e.shiftKey || e.ctrlKey || e.metaKey;
    selectElement(target, isMulti);
    if (!selectedEls.includes(target)) return; // was toggled off in multi-select

    const items = selectedEls.map((el) => {
      const key = getStableKey(el);
      const prev = state[key] || { x: 0, y: 0, scale: 1 };
      el.classList.add('is-dragging');
      return { el, key, origX: prev.x || 0, origY: prev.y || 0 };
    });

    activeDrag = {
      mode: 'move',
      items,
      startX: e.clientX,
      startY: e.clientY,
    };
  }, true);

  window.addEventListener(
    'touchmove',
    (e) => {
      if (activeDrag || hudDrag) e.preventDefault();
    },
    { passive: false }
  );

  window.addEventListener('pointermove', (e) => {
    if (!activeDrag) return;
    const vp = getViewportInfo();

    if (activeDrag.mode === 'scale') {
      const delta = (e.clientX - activeDrag.startX + (e.clientY - activeDrag.startY)) * 0.003;
      setScaleForSelection(activeDrag.origScale + delta);
      return;
    }

    if (activeDrag.mode === 'resize-w' || activeDrag.mode === 'resize-h' || activeDrag.mode === 'corner') {
      const before = ensureBefore(activeDrag.el, activeDrag.key);
      const prev = state[activeDrag.key] || { before, x: 0, y: 0, scale: 1 };
      const curScale = prev.scale ?? 1;
      const next = { ...prev, before, vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media };
      if (activeDrag.mode === 'resize-w' || activeDrag.mode === 'corner') {
        next.width = Math.max(80, activeDrag.origW + (e.clientX - activeDrag.startX) / curScale);
      }
      if (activeDrag.mode === 'resize-h' || activeDrag.mode === 'corner') {
        next.height = Math.max(40, activeDrag.origH + (e.clientY - activeDrag.startY) / curScale);
      }
      state[activeDrag.key] = next;
      applyTransform(activeDrag.el, next);
      updateUI();
      return;
    }

    const dx = e.clientX - activeDrag.startX;
    const dy = e.clientY - activeDrag.startY;
    activeDrag.items.forEach((it) => {
      const before = ensureBefore(it.el, it.key);
      const prev = state[it.key] || { before, x: 0, y: 0, scale: 1 };
      state[it.key] = {
        ...prev,
        before,
        x: it.origX + dx,
        y: it.origY + dy,
        vw: vp.w, vh: vp.h, bp: vp.bp, media: vp.media,
      };
      applyTransform(it.el, state[it.key]);
    });
    if (activeDrag.items.length === 1) renderSmartGuides(activeDrag.items[0].el);
    updateUI();
  });

  const endDrag = () => {
    if (!activeDrag) return;
    if (activeDrag.items) activeDrag.items.forEach((it) => it.el.classList.remove('is-dragging'));
    clearGuides();
    saveState();
    pushHistory();
    positionHandles();
    activeDrag = null;
  };

  window.addEventListener('pointerup', endDrag, true);
  window.addEventListener('pointercancel', endDrag, true);
  window.addEventListener('scroll', positionHandles, { passive: true });
  window.addEventListener('resize', () => {
    positionHandles();
    updateViewportBadge();
    const nextBp = getViewportInfo().bp;
    if (nextBp !== currentBp) {
      // Clear inline preview styles from previous breakpoint so they never leak into the new one
      document.querySelectorAll('[data-drag-key]').forEach((el) => {
        const isPop = el.classList.contains('backdrop-pop');
        el.style.translate = '';
        el.style.scale = '';
        if (!isPop) {
          el.style.width = '';
          el.style.height = '';
          el.style.maxWidth = '';
          el.style.opacity = '';
        }
        el.style.fontSize = '';
        el.style.color = '';
        el.style.backgroundColor = '';
        el.style.borderColor = '';
        el.style.borderWidth = '';
        el.style.borderStyle = '';
        el.style.borderRadius = '';
      });
      currentBp = nextBp;
      loadStateForBp(currentBp);
      restoreAll();
      clearSelection();
      infoEl.textContent = `Breakpoint trocado: ${currentBp}`;
    }
  });

  // Prevent accidental link/button clicks while Drag Mode is ON
  document.addEventListener(
    'click',
    (e) => {
      if (!enabled) return;
      if (
        e.target.closest('.drag-hud') ||
        e.target.closest('.drag-export-modal') ||
        e.target.closest('.drag-layers-pop') ||
        e.target.closest('.drag-anim-pop') ||
        e.target.closest('.drag-style-pop') ||
        e.target === handle ||
        e.target === handleR ||
        e.target === handleB
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    },
    true
  );

  restoreAll();
  pushHistory();
  updateViewportBadge();
  if (new URLSearchParams(window.location.search).get('drag') === '1') {
    setEnabled(true);
  }
})();
