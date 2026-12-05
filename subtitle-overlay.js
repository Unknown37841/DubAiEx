(() => {
  if (window.__dubaiexSubtitleOverlayLoaded) return;
  window.__dubaiexSubtitleOverlayLoaded = true;

  const RTL_LANGS = new Set(['fa', 'ar', 'he', 'ur', 'sd']);
  const LINE_MAX_CHARS = 64;
  const MIN_SENTENCE_BREAK = 16;
  const LINE_RESET_GAP_MS = 4500;
  const LONG_SILENCE_MS = 11000;
  const PREV_LINE_EXPIRE_MS = 14000;
  const SENTENCE_PAUSE_MS = 950;
  const AUTO_HIDE_MS = 7500;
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
    displayMode: 'rolling', // 'rolling' | 'sentence'
    align: 'start', // 'start' | 'center'
    dualSubtitles: false,
    sub2FontFamily: 'inherit',
    sub2FontSize: 16,
    sub2TextColor: '#e2e8f0',
    sub2Opacity: 85,
    sub2Order: 'source-top',
    targetLangCode: 'fa',
    sourceLangCode: 'auto',
  };

  function createCueState() {
    return {
      prevLine: '',
      currLine: '',
      pending: '',
      flushTimer: null,
      prevAt: 0,
      lastAt: 0,
    };
  }

  let isActive = false;
  let customOffset = null; // { leftPercent, topPercent } when dragged
  let transCue = createCueState();
  let sourceCue = createCueState();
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
      max-width: min(86vw, 760px);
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
      gap: 6px;
      padding: 10px 18px;
      border-radius: 12px;
      text-align: start;
      line-height: 1.48;
      font-weight: 600;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.42);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    .source-line {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 16px;
      font-weight: 500;
      opacity: 0.85;
      color: #e2e8f0;
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95);
      unicode-bidi: plaintext;
    }
    .source-line:empty {
      display: none;
    }
    .trans-line {
      display: flex;
      flex-direction: column;
      gap: 2px;
      text-shadow: 0 2px 6px rgba(0, 0, 0, 0.96), 0 0 2px rgba(0, 0, 0, 0.9);
      unicode-bidi: plaintext;
    }
    .cue-prev {
      opacity: 0.84;
    }
    .cue-curr {
      opacity: 1;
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

    const isCenterAlign = styleConfig.align === 'center';
    wrap.style.width = isCenterAlign ? '' : 'min(78vw, 660px)';
    box.style.textAlign = isCenterAlign ? 'center' : 'start';
    box.style.alignItems = isCenterAlign ? 'center' : 'stretch';

    const isRtl = RTL_LANGS.has((styleConfig.targetLangCode || '').split('-')[0]);
    transLineEl.dir = isRtl ? 'rtl' : 'ltr';
    const srcRtl = RTL_LANGS.has((styleConfig.sourceLangCode || '').split('-')[0]);
    sourceLineEl.dir = styleConfig.sourceLangCode && styleConfig.sourceLangCode !== 'auto' ? (srcRtl ? 'rtl' : 'ltr') : 'auto';
    sourceLineEl.style.display = styleConfig.dualSubtitles ? 'flex' : 'none';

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

  function resetCueState(cue) {
    if (cue.flushTimer) {
      clearTimeout(cue.flushTimer);
      cue.flushTimer = null;
    }
    cue.prevLine = '';
    cue.currLine = '';
    cue.pending = '';
    cue.prevAt = 0;
    cue.lastAt = 0;
  }

  function teardownOverlay() {
    isActive = false;
    resetCueState(transCue);
    resetCueState(sourceCue);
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

  function joinTokenWithSpacing(existing, rawIncoming) {
    const clean = String(rawIncoming || '').trim();
    if (!clean) return existing;
    const suffix = /\s$/.test(rawIncoming) ? ' ' : '';
    const trimmed = existing.trimEnd();
    if (!trimmed) return clean + suffix;

    const startsWithPunct = /^[.,!?;:،؛؟…]/.test(clean);
    const prevEndedSpace = /\s$/.test(existing);
    const hasLeadingSpace = /^\s/.test(rawIncoming);
    const prevEndedPunct = /[.!?؟،؛,:]$/.test(trimmed);
    const needsSpace = !startsWithPunct && (prevEndedSpace || hasLeadingSpace || prevEndedPunct);
    return (needsSpace ? `${trimmed} ${clean}` : `${trimmed}${clean}`) + suffix;
  }

  function splitAtWordLimit(text, limit) {
    const clean = text.trim();
    if (clean.length <= limit) return [clean, ''];
    const cut = clean.lastIndexOf(' ', limit);
    if (cut > Math.floor(limit * 0.4)) {
      return [clean.slice(0, cut).trim(), clean.slice(cut + 1).trim()];
    }
    return [clean.slice(0, limit).trim(), clean.slice(limit).trim()];
  }

  function promoteLine(cue, lineText, now) {
    const clean = lineText.trim();
    if (!clean) return;
    cue.prevLine = clean;
    cue.prevAt = now;
  }

  function pushRollingToken(cue, rawIncoming) {
    const raw = String(rawIncoming || '');
    const clean = raw.trim();
    if (!clean) return;

    const now = Date.now();
    const suffix = /\s$/.test(raw) ? ' ' : '';

    if (cue.lastAt && now - cue.lastAt > LONG_SILENCE_MS) {
      cue.prevLine = '';
      cue.currLine = '';
      cue.prevAt = 0;
    } else if (cue.currLine.trim() && cue.lastAt && now - cue.lastAt > LINE_RESET_GAP_MS) {
      promoteLine(cue, cue.currLine, cue.lastAt);
      cue.currLine = '';
    }
    cue.lastAt = now;

    const trimmedCurr = cue.currLine.trimEnd();
    const startsWithPunct = /^[.,!?;:،؛؟…]/.test(clean);
    const isPunctOnly = /^[.,!?;:،؛؟…]+$/.test(clean);

    // If current line finished a sentence, move it up to prevLine so user can finish
    // reading it comfortably, and start the new sentence cleanly on the bottom line.
    if (trimmedCurr && !startsWithPunct && trimmedCurr.length >= MIN_SENTENCE_BREAK && /[.!?؟…]$/.test(trimmedCurr)) {
      promoteLine(cue, trimmedCurr, now);
      const [first, rest] = splitAtWordLimit(clean, LINE_MAX_CHARS);
      if (rest) {
        promoteLine(cue, first, now);
        cue.currLine = rest + suffix;
      } else {
        cue.currLine = first + suffix;
      }
      return;
    }

    const joined = joinTokenWithSpacing(cue.currLine, raw);
    const trimmedJoined = joined.trimEnd();
    if (trimmedJoined.length <= LINE_MAX_CHARS) {
      cue.currLine = joined;
      return;
    }

    if (isPunctOnly && trimmedCurr) {
      cue.currLine = trimmedCurr + clean + suffix;
      return;
    }

    // Current line filled (~64 chars): move it up to prevLine, start fresh below!
    if (trimmedCurr) {
      promoteLine(cue, trimmedCurr, now);
      cue.currLine = '';
      const [first, rest] = splitAtWordLimit(clean, LINE_MAX_CHARS);
      if (rest) {
        promoteLine(cue, first, now);
        cue.currLine = rest + suffix;
      } else {
        cue.currLine = first + suffix;
      }
    } else {
      const [first, rest] = splitAtWordLimit(trimmedJoined, LINE_MAX_CHARS);
      if (rest) {
        promoteLine(cue, first, now);
        cue.currLine = rest + suffix;
      } else {
        cue.currLine = first + suffix;
      }
    }
  }

  function flushPendingSentence(cue) {
    if (cue.flushTimer) {
      clearTimeout(cue.flushTimer);
      cue.flushTimer = null;
    }
    const text = cue.pending.trim();
    cue.pending = '';
    if (!text) return false;

    const now = Date.now();
    if (cue.lastAt && now - cue.lastAt > LONG_SILENCE_MS) {
      cue.prevLine = '';
      cue.currLine = '';
      cue.prevAt = 0;
    } else if (cue.currLine.trim()) {
      promoteLine(cue, cue.currLine, cue.lastAt || now);
    }

    let remaining = text;
    while (remaining.length > LINE_MAX_CHARS) {
      const [first, rest] = splitAtWordLimit(remaining, LINE_MAX_CHARS);
      promoteLine(cue, first, now);
      remaining = rest;
    }
    cue.currLine = remaining;
    cue.lastAt = now;
    return true;
  }

  function pushSentenceToken(cue, rawIncoming) {
    const clean = String(rawIncoming || '').trim();
    if (!clean) return false;

    if (cue.flushTimer) {
      clearTimeout(cue.flushTimer);
      cue.flushTimer = null;
    }
    cue.pending = joinTokenWithSpacing(cue.pending, rawIncoming);
    const trimmedPending = cue.pending.trimEnd();

    // Flush immediately if a sentence completed or pending reached 1-2 lines
    if (
      (trimmedPending.length >= MIN_SENTENCE_BREAK && /[.!?؟…]$/.test(trimmedPending)) ||
      trimmedPending.length >= LINE_MAX_CHARS * 1.4
    ) {
      return flushPendingSentence(cue);
    }

    cue.flushTimer = setTimeout(() => {
      cue.flushTimer = null;
      if (isActive && flushPendingSentence(cue)) {
        renderSubtitleText();
      }
    }, SENTENCE_PAUSE_MS);
    return false;
  }

  function hasCueContent(cue) {
    return Boolean(cue.prevLine.trim() || cue.currLine.trim());
  }

  function renderCueInto(containerEl, cue, now) {
    containerEl.textContent = '';
    const showPrev = cue.prevLine.trim() && (!cue.prevAt || now - cue.prevAt < PREV_LINE_EXPIRE_MS);
    const curr = cue.currLine.trim();

    if (showPrev) {
      const prevEl = document.createElement('div');
      prevEl.className = 'cue-prev';
      prevEl.textContent = cue.prevLine.trim();
      containerEl.appendChild(prevEl);
    }
    if (curr) {
      const currEl = document.createElement('div');
      currEl.className = 'cue-curr';
      currEl.textContent = curr;
      containerEl.appendChild(currEl);
    }
  }

  function renderSubtitleText() {
    if (!isActive || !chrome.runtime?.id) {
      if (!chrome.runtime?.id) teardownOverlay();
      return;
    }
    const now = Date.now();
    const hasContent = Boolean(hasCueContent(transCue) || (styleConfig.dualSubtitles && hasCueContent(sourceCue)));
    if (!hasContent) {
      unmountOverlay();
      return;
    }
    if (!ensureMounted()) return;
    clearFadeTimers();
    wrap.classList.add('visible');

    renderCueInto(transLineEl, transCue, now);
    if (styleConfig.dualSubtitles) {
      renderCueInto(sourceLineEl, sourceCue, now);
    } else {
      sourceLineEl.textContent = '';
    }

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
    if (hasCueContent(transCue) || (styleConfig.dualSubtitles && hasCueContent(sourceCue))) {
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
      if (hasCueContent(transCue) || (styleConfig.dualSubtitles && hasCueContent(sourceCue))) {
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
      if (isActive && (hasCueContent(transCue) || (styleConfig.dualSubtitles && hasCueContent(sourceCue)))) {
        renderSubtitleText();
      }
    } else if (msg.type === 'SUBTITLE_TEXT') {
      if (!isActive) return;
      const cue = msg.kind === 'source' ? sourceCue : transCue;
      if (styleConfig.displayMode === 'sentence') {
        if (pushSentenceToken(cue, msg.text || '')) {
          renderSubtitleText();
        }
      } else {
        pushRollingToken(cue, msg.text || '');
        renderSubtitleText();
      }
    } else if (msg.type === 'SUBTITLE_HIDE') {
      teardownOverlay();
    }
  });
})();
