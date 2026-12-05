// popup.js — DubAiEx v1.5.3 Popup Controller
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const els = {
    uiLangSelect: $('uiLangSelect'),
    donateBtn: $('donateBtn'),
    statusPill: $('statusPill'),
    statusDot: $('statusDot'),
    statusText: $('statusText'),
    timerText: $('timerText'),

    apiCard: $('apiCard'),
    apiCompact: $('apiCompact'),
    apiSummaryText: $('apiSummaryText'),
    editKeysBtn: $('editKeysBtn'),
    apiExpanded: $('apiExpanded'),
    getKeyBtn: $('getKeyBtn'),
    doneKeysBtn: $('doneKeysBtn'),
    apiKeyInput: $('apiKeyInput'),
    toggleKeyVisBtn: $('toggleKeyVisBtn'),
    addKeyBtn: $('addKeyBtn'),
    keyList: $('keyList'),

    tabDubBtn: $('tabDubBtn'),
    tabSubBtn: $('tabSubBtn'),
    dubTabDot: $('dubTabDot'),
    subTabDot: $('subTabDot'),
    dubPanel: $('dubPanel'),
    subPanel: $('subPanel'),

    sourceLang: $('sourceLang'),
    targetLang: $('targetLang'),
    voiceName: $('voiceName'),
    modelName: $('modelName'),
    previewVoiceBtn: $('previewVoiceBtn'),
    origVolume: $('origVolume'),
    origVolumeVal: $('origVolumeVal'),
    dubVolume: $('dubVolume'),
    dubVolumeVal: $('dubVolumeVal'),
    dubSpeed: $('dubSpeed'),
    dubSpeedVal: $('dubSpeedVal'),
    autoSpeedBtn: $('autoSpeedBtn'),
    autoDuck: $('autoDuck'),
    showCaptions: $('showCaptions'),
    dubSubtitlesToggle: $('dubSubtitlesToggle'),
    captionsCard: $('captionsCard'),
    captionsBody: $('captionsBody'),
    copyCaptionsBtn: $('copyCaptionsBtn'),
    toggleBtn: $('toggleBtn'),
    waveBars: $('waveBars'),
    ctaLabel: $('ctaLabel'),

    subSourceLang: $('subSourceLang'),
    subTargetLang: $('subTargetLang'),
    subPreviewStage: $('subPreviewStage'),
    subPreviewBox: $('subPreviewBox'),
    subFontFamily: $('subFontFamily'),
    subFontSize: $('subFontSize'),
    subFontSizeVal: $('subFontSizeVal'),
    subBgOpacity: $('subBgOpacity'),
    subBgOpacityVal: $('subBgOpacityVal'),
    subColorPicker: $('subColorPicker'),
    subBgColorPicker: $('subBgColorPicker'),
    subDisplayMode: $('subDisplayMode'),
    subAlign: $('subAlign'),
    posBottomBtn: $('posBottomBtn'),
    posTopBtn: $('posTopBtn'),
    resetSubPosBtn: $('resetSubPosBtn'),
    dualSubtitles: $('dualSubtitles'),
    subOutline: $('subOutline'),
    sub2StyleSection: $('sub2StyleSection'),
    sub2FontFamily: $('sub2FontFamily'),
    sub2FontSize: $('sub2FontSize'),
    sub2FontSizeVal: $('sub2FontSizeVal'),
    sub2ColorPicker: $('sub2ColorPicker'),
    orderSourceTopBtn: $('orderSourceTopBtn'),
    orderTransTopBtn: $('orderTransTopBtn'),
    sub2Opacity: $('sub2Opacity'),
    sub2OpacityVal: $('sub2OpacityVal'),
    toggleSubBtn: $('toggleSubBtn'),
    subCtaLabel: $('subCtaLabel'),

    infoBox: $('infoBox'),
    errorBox: $('errorBox'),
    donateModal: $('donateModal'),
    closeDonateBtn: $('closeDonateBtn'),
    walletAddress: $('walletAddress'),
    copyWalletBtn: $('copyWalletBtn'),
  };

  let state = {
    uiLang: 'en',
    apiKeys: [],
    activeKeyIndex: 0,
    sourceLangCode: 'auto',
    targetLangCode: 'fa',
    voiceName: 'Zephyr',
    modelName: 'models/gemini-4-live-translate',
    origVolume: 15,
    dubVolume: 100,
    dubSpeed: 1.0,
    autoSpeed: true,
    autoDuck: true,
    showCaptions: true,
    subFontFamily: 'default',
    subFontSize: 22,
    subBgColor: '#080c18',
    subBgOpacity: 72,
    subTextColor: '#ffffff',
    subPosition: 'bottom',
    subOutline: true,
    subDisplayMode: 'rolling',
    subAlign: 'start',
    dualSubtitles: false,
    sub2FontFamily: 'inherit',
    sub2FontSize: 16,
    sub2TextColor: '#e2e8f0',
    sub2Opacity: 85,
    sub2Order: 'source-top',
    activeTab: 'dub',
  };

  let runtime = {
    state: 'idle', // idle | connecting | live | error
    dubbingEnabled: false,
    subtitlesEnabled: false,
    startedAt: null,
    error: null,
    notice: null,
    captions: '',
    activeKeyIndex: 0,
    effectiveSpeed: 1.0,
  };

  let timerInterval = null;
  let previewAudioCtx = null;

  function t(key, vars = {}) {
    const messages = typeof I18N_MESSAGES !== 'undefined' ? I18N_MESSAGES : {};
    const dict = messages[state.uiLang] || messages.en || {};
    let str = dict[key] || messages.en?.[key] || key;
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
    return str;
  }

  function applyI18n() {
    const rtlLangs = ['fa', 'ar'];
    document.documentElement.dir = rtlLangs.includes(state.uiLang) ? 'rtl' : 'ltr';
    document.documentElement.lang = state.uiLang;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.placeholder = t(key);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.title = t(key);
    });

    updateApiSummary();
    updateSubtitlePreview();
    updateUI();
  }

  function saveStorage(patch) {
    Object.assign(state, patch);
    chrome.storage.local.set(patch);
  }

  function syncSelectOptions() {
    if (els.sourceLang && els.subSourceLang) {
      els.subSourceLang.innerHTML = els.sourceLang.innerHTML;
    }
    if (els.targetLang && els.subTargetLang) {
      els.subTargetLang.innerHTML = els.targetLang.innerHTML;
    }
  }

  function switchTab(tab) {
    state.activeTab = tab === 'sub' ? 'sub' : 'dub';
    const isSub = state.activeTab === 'sub';
    els.tabDubBtn?.classList.toggle('active', !isSub);
    els.tabSubBtn?.classList.toggle('active', isSub);
    els.tabDubBtn?.setAttribute('aria-selected', String(!isSub));
    els.tabSubBtn?.setAttribute('aria-selected', String(isSub));
    els.dubPanel?.classList.toggle('hidden', isSub);
    els.subPanel?.classList.toggle('hidden', !isSub);
    els.dubPanel?.classList.toggle('active', !isSub);
    els.subPanel?.classList.toggle('active', isSub);
    saveStorage({ activeTab: state.activeTab });
  }

  function getLangName(selectEl, code) {
    if (!selectEl) return code;
    const opt = Array.from(selectEl.options).find((o) => o.value === code);
    return opt ? opt.textContent.trim() : code;
  }

  function buildConfig() {
    return {
      apiKeys: state.apiKeys,
      activeKeyIndex: state.activeKeyIndex,
      sourceLangCode: state.sourceLangCode,
      sourceLangName: getLangName(els.sourceLang, state.sourceLangCode),
      targetLangCode: state.targetLangCode,
      targetLangName: getLangName(els.targetLang, state.targetLangCode),
      voiceName: state.voiceName,
      modelName: state.modelName,
      origVolume: state.origVolume,
      dubVolume: state.dubVolume,
      dubSpeed: state.dubSpeed,
      autoSpeed: state.autoSpeed,
      autoDuck: state.autoDuck,
      showCaptions: state.showCaptions,
      dualSubtitles: state.dualSubtitles,
    };
  }

  const FONT_FAMILY_MAP = {
    default: '"Inter", "Vazirmatn", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    tahoma: 'Tahoma, "Vazirmatn", Arial, sans-serif',
    arial: 'Arial, Helvetica, "Vazirmatn", sans-serif',
    serif: 'Georgia, "Times New Roman", "Vazirmatn", serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  };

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

  function buildSubtitleStyle() {
    return {
      fontFamily: state.subFontFamily,
      fontSize: state.subFontSize,
      textColor: state.subTextColor,
      bgColor: state.subBgColor,
      bgOpacity: state.subBgOpacity,
      position: state.subPosition,
      outline: state.subOutline,
      displayMode: state.subDisplayMode,
      align: state.subAlign,
      dualSubtitles: state.dualSubtitles,
      sub2FontFamily: state.sub2FontFamily,
      sub2FontSize: state.sub2FontSize,
      sub2TextColor: state.sub2TextColor,
      sub2Opacity: state.sub2Opacity,
      sub2Order: state.sub2Order,
      targetLangCode: state.targetLangCode,
      sourceLangCode: state.sourceLangCode,
    };
  }

  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  async function sendModeUpdate(dubbingEnabled, subtitlesEnabled) {
    if (!state.apiKeys.length && (dubbingEnabled || subtitlesEnabled)) {
      els.apiExpanded?.classList.remove('hidden');
      els.apiCompact?.classList.add('hidden');
      showError(t('errNoKey'));
      return;
    }
    hideError();
    const tab = await getActiveTab();
    if (!tab?.id) {
      showError(t('errNoTab'));
      return;
    }
    const url = tab.url || '';
    if (
      (dubbingEnabled || subtitlesEnabled) &&
      (url.startsWith('chrome://') ||
        url.startsWith('chrome-extension://') ||
        url.startsWith('edge://') ||
        url.startsWith('about:'))
    ) {
      showError(t('errSystemPage'));
      return;
    }
    const tabId = tab.id;
    chrome.runtime.sendMessage(
      {
        type: 'SET_MODE',
        tabId,
        dubbingEnabled,
        subtitlesEnabled,
        config: buildConfig(),
        subtitleStyle: buildSubtitleStyle(),
      },
      (res) => {
        if (chrome.runtime.lastError) {
          showError(chrome.runtime.lastError.message);
          return;
        }
        if (res?.error) showError(res.error);
        refreshStatus();
      }
    );
  }

  function updateApiSummary(keepExpanded = false) {
    const count = state.apiKeys.length;
    const activeIdx =
      runtime.state === 'live' || runtime.state === 'connecting'
        ? runtime.activeKeyIndex
        : state.activeKeyIndex;
    if (els.apiSummaryText) {
      if (count === 0) {
        els.apiSummaryText.textContent = t('noKeysAdded');
      } else if (count === 1) {
        els.apiSummaryText.textContent = t('oneKeyReady');
      } else {
        els.apiSummaryText.textContent = t('multiKeyReady', {
          count,
          idx: Math.min(count, (activeIdx || 0) + 1),
        });
      }
    }
    els.doneKeysBtn?.classList.toggle('hidden', count === 0);
    if (count === 0) {
      els.apiCompact?.classList.add('hidden');
      els.apiExpanded?.classList.remove('hidden');
    } else if (!keepExpanded) {
      els.apiCompact?.classList.remove('hidden');
      els.apiExpanded?.classList.add('hidden');
    }
  }

  function renderKeyList() {
    if (!els.keyList) return;
    els.keyList.innerHTML = '';
    const activeIdx =
      runtime.state === 'live' || runtime.state === 'connecting'
        ? runtime.activeKeyIndex
        : state.activeKeyIndex;
    state.apiKeys.forEach((key, idx) => {
      const isActive = idx === activeIdx;
      const row = document.createElement('div');
      row.className = 'key-item' + (isActive ? ' active' : '');

      const left = document.createElement('div');
      left.className = 'key-item-left';

      const idxEl = document.createElement('span');
      idxEl.className = 'key-index';
      idxEl.textContent = `#${idx + 1}`;

      const label = document.createElement('span');
      label.className = 'key-mask';
      const masked = key.length > 10 ? `${key.slice(0, 6)}...${key.slice(-4)}` : '••••••';
      label.textContent = masked;

      left.appendChild(idxEl);
      left.appendChild(label);

      if (isActive) {
        const tag = document.createElement('span');
        tag.className = 'active-tag';
        tag.textContent = t('activeTag');
        left.appendChild(tag);
      }

      const actions = document.createElement('div');
      actions.className = 'key-item-actions';

      if (!isActive) {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'key-use-btn';
        useBtn.textContent = t('useKey');
        useBtn.addEventListener('click', () => {
          saveStorage({ activeKeyIndex: idx });
          runtime.activeKeyIndex = idx;
          renderKeyList();
          updateApiSummary();
        });
        actions.appendChild(useBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'key-del-btn';
      delBtn.textContent = '✕';
      delBtn.title = 'Remove';
      delBtn.addEventListener('click', () => {
        state.apiKeys.splice(idx, 1);
        if (state.activeKeyIndex >= state.apiKeys.length) {
          state.activeKeyIndex = 0;
        }
        saveStorage({ apiKeys: state.apiKeys, activeKeyIndex: state.activeKeyIndex });
        renderKeyList();
        updateApiSummary();
      });
      actions.appendChild(delBtn);

      row.appendChild(left);
      row.appendChild(actions);
      els.keyList.appendChild(row);
    });
  }

  function updateSubtitlePreview() {
    if (!els.subPreviewBox) return;
    const alpha = Math.max(0, Math.min(1, state.subBgOpacity / 100));
    const primaryFont = FONT_FAMILY_MAP[state.subFontFamily] || FONT_FAMILY_MAP.default;
    const shadow = state.subOutline
      ? '0 2px 5px rgba(0, 0, 0, 0.96), 0 0 2px rgba(0, 0, 0, 0.95)'
      : 'none';

    els.subPreviewBox.style.background = hexToRgba(state.subBgColor, alpha.toFixed(2));
    els.subPreviewBox.style.textAlign = state.subAlign === 'center' ? 'center' : 'start';
    els.subPreviewBox.style.alignItems = state.subAlign === 'center' ? 'center' : 'stretch';
    els.subPreviewBox.style.flexDirection =
      state.sub2Order === 'trans-top' ? 'column-reverse' : 'column';

    els.subPreviewBox.innerHTML = '';
    if (state.dualSubtitles) {
      const srcLine = document.createElement('span');
      const secFont =
        state.sub2FontFamily && state.sub2FontFamily !== 'inherit'
          ? FONT_FAMILY_MAP[state.sub2FontFamily] || primaryFont
          : primaryFont;
      srcLine.style.fontFamily = secFont;
      srcLine.style.fontSize = `${Math.round((Number(state.sub2FontSize) || 16) * 0.72)}px`;
      srcLine.style.color = state.sub2TextColor || '#e2e8f0';
      srcLine.style.opacity = String(Math.max(0.35, Math.min(1, (state.sub2Opacity ?? 85) / 100)));
      srcLine.style.fontWeight = '500';
      srcLine.style.textShadow = shadow;
      srcLine.textContent = 'Original subtitle preview...';
      els.subPreviewBox.appendChild(srcLine);
    }

    const transLine = document.createElement('span');
    transLine.style.fontFamily = primaryFont;
    transLine.style.fontSize = `${Math.round(state.subFontSize * 0.72)}px`;
    transLine.style.color = state.subTextColor;
    transLine.style.textShadow = shadow;
    transLine.textContent = t('subSample') || 'Live translated subtitle preview';
    els.subPreviewBox.appendChild(transLine);

    if (els.sub2StyleSection) {
      els.sub2StyleSection.classList.toggle('hidden', !state.dualSubtitles);
    }

    if (els.subPreviewStage) {
      els.subPreviewStage.style.alignItems =
        state.subPosition === 'top' ? 'flex-start' : 'flex-end';
    }
    if (els.subFontSizeVal) els.subFontSizeVal.textContent = `${state.subFontSize}px`;
    if (els.subBgOpacityVal) els.subBgOpacityVal.textContent = `${state.subBgOpacity}%`;
    if (els.sub2FontSizeVal) els.sub2FontSizeVal.textContent = `${state.sub2FontSize}px`;
    if (els.sub2OpacityVal) els.sub2OpacityVal.textContent = `${state.sub2Opacity}%`;

    document.querySelectorAll('.swatch').forEach((sw) => {
      const c = sw.getAttribute('data-color');
      sw.classList.toggle('active', c && c.toLowerCase() === state.subTextColor.toLowerCase());
    });
    if (els.subColorPicker) els.subColorPicker.value = state.subTextColor;

    document.querySelectorAll('.bg-swatch').forEach((sw) => {
      const c = sw.getAttribute('data-bg');
      sw.classList.toggle('active', c && c.toLowerCase() === (state.subBgColor || '#080c18').toLowerCase());
    });
    if (els.subBgColorPicker) els.subBgColorPicker.value = state.subBgColor || '#080c18';

    document.querySelectorAll('.sub2-swatch').forEach((sw) => {
      const c = sw.getAttribute('data-sub2-color');
      sw.classList.toggle('active', c && c.toLowerCase() === (state.sub2TextColor || '#e2e8f0').toLowerCase());
    });
    if (els.sub2ColorPicker) els.sub2ColorPicker.value = state.sub2TextColor || '#e2e8f0';

    els.posBottomBtn?.classList.toggle('active', state.subPosition === 'bottom');
    els.posTopBtn?.classList.toggle('active', state.subPosition === 'top');
    els.orderSourceTopBtn?.classList.toggle('active', state.sub2Order !== 'trans-top');
    els.orderTransTopBtn?.classList.toggle('active', state.sub2Order === 'trans-top');
  }

  function pushSubtitleStyle() {
    updateSubtitlePreview();
    chrome.runtime.sendMessage({
      type: 'UPDATE_SUBTITLE_STYLE',
      style: buildSubtitleStyle(),
    });
  }

  function showError(msg) {
    if (!els.errorBox) return;
    els.errorBox.textContent = msg;
    els.errorBox.classList.remove('hidden');
  }

  function hideError() {
    if (!els.errorBox) return;
    els.errorBox.textContent = '';
    els.errorBox.classList.add('hidden');
  }

  function showInfo(msg) {
    if (!els.infoBox) return;
    if (!msg) {
      els.infoBox.classList.add('hidden');
      els.infoBox.textContent = '';
      return;
    }
    els.infoBox.textContent = msg;
    els.infoBox.classList.remove('hidden');
  }

  function updateTimer() {
    if (!els.timerText) return;
    if (!runtime.startedAt || (runtime.state !== 'live' && runtime.state !== 'connecting')) {
      els.timerText.textContent = '00:00';
      els.timerText.classList.add('hidden');
      return;
    }
    els.timerText.classList.remove('hidden');
    const sec = Math.max(0, Math.floor((Date.now() - runtime.startedAt) / 1000));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    els.timerText.textContent = `${mm}:${ss}`;
  }

  function formatCaptions(captions) {
    if (Array.isArray(captions)) return captions.join('').replace(/\s+/g, ' ').trim();
    return typeof captions === 'string' ? captions.trim() : '';
  }

  function updateUI() {
    const isLive = runtime.state === 'live';
    const isConnecting = runtime.state === 'connecting';
    const isError = runtime.state === 'error';
    const dubOn = Boolean(runtime.dubbingEnabled);
    const subOn = Boolean(runtime.subtitlesEnabled);
    if (els.dubSubtitlesToggle) els.dubSubtitlesToggle.checked = subOn;

    if (els.statusPill) {
      els.statusPill.classList.remove('live', 'connecting', 'error', 'sub-live');
      if (isError) els.statusPill.classList.add('error');
      else if (isConnecting) els.statusPill.classList.add('connecting');
      else if (isLive && dubOn) els.statusPill.classList.add('live');
      else if (isLive && subOn) els.statusPill.classList.add('sub-live');
    }

    if (els.statusText) {
      if (isError) els.statusText.textContent = t('statusError');
      else if (isConnecting) els.statusText.textContent = t('statusConnecting');
      else if (isLive && dubOn) els.statusText.textContent = t('statusLive');
      else if (isLive && subOn) els.statusText.textContent = t('statusSubLive');
      else els.statusText.textContent = t('statusReady');
    }

    els.dubTabDot?.classList.toggle('on', dubOn && (isLive || isConnecting));
    els.subTabDot?.classList.toggle('cc', subOn && (isLive || isConnecting));

    if (els.toggleBtn && els.ctaLabel) {
      els.toggleBtn.classList.toggle('stop', dubOn);
      els.toggleBtn.classList.toggle('live', dubOn && isLive);
      els.ctaLabel.textContent = dubOn
        ? isConnecting
          ? t('ctaCancel')
          : t('ctaStop')
        : t('ctaStart');
    }

    if (els.toggleSubBtn && els.subCtaLabel) {
      els.toggleSubBtn.classList.toggle('stop', subOn);
      els.subCtaLabel.textContent = subOn ? t('subStop') : t('subStart');
    }

    if (els.dubSpeedVal) {
      if (state.autoSpeed) {
        const eff = Number(runtime.effectiveSpeed) || 1.0;
        els.dubSpeedVal.textContent =
          isLive && dubOn && eff > 1.04
            ? `${t('autoSpeedBtn')} ${eff.toFixed(2)}x`
            : t('autoSpeedBtn');
      } else {
        els.dubSpeedVal.textContent = `${Number(state.dubSpeed).toFixed(2)}x`;
      }
    }

    if (els.captionsCard && els.captionsBody) {
      const capText = formatCaptions(runtime.captions);
      const showCard = state.showCaptions && (isLive || Boolean(capText));
      els.captionsCard.classList.toggle('hidden', !showCard);
      if (showCard) {
        if (capText) {
          els.captionsBody.textContent = capText;
          els.captionsBody.scrollTop = els.captionsBody.scrollHeight;
        } else {
          els.captionsBody.innerHTML = `<span class="captions-placeholder">${t('waitingSpeech')}</span>`;
        }
      }
    }

    if (runtime.error) showError(runtime.error);
    else hideError();
    showInfo(runtime.notice || '');

    updateTimer();
  }

  function refreshStatus() {
    chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (res) => {
      if (chrome.runtime.lastError || !res) return;
      runtime = { ...runtime, ...res };
      updateUI();
    });
  }

  function playVoicePreview() {
    try {
      if (!previewAudioCtx) {
        previewAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (previewAudioCtx.state === 'suspended') {
        previewAudioCtx.resume().catch(() => {});
      }
      const osc = previewAudioCtx.createOscillator();
      const gain = previewAudioCtx.createGain();
      const freqMap = {
        Zephyr: 440,
        Puck: 523.25,
        Charon: 329.63,
        Kore: 493.88,
        Fenrir: 293.66,
        Aoede: 587.33,
        Leda: 466.16,
        Orus: 349.23,
      };
      osc.type = 'sine';
      osc.frequency.value = freqMap[state.voiceName] || 440;
      gain.gain.setValueAtTime(0.001, previewAudioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.15, previewAudioCtx.currentTime + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, previewAudioCtx.currentTime + 0.28);
      osc.connect(gain);
      gain.connect(previewAudioCtx.destination);
      osc.start();
      osc.stop(previewAudioCtx.currentTime + 0.3);
      if (els.previewVoiceBtn) {
        els.previewVoiceBtn.classList.add('playing');
        setTimeout(() => els.previewVoiceBtn?.classList.remove('playing'), 320);
      }
    } catch (_) {}
  }

  function addApiKeysFromInput() {
    const raw = (els.apiKeyInput?.value || '').trim();
    if (!raw) return;
    const candidates = raw
      .split(/[\s,;]+/)
      .map((k) => k.trim())
      .filter(Boolean);
    let added = false;
    for (const val of candidates) {
      if (!state.apiKeys.includes(val)) {
        state.apiKeys.push(val);
        added = true;
      }
    }
    if (added) {
      saveStorage({ apiKeys: state.apiKeys });
    }
    if (els.apiKeyInput) els.apiKeyInput.value = '';
    renderKeyList();
    updateApiSummary();
  }

  function bindEvents() {
    els.uiLangSelect?.addEventListener('change', (e) => {
      saveStorage({ uiLang: e.target.value });
      applyI18n();
    });

    els.tabDubBtn?.addEventListener('click', () => switchTab('dub'));
    els.tabSubBtn?.addEventListener('click', () => switchTab('sub'));

    els.editKeysBtn?.addEventListener('click', () => {
      els.apiCompact?.classList.add('hidden');
      els.apiExpanded?.classList.remove('hidden');
    });

    els.doneKeysBtn?.addEventListener('click', () => {
      updateApiSummary();
    });

    els.getKeyBtn?.addEventListener('click', () => {
      chrome.tabs.create({ url: 'https://aistudio.google.com/apikey' });
    });

    els.toggleKeyVisBtn?.addEventListener('click', () => {
      if (!els.apiKeyInput) return;
      els.apiKeyInput.type = els.apiKeyInput.type === 'password' ? 'text' : 'password';
    });

    els.addKeyBtn?.addEventListener('click', addApiKeysFromInput);
    els.apiKeyInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addApiKeysFromInput();
      }
    });

    const onSourceLangChange = (code) => {
      saveStorage({ sourceLangCode: code });
      if (els.sourceLang) els.sourceLang.value = code;
      if (els.subSourceLang) els.subSourceLang.value = code;
      chrome.runtime.sendMessage({
        type: 'UPDATE_SOURCE_LANG',
        sourceLangCode: code,
        sourceLangName: getLangName(els.sourceLang, code),
      });
    };

    els.sourceLang?.addEventListener('change', (e) => onSourceLangChange(e.target.value));
    els.subSourceLang?.addEventListener('change', (e) => onSourceLangChange(e.target.value));

    const onTargetLangChange = (code) => {
      saveStorage({ targetLangCode: code });
      if (els.targetLang) els.targetLang.value = code;
      if (els.subTargetLang) els.subTargetLang.value = code;
      chrome.runtime.sendMessage({
        type: 'UPDATE_TARGET_LANG',
        targetLangCode: code,
        targetLangName: getLangName(els.targetLang, code),
      });
      pushSubtitleStyle();
    };

    els.targetLang?.addEventListener('change', (e) => onTargetLangChange(e.target.value));
    els.subTargetLang?.addEventListener('change', (e) => onTargetLangChange(e.target.value));

    els.voiceName?.addEventListener('change', (e) => {
      saveStorage({ voiceName: e.target.value });
      chrome.runtime.sendMessage({ type: 'UPDATE_VOICE', voiceName: e.target.value });
    });

    els.modelName?.addEventListener('change', (e) => {
      saveStorage({ modelName: e.target.value });
      chrome.runtime.sendMessage({ type: 'UPDATE_MODEL', modelName: e.target.value });
    });

    els.previewVoiceBtn?.addEventListener('click', playVoicePreview);

    const pushMixer = () => {
      chrome.runtime.sendMessage({
        type: 'UPDATE_MIXER',
        origVolume: state.origVolume,
        dubVolume: state.dubVolume,
        dubSpeed: state.dubSpeed,
        autoSpeed: state.autoSpeed,
        autoDuck: state.autoDuck,
      });
    };

    els.origVolume?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      saveStorage({ origVolume: v });
      if (els.origVolume) els.origVolume.value = v;
      if (els.origVolumeVal) els.origVolumeVal.textContent = `${v}%`;
      pushMixer();
    });

    document.querySelectorAll('.preset-btn[data-vol]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = Number(btn.getAttribute('data-vol'));
        if (!Number.isFinite(v)) return;
        saveStorage({ origVolume: v });
        if (els.origVolume) els.origVolume.value = v;
        if (els.origVolumeVal) els.origVolumeVal.textContent = `${v}%`;
        pushMixer();
      });
    });

    els.dubVolume?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      saveStorage({ dubVolume: v });
      if (els.dubVolumeVal) els.dubVolumeVal.textContent = `${v}%`;
      pushMixer();
    });

    els.dubSpeed?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      saveStorage({ dubSpeed: v, autoSpeed: false });
      els.autoSpeedBtn?.classList.remove('active');
      if (els.dubSpeedVal) els.dubSpeedVal.textContent = `${v.toFixed(2)}x`;
      pushMixer();
    });

    document.querySelectorAll('.preset-btn[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = Number(btn.getAttribute('data-speed'));
        if (!Number.isFinite(v)) return;
        saveStorage({ dubSpeed: v, autoSpeed: false });
        els.autoSpeedBtn?.classList.remove('active');
        if (els.dubSpeed) els.dubSpeed.value = v;
        if (els.dubSpeedVal) els.dubSpeedVal.textContent = `${v.toFixed(2)}x`;
        pushMixer();
      });
    });

    els.autoSpeedBtn?.addEventListener('click', () => {
      const next = !state.autoSpeed;
      saveStorage({ autoSpeed: next });
      els.autoSpeedBtn?.classList.toggle('active', next);
      if (els.dubSpeedVal) {
        els.dubSpeedVal.textContent = next ? t('autoSpeedBtn') : `${Number(state.dubSpeed).toFixed(2)}x`;
      }
      pushMixer();
    });

    els.autoDuck?.addEventListener('change', (e) => {
      saveStorage({ autoDuck: e.target.checked });
      pushMixer();
    });

    els.showCaptions?.addEventListener('change', (e) => {
      saveStorage({ showCaptions: e.target.checked });
      chrome.runtime.sendMessage({ type: 'UPDATE_CAPTIONS', showCaptions: e.target.checked });
      updateUI();
    });

    els.copyCaptionsBtn?.addEventListener('click', () => {
      const txt = formatCaptions(runtime.captions);
      if (txt) {
        navigator.clipboard?.writeText(txt);
        els.copyCaptionsBtn.textContent = t('copied');
        setTimeout(() => {
          if (els.copyCaptionsBtn) els.copyCaptionsBtn.textContent = t('copy');
        }, 1200);
      }
    });

    els.toggleBtn?.addEventListener('click', () => {
      sendModeUpdate(!runtime.dubbingEnabled, runtime.subtitlesEnabled);
    });

    els.toggleSubBtn?.addEventListener('click', () => {
      sendModeUpdate(runtime.dubbingEnabled, !runtime.subtitlesEnabled);
    });

    els.dubSubtitlesToggle?.addEventListener('change', (e) => {
      sendModeUpdate(runtime.dubbingEnabled, Boolean(e.target.checked));
    });

    els.subFontFamily?.addEventListener('change', (e) => {
      saveStorage({ subFontFamily: e.target.value });
      pushSubtitleStyle();
    });

    els.subFontSize?.addEventListener('input', (e) => {
      saveStorage({ subFontSize: Number(e.target.value) });
      pushSubtitleStyle();
    });

    els.subBgOpacity?.addEventListener('input', (e) => {
      saveStorage({ subBgOpacity: Number(e.target.value) });
      pushSubtitleStyle();
    });

    document.querySelectorAll('.swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        const c = sw.getAttribute('data-color');
        if (!c) return;
        saveStorage({ subTextColor: c });
        pushSubtitleStyle();
      });
    });

    els.subColorPicker?.addEventListener('input', (e) => {
      saveStorage({ subTextColor: e.target.value });
      pushSubtitleStyle();
    });

    document.querySelectorAll('.bg-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        const c = sw.getAttribute('data-bg');
        if (!c) return;
        saveStorage({ subBgColor: c });
        pushSubtitleStyle();
      });
    });

    els.subBgColorPicker?.addEventListener('input', (e) => {
      saveStorage({ subBgColor: e.target.value });
      pushSubtitleStyle();
    });

    els.posBottomBtn?.addEventListener('click', () => {
      saveStorage({ subPosition: 'bottom' });
      pushSubtitleStyle();
    });

    els.posTopBtn?.addEventListener('click', () => {
      saveStorage({ subPosition: 'top' });
      pushSubtitleStyle();
    });

    els.resetSubPosBtn?.addEventListener('click', () => {
      chrome.runtime.sendMessage({
        type: 'UPDATE_SUBTITLE_STYLE',
        style: { ...buildSubtitleStyle(), resetPosition: true },
      });
    });

    els.dualSubtitles?.addEventListener('change', (e) => {
      saveStorage({ dualSubtitles: e.target.checked });
      pushSubtitleStyle();
      if (runtime.subtitlesEnabled) {
        sendModeUpdate(runtime.dubbingEnabled, true);
      }
    });

    els.subOutline?.addEventListener('change', (e) => {
      saveStorage({ subOutline: e.target.checked });
      pushSubtitleStyle();
    });

    els.subDisplayMode?.addEventListener('change', (e) => {
      saveStorage({ subDisplayMode: e.target.value });
      pushSubtitleStyle();
    });

    els.subAlign?.addEventListener('change', (e) => {
      saveStorage({ subAlign: e.target.value });
      pushSubtitleStyle();
    });

    els.sub2FontFamily?.addEventListener('change', (e) => {
      saveStorage({ sub2FontFamily: e.target.value });
      pushSubtitleStyle();
    });

    els.sub2FontSize?.addEventListener('input', (e) => {
      saveStorage({ sub2FontSize: Number(e.target.value) });
      pushSubtitleStyle();
    });

    document.querySelectorAll('.sub2-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        const c = sw.getAttribute('data-sub2-color');
        if (!c) return;
        saveStorage({ sub2TextColor: c });
        pushSubtitleStyle();
      });
    });

    els.sub2ColorPicker?.addEventListener('input', (e) => {
      saveStorage({ sub2TextColor: e.target.value });
      pushSubtitleStyle();
    });

    els.orderSourceTopBtn?.addEventListener('click', () => {
      saveStorage({ sub2Order: 'source-top' });
      pushSubtitleStyle();
    });

    els.orderTransTopBtn?.addEventListener('click', () => {
      saveStorage({ sub2Order: 'trans-top' });
      pushSubtitleStyle();
    });

    els.sub2Opacity?.addEventListener('input', (e) => {
      saveStorage({ sub2Opacity: Number(e.target.value) });
      pushSubtitleStyle();
    });

    els.donateBtn?.addEventListener('click', () => els.donateModal?.classList.remove('hidden'));
    els.closeDonateBtn?.addEventListener('click', () => els.donateModal?.classList.add('hidden'));
    els.donateModal?.addEventListener('click', (e) => {
      if (e.target === els.donateModal) els.donateModal.classList.add('hidden');
    });
    els.copyWalletBtn?.addEventListener('click', () => {
      const addr = els.walletAddress?.textContent?.trim();
      if (addr) {
        navigator.clipboard?.writeText(addr);
        els.copyWalletBtn.textContent = t('copied');
        setTimeout(() => {
          if (els.copyWalletBtn) els.copyWalletBtn.textContent = t('copy');
        }, 1200);
      }
    });
  }

  function init() {
    syncSelectOptions();
    chrome.storage.local.get(Object.keys(state), (stored) => {
      Object.assign(state, stored);

      if (els.uiLangSelect) els.uiLangSelect.value = state.uiLang;
      if (els.sourceLang) els.sourceLang.value = state.sourceLangCode;
      if (els.subSourceLang) els.subSourceLang.value = state.sourceLangCode;
      if (els.targetLang) els.targetLang.value = state.targetLangCode;
      if (els.subTargetLang) els.subTargetLang.value = state.targetLangCode;
      if (els.voiceName) els.voiceName.value = state.voiceName;
      if (els.modelName) els.modelName.value = state.modelName;

      if (els.origVolume) els.origVolume.value = state.origVolume;
      if (els.origVolumeVal) els.origVolumeVal.textContent = `${state.origVolume}%`;
      if (els.dubVolume) els.dubVolume.value = state.dubVolume;
      if (els.dubVolumeVal) els.dubVolumeVal.textContent = `${state.dubVolume}%`;
      if (els.dubSpeed) els.dubSpeed.value = state.dubSpeed;
      if (els.dubSpeedVal) {
        els.dubSpeedVal.textContent = state.autoSpeed
          ? 'Auto'
          : `${Number(state.dubSpeed).toFixed(2)}x`;
      }
      els.autoSpeedBtn?.classList.toggle('active', Boolean(state.autoSpeed));
      if (els.autoDuck) els.autoDuck.checked = Boolean(state.autoDuck);
      if (els.showCaptions) els.showCaptions.checked = Boolean(state.showCaptions);

      if (els.subFontFamily) els.subFontFamily.value = state.subFontFamily || 'default';
      if (els.subFontSize) els.subFontSize.value = state.subFontSize;
      if (els.subBgOpacity) els.subBgOpacity.value = state.subBgOpacity;
      if (els.subBgColorPicker) els.subBgColorPicker.value = state.subBgColor || '#080c18';
      if (els.dualSubtitles) els.dualSubtitles.checked = Boolean(state.dualSubtitles);
      if (els.subOutline) els.subOutline.checked = state.subOutline !== false;
      if (els.subDisplayMode) els.subDisplayMode.value = state.subDisplayMode || 'rolling';
      if (els.subAlign) els.subAlign.value = state.subAlign || 'start';
      if (els.sub2FontFamily) els.sub2FontFamily.value = state.sub2FontFamily || 'inherit';
      if (els.sub2FontSize) els.sub2FontSize.value = state.sub2FontSize;
      if (els.sub2ColorPicker) els.sub2ColorPicker.value = state.sub2TextColor || '#e2e8f0';
      if (els.sub2Opacity) els.sub2Opacity.value = state.sub2Opacity;

      switchTab(state.activeTab);
      renderKeyList();
      applyI18n();
      bindEvents();
      refreshStatus();
      timerInterval = setInterval(updateTimer, 1000);
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'STATUS_UPDATE') {
        const patch = msg.status || msg;
        runtime = { ...runtime, ...patch };
        renderKeyList();
        updateApiSummary(true);
        updateUI();
      } else if (msg.type === 'CAPTIONS_UPDATE') {
        runtime.captions = msg.captions;
        updateUI();
      } else if (msg.type === 'SPEED_UPDATE') {
        if (typeof msg.effectiveSpeed === 'number') {
          runtime.effectiveSpeed = msg.effectiveSpeed;
          updateUI();
        }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
