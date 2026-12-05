// popup.js — DubAiEx v1.4.0 Popup Controller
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
    subFontSize: $('subFontSize'),
    subFontSizeVal: $('subFontSizeVal'),
    subBgOpacity: $('subBgOpacity'),
    subBgOpacityVal: $('subBgOpacityVal'),
    subColorPicker: $('subColorPicker'),
    posBottomBtn: $('posBottomBtn'),
    posTopBtn: $('posTopBtn'),
    dualSubtitles: $('dualSubtitles'),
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
    origVolume: 20,
    dubVolume: 100,
    dubSpeed: 1.0,
    autoSpeed: true,
    autoDuck: true,
    showCaptions: false,
    subFontSize: 22,
    subBgOpacity: 75,
    subTextColor: '#ffffff',
    subPosition: 'bottom',
    dualSubtitles: false,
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

  function buildSubtitleStyle() {
    return {
      fontSize: state.subFontSize,
      textColor: state.subTextColor,
      bgOpacity: state.subBgOpacity,
      position: state.subPosition,
      dualSubtitles: state.dualSubtitles,
      targetLangCode: state.targetLangCode,
      sourceLangCode: state.sourceLangCode,
    };
  }

  async function getActiveTabId() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id;
  }

  async function sendModeUpdate(dubbingEnabled, subtitlesEnabled) {
    if (!state.apiKeys.length && (dubbingEnabled || subtitlesEnabled)) {
      els.apiExpanded?.classList.remove('hidden');
      els.apiCompact?.classList.add('hidden');
      showError(t('errNoKey') || 'Please add at least one Gemini API key.');
      return;
    }
    hideError();
    const tabId = await getActiveTabId();
    if (!tabId) {
      showError('No active tab found.');
      return;
    }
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

  function updateApiSummary() {
    const count = state.apiKeys.length;
    if (els.apiSummaryText) {
      els.apiSummaryText.textContent =
        count > 0
          ? `${count} ${count === 1 ? 'API Key' : 'API Keys'} Ready`
          : t('noKeysAdded') || 'No API keys added';
    }
    if (count === 0) {
      els.apiCompact?.classList.add('hidden');
      els.apiExpanded?.classList.remove('hidden');
    } else {
      els.apiCompact?.classList.remove('hidden');
      els.apiExpanded?.classList.add('hidden');
    }
  }

  function renderKeyList() {
    if (!els.keyList) return;
    els.keyList.innerHTML = '';
    state.apiKeys.forEach((key, idx) => {
      const row = document.createElement('div');
      row.className = 'key-item' + (idx === runtime.activeKeyIndex ? ' active' : '');

      const label = document.createElement('span');
      label.className = 'key-mask';
      const masked = key.length > 10 ? `${key.slice(0, 6)}...${key.slice(-4)}` : '••••••';
      label.textContent = `#${idx + 1} ${masked}`;

      const delBtn = document.createElement('button');
      delBtn.className = 'icon-btn small';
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

      row.appendChild(label);
      row.appendChild(delBtn);
      els.keyList.appendChild(row);
    });
  }

  function updateSubtitlePreview() {
    if (!els.subPreviewBox) return;
    const alpha = Math.max(0, Math.min(1, state.subBgOpacity / 100));
    els.subPreviewBox.style.fontSize = `${Math.round(state.subFontSize * 0.72)}px`;
    els.subPreviewBox.style.color = state.subTextColor;
    els.subPreviewBox.style.background = `rgba(0, 0, 0, ${alpha.toFixed(2)})`;
    els.subPreviewBox.textContent = state.dualSubtitles
      ? `Original text...\n${t('subSample') || 'Live translated subtitle preview'}`
      : t('subSample') || 'Live translated subtitle preview';

    if (els.subPreviewStage) {
      els.subPreviewStage.style.alignItems =
        state.subPosition === 'top' ? 'flex-start' : 'flex-end';
    }
    if (els.subFontSizeVal) els.subFontSizeVal.textContent = `${state.subFontSize}px`;
    if (els.subBgOpacityVal) els.subBgOpacityVal.textContent = `${state.subBgOpacity}%`;

    document.querySelectorAll('.swatch').forEach((sw) => {
      const c = sw.getAttribute('data-color');
      sw.classList.toggle('active', c && c.toLowerCase() === state.subTextColor.toLowerCase());
    });
    if (els.subColorPicker) els.subColorPicker.value = state.subTextColor;

    els.posBottomBtn?.classList.toggle('active', state.subPosition === 'bottom');
    els.posTopBtn?.classList.toggle('active', state.subPosition === 'top');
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
      return;
    }
    const sec = Math.max(0, Math.floor((Date.now() - runtime.startedAt) / 1000));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    els.timerText.textContent = `${mm}:${ss}`;
  }

  function updateUI() {
    const isLive = runtime.state === 'live';
    const isConnecting = runtime.state === 'connecting';
    const isError = runtime.state === 'error';
    const dubOn = Boolean(runtime.dubbingEnabled);
    const subOn = Boolean(runtime.subtitlesEnabled);

    if (els.statusPill) {
      els.statusPill.classList.remove('live', 'connecting', 'error', 'sub-live');
      if (isError) els.statusPill.classList.add('error');
      else if (isConnecting) els.statusPill.classList.add('connecting');
      else if (isLive && dubOn) els.statusPill.classList.add('live');
      else if (isLive && subOn) els.statusPill.classList.add('sub-live');
    }

    if (els.statusText) {
      if (isError) els.statusText.textContent = t('statusError') || 'Error';
      else if (isConnecting) els.statusText.textContent = t('statusConnecting') || 'Connecting...';
      else if (isLive && dubOn) els.statusText.textContent = t('statusLive') || 'Live';
      else if (isLive && subOn) els.statusText.textContent = t('statusSubLive') || 'CC Live';
      else els.statusText.textContent = t('statusIdle') || 'Ready';
    }

    els.dubTabDot?.classList.toggle('active', dubOn && (isLive || isConnecting));
    els.subTabDot?.classList.toggle('active', subOn && (isLive || isConnecting));

    if (els.toggleBtn && els.ctaLabel) {
      els.toggleBtn.classList.toggle('stop', dubOn);
      els.waveBars?.classList.toggle('active', dubOn && isLive);
      els.ctaLabel.textContent = dubOn
        ? t('stopBtn') || 'Stop Dubbing'
        : t('startBtn') || 'Start Live Dubbing';
    }

    if (els.toggleSubBtn && els.subCtaLabel) {
      els.toggleSubBtn.classList.toggle('stop', subOn);
      els.subCtaLabel.textContent = subOn
        ? t('subStop') || 'Stop Live Subtitles'
        : t('subStart') || 'Start Live Subtitles';
    }

    if (els.captionsCard && els.captionsBody) {
      const showCard = state.showCaptions && (isLive || Boolean(runtime.captions));
      els.captionsCard.classList.toggle('hidden', !showCard);
      if (showCard) {
        els.captionsBody.textContent = runtime.captions || '...';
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
      const osc = previewAudioCtx.createOscillator();
      const gain = previewAudioCtx.createGain();
      const freqMap = {
        Zephyr: 440,
        Puck: 523.25,
        Charon: 329.63,
        Kore: 493.88,
        Fenrir: 293.66,
        Aoede: 587.33,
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
    } catch (_) {}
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

    els.addKeyBtn?.addEventListener('click', () => {
      const val = (els.apiKeyInput?.value || '').trim();
      if (!val) return;
      if (!state.apiKeys.includes(val)) {
        state.apiKeys.push(val);
        saveStorage({ apiKeys: state.apiKeys });
      }
      if (els.apiKeyInput) els.apiKeyInput.value = '';
      renderKeyList();
      updateApiSummary();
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
      if (els.origVolumeVal) els.origVolumeVal.textContent = `${v}%`;
      pushMixer();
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

    els.autoSpeedBtn?.addEventListener('click', () => {
      const next = !state.autoSpeed;
      saveStorage({ autoSpeed: next });
      els.autoSpeedBtn?.classList.toggle('active', next);
      if (els.dubSpeedVal) {
        els.dubSpeedVal.textContent = next ? 'Auto' : `${Number(state.dubSpeed).toFixed(2)}x`;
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
      if (runtime.captions) navigator.clipboard?.writeText(runtime.captions);
    });

    els.toggleBtn?.addEventListener('click', () => {
      sendModeUpdate(!runtime.dubbingEnabled, runtime.subtitlesEnabled);
    });

    els.toggleSubBtn?.addEventListener('click', () => {
      sendModeUpdate(runtime.dubbingEnabled, !runtime.subtitlesEnabled);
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

    els.posBottomBtn?.addEventListener('click', () => {
      saveStorage({ subPosition: 'bottom' });
      pushSubtitleStyle();
    });

    els.posTopBtn?.addEventListener('click', () => {
      saveStorage({ subPosition: 'top' });
      pushSubtitleStyle();
    });

    els.dualSubtitles?.addEventListener('change', (e) => {
      saveStorage({ dualSubtitles: e.target.checked });
      pushSubtitleStyle();
      if (runtime.subtitlesEnabled) {
        sendModeUpdate(runtime.dubbingEnabled, true);
      }
    });

    els.donateBtn?.addEventListener('click', () => els.donateModal?.classList.remove('hidden'));
    els.closeDonateBtn?.addEventListener('click', () => els.donateModal?.classList.add('hidden'));
    els.copyWalletBtn?.addEventListener('click', () => {
      const addr = els.walletAddress?.textContent?.trim();
      if (addr) navigator.clipboard?.writeText(addr);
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

      if (els.subFontSize) els.subFontSize.value = state.subFontSize;
      if (els.subBgOpacity) els.subBgOpacity.value = state.subBgOpacity;
      if (els.dualSubtitles) els.dualSubtitles.checked = Boolean(state.dualSubtitles);

      switchTab(state.activeTab);
      renderKeyList();
      applyI18n();
      bindEvents();
      refreshStatus();
      timerInterval = setInterval(updateTimer, 1000);
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === 'STATUS_UPDATE' && msg.status) {
        runtime = { ...runtime, ...msg.status };
        updateUI();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
