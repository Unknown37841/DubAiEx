(() => {
  if (window.__dubaiexSubtitleOverlayLoaded) return;
  window.__dubaiexSubtitleOverlayLoaded = true;

  const RTL_LANGS = new Set(['fa', 'ar', 'he', 'ur', 'sd']);
  const MAX_CUE_CHARS = 96;
  const MIN_SENTENCE_FLIP_CHARS = 18;
  const LINE_RESET_GAP_MS = 2200;
  const AUTO_HIDE_MS = 6000;
  const FONT_MAP = {
    default: '"Inter", "Vazirmatn", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    tahoma: 'Tahoma, "Vazirmatn", Arial, sans-serif',
    arial: 'Arial, Helvetica, "Vazirmatn", sans-serif',
    serif: 'Georgia, "Times New Roman", "Vazirmatn", serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  };

  let styleConfig = {
    fontFamily: 'default',
    fontSize: 22,
    textColor: '#ffffff',
    bgColor: '#080c18',
    bgOpacity: 72,
    position: 'bottom', // 'bottom' | 'top'
    outline: true,
    dualSubtitles: false,
    sub2FontFamily: 'inherit',
    sub2FontSize: 16,
    sub2TextColor: '#e2e8f0',
    sub2Opacity: 85,
    sub2Order: 'source-top',
    targetLangCode: 'fa',
    sourceLangCode: 'auto',
  };

  let isActive = false;
  let customOffset = null; // { leftPercent, topPercent } when dragged
  let transText = '';
  let sourceText = '';
  let lastTransAt = 0;
  let lastSourceAt = 0;
  let fadeTimer = null;

  // Build isolated Shadow DOM host
  const host = document.createElement('div');
  host.id = 'dubaiex-subtitle-host';
  host.style.cssText =
    'position:fixed;inset:0;pointer-events:none;z-index:2147483647;margin:0;padding:0;border:0;background:transparent;';

  const shadow = host.attachShadow({ mode: 'closed' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    .wrap {
      position: fixed;
      left: 50%;
      transform: translateX(-50%);
      max-width: min(84vw, 760px);
      min-width: 160px;
      pointer-events: none;
      cursor: default;
      user-select: none;
      transition: opacity 0.25s ease;
      opacity: 0;
      display: none;
      font-family: "Inter", "Vazirmatn", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .wrap.visible {
      display: block;
    }
    .wrap.visible.shown {
      opacity: 1;
      pointer-events: auto;
      cursor: grab;
    }
    .wrap.visible.shown.dragging {
      cursor: grabbing;
      transition: none;
    }
    .box {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 10px 18px;
      border-radius: 12px;
      text-align: center;
      line-height: 1.45;
      font-weight: 600;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.42);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    .source-line {
      font-size: 16px;
      font-weight: 500;
      opacity: 0.85;
      color: #e2e8f0;
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95);
      unicode-bidi: plaintext;
      text-wrap: balance;
    }
    .source-line:empty {
      display: none;
    }
    .trans-line {
      text-shadow: 0 2px 6px rgba(0, 0, 0, 0.96), 0 0 2px rgba(0, 0, 0, 0.9);
      unicode-bidi: plaintext;
      text-wrap: balance;
    }
  `;

  const wrap = document.createElement('div');
  wrap.className = 'wrap';

  const box = document.createElement('div');
  box.className = 'box';

  const sourceLineEl = document.createElement('div');
  sourceLineEl.className = 'source-line';

  const transLineEl = document.createElement('div');
  transLineEl.className = 'trans-line';

  box.append(sourceLineEl, transLineEl);
  wrap.append(box);
  shadow.append(styleEl, wrap);

  function hexToRgba(hex, alpha) {
    const clean = (hex || '#080c18').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const num = Number.parseInt(full, 16);
    if (!Number.isFinite(num)) return `rgba(8, 12, 24, ${alpha})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function shouldRenderInThisFrame() {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (window === window.top) {
      return !(fs && fs.tagName === 'IFRAME');
    }
    return Boolean(fs);
  }

  function getMountTarget() {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (fs) {
      if (fs.tagName === 'VIDEO' || fs.tagName === 'IFRAME') {
        return fs.parentElement || document.body || document.documentElement;
      }
      return fs;
    }
    return document.body || document.documentElement;
  }

  function ensureMounted() {
    if (!shouldRenderInThisFrame()) {
      if (host.parentNode) host.remove();
      return false;
    }
    const target = getMountTarget();
    if (target && host.parentNode !== target) {
      target.appendChild(host);
    }
    return true;
  }

  function applyStyles() {
    const size = Math.max(14, Math.min(56, Number(styleConfig.fontSize) || 22));
    const opacity = Math.max(0, Math.min(95, Number(styleConfig.bgOpacity ?? 72))) / 100;
    const color = styleConfig.textColor || '#ffffff';
    const fontFamily = FONT_MAP[styleConfig.fontFamily] || FONT_MAP.default;

    wrap.style.fontFamily = fontFamily;
    box.style.fontFamily = fontFamily;
    box.style.fontSize = `${size}px`;
    box.style.color = color;
    box.style.background = hexToRgba(styleConfig.bgColor, opacity);
    if (opacity < 0.08) {
      box.style.boxShadow = 'none';
      box.style.backdropFilter = 'none';
      box.style.webkitBackdropFilter = 'none';
    } else {
      box.style.boxShadow = '0 8px 28px rgba(0, 0, 0, 0.42)';
      box.style.backdropFilter = 'blur(6px)';
      box.style.webkitBackdropFilter = 'blur(6px)';
    }

    const useOutline = styleConfig.outline !== false;
    const shadowCss = useOutline
      ? '0 2px 6px rgba(0, 0, 0, 0.96), 0 0 3px rgba(0, 0, 0, 0.95), -1px -1px 0 rgba(0, 0, 0, 0.75), 1px 1px 0 rgba(0, 0, 0, 0.75)'
      : 'none';
    transLineEl.style.textShadow = shadowCss;
    sourceLineEl.style.textShadow = useOutline ? shadowCss : 'none';

    const secFont =
      styleConfig.sub2FontFamily && styleConfig.sub2FontFamily !== 'inherit'
        ? FONT_MAP[styleConfig.sub2FontFamily] || fontFamily
        : fontFamily;
    const secSize = Math.max(12, Math.min(44, Number(styleConfig.sub2FontSize) || 16));
    const secOpacity = Math.max(0.35, Math.min(1, Number(styleConfig.sub2Opacity ?? 85) / 100));
    sourceLineEl.style.fontFamily = secFont;
    sourceLineEl.style.fontSize = `${secSize}px`;
    sourceLineEl.style.color = styleConfig.sub2TextColor || '#e2e8f0';
    sourceLineEl.style.opacity = String(secOpacity);

    box.style.flexDirection = styleConfig.sub2Order === 'trans-top' ? 'column-reverse' : 'column';

    const isRtl = RTL_LANGS.has((styleConfig.targetLangCode || '').split('-')[0]);
    transLineEl.dir = isRtl ? 'rtl' : 'ltr';
    const srcRtl = RTL_LANGS.has((styleConfig.sourceLangCode || '').split('-')[0]);
    sourceLineEl.dir = styleConfig.sourceLangCode && styleConfig.sourceLangCode !== 'auto' ? (srcRtl ? 'rtl' : 'ltr') : 'auto';
    sourceLineEl.style.display = styleConfig.dualSubtitles ? '' : 'none';

    if (customOffset) {
      wrap.style.left = `${customOffset.leftPercent}%`;
      wrap.style.top = `${customOffset.topPercent}%`;
      wrap.style.bottom = 'auto';
      wrap.style.transform = 'translate(-50%, -50%)';
    } else if (styleConfig.position === 'top') {
      wrap.style.left = '50%';
      wrap.style.top = '7%';
      wrap.style.bottom = 'auto';
      wrap.style.transform = 'translateX(-50%)';
    } else {
      wrap.style.left = '50%';
      wrap.style.top = 'auto';
      wrap.style.bottom = '8%';
      wrap.style.transform = 'translateX(-50%)';
    }
  }

  let collapseTimer = null;

  function clearFadeTimers() {
    if (fadeTimer) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
    if (collapseTimer) {
      clearTimeout(collapseTimer);
      collapseTimer = null;
    }
  }

  function unmountOverlay() {
    wrap.classList.remove('shown', 'visible', 'dragging');
    dragState = null;
    if (host.parentNode) {
      host.remove();
    }
  }

  function teardownOverlay() {
    isActive = false;
    transText = '';
    sourceText = '';
    transLineEl.textContent = '';
    sourceLineEl.textContent = '';
    clearFadeTimers();
    unmountOverlay();
  }

  function scheduleFadeOut() {
    clearFadeTimers();
    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      if (dragState) {
        scheduleFadeOut();
        return;
      }
      wrap.classList.remove('shown');
      collapseTimer = setTimeout(() => {
        collapseTimer = null;
        if (!wrap.classList.contains('shown')) {
          unmountOverlay();
        }
      }, 260);
    }, AUTO_HIDE_MS);
  }

  function clampCueCleanly(text) {
    if (text.length <= MAX_CUE_CHARS) return text;
    // Prefer keeping the latest sentence if a giant chunk arrives at once
    const sentenceMatch = text.match(/^(?:.+[.!?؟…]\s+)(.+)$/);
    if (sentenceMatch && sentenceMatch[1].length <= MAX_CUE_CHARS) {
      return sentenceMatch[1].trim();
    }
    const tail = text.slice(-MAX_CUE_CHARS);
    const spaceIdx = tail.indexOf(' ');
    return spaceIdx > 0 && spaceIdx < 32 ? tail.slice(spaceIdx + 1) : tail;
  }

  function updateCueText(existing, incoming, lastTime) {
    const raw = String(incoming || '');
    const clean = raw.trim();
    if (!clean) return existing;

    const suffix = /\s$/.test(raw) ? ' ' : '';
    const trimmedExisting = existing.trimEnd();
    const now = Date.now();
    if (!trimmedExisting || now - lastTime > LINE_RESET_GAP_MS) {
      return clampCueCleanly(clean) + suffix;
    }

    const isPunctOnly = /^[.,!?;:،؛؟…]+$/.test(clean);
    const startsWithPunct = /^[.,!?;:،؛؟…]/.test(clean);

    // If the previous cue already finished a complete sentence, keep it steady until
    // the new sentence begins, then flip cleanly to a fresh cue (standard player style).
    if (!startsWithPunct && trimmedExisting.length >= MIN_SENTENCE_FLIP_CHARS && /[.!?؟…]$/.test(trimmedExisting)) {
      return clampCueCleanly(clean) + suffix;
    }

    const prevEndedSpace = /\s$/.test(existing);
    const hasLeadingSpace = /^\s/.test(raw);
    const prevEndedPunct = /[.!?؟،؛,:]$/.test(trimmedExisting);
    const needsSpace = !startsWithPunct && (prevEndedSpace || hasLeadingSpace || prevEndedPunct);
    const joined = needsSpace ? `${trimmedExisting} ${clean}` : `${trimmedExisting}${clean}`;

    if (joined.length <= MAX_CUE_CHARS) {
      return joined + suffix;
    }

    // Cue exceeded 2 lines: flip cleanly instead of sliding character-by-character.
    // First check if an earlier sentence boundary exists inside `trimmedExisting`.
    const sentBreak = Math.max(
      trimmedExisting.lastIndexOf('. '),
      trimmedExisting.lastIndexOf('! '),
      trimmedExisting.lastIndexOf('? '),
      trimmedExisting.lastIndexOf('؟ ')
    );
    if (sentBreak > 0) {
      const remainder = trimmedExisting.slice(sentBreak + 2).trim();
      if (remainder) {
        const nextJoined = needsSpace ? `${remainder} ${clean}` : `${remainder}${clean}`;
        if (nextJoined.length <= MAX_CUE_CHARS) {
          return nextJoined + suffix;
        }
      }
    }

    if (isPunctOnly) {
      return trimmedExisting + suffix;
    }
    return clampCueCleanly(clean) + suffix;
  }

  function renderSubtitleText() {
    if (!isActive || !chrome.runtime?.id) {
      if (!chrome.runtime?.id) teardownOverlay();
      return;
    }
    const cleanTrans = transText.trim();
    const cleanSource = sourceText.trim();
    const hasContent = Boolean(cleanTrans || (styleConfig.dualSubtitles && cleanSource));
    if (!hasContent) {
      unmountOverlay();
      return;
    }
    if (!ensureMounted()) return;
    clearFadeTimers();
    wrap.classList.add('visible');

    transLineEl.textContent = cleanTrans;
    sourceLineEl.textContent = styleConfig.dualSubtitles ? cleanSource : '';

    wrap.classList.add('shown');
    scheduleFadeOut();
  }

  // Drag-to-reposition support
  let dragState = null;
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !isActive || !wrap.classList.contains('shown')) return;
    if (!chrome.runtime?.id) {
      teardownOverlay();
      return;
    }
    clearFadeTimers();
    const rect = wrap.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    dragState = {
      startX: e.clientX,
      startY: e.clientY,
      originX: cx,
      originY: cy,
    };
    wrap.classList.add('dragging');
    wrap.setPointerCapture(e.pointerId);
  });

  wrap.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    const nx = Math.max(10, Math.min(90, ((dragState.originX + dx) / window.innerWidth) * 100));
    const ny = Math.max(6, Math.min(94, ((dragState.originY + dy) / window.innerHeight) * 100));
    customOffset = { leftPercent: nx, topPercent: ny };
    applyStyles();
  });

  wrap.addEventListener('pointerup', (e) => {
    if (!dragState) return;
    dragState = null;
    wrap.classList.remove('dragging');
    try {
      wrap.releasePointerCapture(e.pointerId);
    } catch {}
    if (isActive && wrap.classList.contains('shown')) {
      scheduleFadeOut();
    }
  });

  wrap.addEventListener('dblclick', () => {
    customOffset = null;
    applyStyles();
  });

  function syncFullscreenMount() {
    if (!isActive) {
      unmountOverlay();
      return;
    }
    if (transText || (styleConfig.dualSubtitles && sourceText)) {
      renderSubtitleText();
    } else if (!wrap.classList.contains('shown')) {
      unmountOverlay();
    }
  }

  document.addEventListener('fullscreenchange', syncFullscreenMount);
  document.addEventListener('webkitfullscreenchange', syncFullscreenMount);

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'SUBTITLE_SHOW') {
      isActive = true;
      if (msg.style) {
        styleConfig = { ...styleConfig, ...msg.style };
      }
      applyStyles();
      if (transText || (styleConfig.dualSubtitles && sourceText)) {
        renderSubtitleText();
      } else if (msg.hintText) {
        if (ensureMounted()) {
          clearFadeTimers();
          transLineEl.textContent = msg.hintText;
          sourceLineEl.textContent = '';
          wrap.classList.add('visible', 'shown');
          scheduleFadeOut();
        }
      } else {
        unmountOverlay();
      }
    } else if (msg.type === 'SUBTITLE_STYLE') {
      const prevPos = styleConfig.position;
      if (msg.style) {
        styleConfig = { ...styleConfig, ...msg.style };
      }
      if (msg.style?.resetPosition || (msg.style?.position && msg.style.position !== prevPos)) {
        customOffset = null; // Snap back cleanly when user clicks Top/Bottom preset or Reset
      }
      applyStyles();
      if (isActive && (transText || (styleConfig.dualSubtitles && sourceText))) {
        renderSubtitleText();
      }
    } else if (msg.type === 'SUBTITLE_TEXT') {
      if (!isActive) return;
      if (msg.kind === 'source') {
        sourceText = updateCueText(sourceText, msg.text || '', lastSourceAt);
        lastSourceAt = Date.now();
      } else {
        transText = updateCueText(transText, msg.text || '', lastTransAt);
        lastTransAt = Date.now();
      }
      renderSubtitleText();
    } else if (msg.type === 'SUBTITLE_HIDE') {
      teardownOverlay();
    }
  });
})();
