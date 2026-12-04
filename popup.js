const PREVIEW_WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const PREVIEW_MODEL = 'models/gemini-2.5-flash-native-audio-preview-12-2025';

const uiLangSelect = document.getElementById('uiLangSelect');
const apiKeyInput = document.getElementById('apiKeyInput');
const addKeyBtn = document.getElementById('addKeyBtn');
const toggleKeyVisBtn = document.getElementById('toggleKeyVisBtn');
const keyListEl = document.getElementById('keyList');
const apiCompactEl = document.getElementById('apiCompact');
const apiExpandedEl = document.getElementById('apiExpanded');
const apiSummaryText = document.getElementById('apiSummaryText');
const editKeysBtn = document.getElementById('editKeysBtn');
const doneKeysBtn = document.getElementById('doneKeysBtn');
const getKeyBtn = document.getElementById('getKeyBtn');

const targetLangEl = document.getElementById('targetLang');
const voiceNameEl = document.getElementById('voiceName');
const previewVoiceBtn = document.getElementById('previewVoiceBtn');

const origVolumeEl = document.getElementById('origVolume');
const origVolumeValEl = document.getElementById('origVolumeVal');
const dubVolumeEl = document.getElementById('dubVolume');
const dubVolumeValEl = document.getElementById('dubVolumeVal');
const dubSpeedEl = document.getElementById('dubSpeed');
const dubSpeedValEl = document.getElementById('dubSpeedVal');
const autoSpeedBtn = document.getElementById('autoSpeedBtn');
const autoDuckEl = document.getElementById('autoDuck');
const showCaptionsEl = document.getElementById('showCaptions');

const captionsCard = document.getElementById('captionsCard');
const captionsBody = document.getElementById('captionsBody');
const copyCaptionsBtn = document.getElementById('copyCaptionsBtn');

const statusPill = document.getElementById('statusPill');
const statusText = document.getElementById('statusText');
const timerText = document.getElementById('timerText');
const toggleBtn = document.getElementById('toggleBtn');
const ctaLabel = document.getElementById('ctaLabel');
const infoBox = document.getElementById('infoBox');
const errorBox = document.getElementById('errorBox');

const donateBtn = document.getElementById('donateBtn');
const donateModal = document.getElementById('donateModal');
const closeDonateBtn = document.getElementById('closeDonateBtn');
const copyWalletBtn = document.getElementById('copyWalletBtn');
const walletAddressEl = document.getElementById('walletAddress');

let uiLang = 'en';
let t = getTranslator('en');
let apiKeys = [];
let activeKeyIndex = 0;
let isDubbing = false;
let autoSpeed = true;
let liveEffectiveSpeed = 1.0;
let currentState = 'idle';
let sessionStartedAt = null;
let timerInterval = null;
let latestCaptions = [];
let noticeTimeout = null;

// Voice preview state
const voicePreviewCache = new Map();
let previewSocket = null;
let previewAudioCtx = null;
let previewSource = null;
let isPreviewBusy = false;

const VALID_LANGS = new Set(Array.from(targetLangEl.options).map((o) => o.value));
const VALID_VOICES = new Set(Array.from(voiceNameEl.options).map((o) => o.value));
const VALID_UI_LANGS = new Set(Object.keys(I18N_MESSAGES));

function applyUiLanguage(lang) {
  uiLang = VALID_UI_LANGS.has(lang) ? lang : 'en';
  t = getTranslator(uiLang);
  uiLangSelect.value = uiLang;
  document.documentElement.lang = uiLang;
  document.documentElement.dir = RTL_UI_LANGS.has(uiLang) ? 'rtl' : 'ltr';

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.placeholder = t(key);
  });

  renderKeyList();
  updateKeySummary();
  renderSpeedUI();
  refreshStatusLabels();
}

function refreshStatusLabels() {
  if (currentState === 'live') {
    statusText.textContent = t('statusLive');
    ctaLabel.textContent = t('ctaStop');
  } else if (currentState === 'connecting') {
    statusText.textContent = t('statusConnecting');
    ctaLabel.textContent = t('ctaCancel');
  } else if (currentState === 'error') {
    statusText.textContent = t('statusError');
    ctaLabel.textContent = t('ctaStart');
  } else {
    statusText.textContent = t('statusReady');
    ctaLabel.textContent = t('ctaStart');
  }
}

function showTemporaryNotice(text, durationMs = 3500) {
  if (noticeTimeout) {
    clearTimeout(noticeTimeout);
    noticeTimeout = null;
  }
  if (!text) {
    infoBox.classList.add('hidden');
    return;
  }
  infoBox.textContent = text;
  infoBox.classList.remove('hidden');
  if (durationMs > 0) {
    noticeTimeout = setTimeout(() => {
      noticeTimeout = null;
      infoBox.classList.add('hidden');
    }, durationMs);
  }
}

function maskKey(key) {
  if (key.length <= 12) return `${key.slice(0, 4)}••••`;
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

function normalizeActiveIndex() {
  if (apiKeys.length === 0) {
    activeKeyIndex = 0;
  } else if (activeKeyIndex < 0 || activeKeyIndex >= apiKeys.length) {
    activeKeyIndex = 0;
  }
}

function renderKeyList() {
  normalizeActiveIndex();
  keyListEl.innerHTML = '';

  apiKeys.forEach((key, idx) => {
    const row = document.createElement('div');
    row.className = `key-item${idx === activeKeyIndex ? ' active' : ''}`;

    const left = document.createElement('div');
    left.className = 'key-item-left';

    const num = document.createElement('span');
    num.className = 'key-index';
    num.textContent = `#${idx + 1}`;

    const mask = document.createElement('span');
    mask.className = 'key-mask';
    mask.textContent = maskKey(key);

    left.append(num, mask);

    if (idx === activeKeyIndex) {
      const badge = document.createElement('span');
      badge.className = 'active-tag';
      badge.textContent = t('activeTag');
      left.append(badge);
    }

    const actions = document.createElement('div');
    actions.className = 'key-item-actions';

    if (idx !== activeKeyIndex) {
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'key-use-btn';
      useBtn.textContent = t('useKey');
      useBtn.addEventListener('click', () => {
        activeKeyIndex = idx;
        saveSettings();
        renderKeyList();
        updateKeySummary();
      });
      actions.append(useBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'key-del-btn';
    delBtn.title = 'Remove';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', () => {
      apiKeys.splice(idx, 1);
      if (activeKeyIndex >= apiKeys.length) {
        activeKeyIndex = 0;
      }
      saveSettings();
      renderKeyList();
      updateKeySummary();
      if (apiKeys.length === 0) {
        setKeyMode(false);
      }
    });

    actions.append(delBtn);
    row.append(left, actions);
    keyListEl.append(row);
  });
}

function updateKeySummary() {
  normalizeActiveIndex();
  if (apiKeys.length === 1) {
    apiSummaryText.textContent = t('oneKeyReady');
  } else if (apiKeys.length > 1) {
    apiSummaryText.textContent = t('multiKeyReady', {
      count: apiKeys.length,
      idx: activeKeyIndex + 1,
    });
  }
}

function setKeyMode(compact) {
  updateKeySummary();
  if (compact && apiKeys.length > 0) {
    apiCompactEl.classList.remove('hidden');
    apiExpandedEl.classList.add('hidden');
  } else {
    apiCompactEl.classList.add('hidden');
    apiExpandedEl.classList.remove('hidden');
    if (apiKeys.length > 0) {
      doneKeysBtn.classList.remove('hidden');
    } else {
      doneKeysBtn.classList.add('hidden');
    }
  }
}

function addKeysFromInput() {
  const raw = apiKeyInput.value.trim();
  if (!raw) return false;
  const parts = raw
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter(Boolean);
  let added = 0;
  for (const k of parts) {
    if (!apiKeys.includes(k)) {
      apiKeys.push(k);
      added += 1;
    }
  }
  apiKeyInput.value = '';
  if (added > 0) {
    saveSettings();
    renderKeyList();
    updateKeySummary();
    doneKeysBtn.classList.remove('hidden');
  }
  return added > 0;
}

function detectDefaultUiLang() {
  try {
    const raw = (chrome.i18n?.getUILanguage?.() || navigator.language || 'en').toLowerCase();
    const base = raw.split('-')[0];
    return VALID_UI_LANGS.has(base) ? base : 'en';
  } catch {
    return 'en';
  }
}

chrome.storage.local.get(
  [
    'uiLang',
    'apiKey',
    'apiKeys',
    'activeKeyIndex',
    'targetLang',
    'voiceName',
    'origVolume',
    'dubVolume',
    'dubSpeed',
    'autoSpeed',
    'autoDuck',
    'showCaptions',
  ],
  (res) => {
    applyUiLanguage(res.uiLang || detectDefaultUiLang());

    if (Array.isArray(res.apiKeys) && res.apiKeys.length > 0) {
      apiKeys = res.apiKeys.filter((k) => typeof k === 'string' && k.trim());
    } else if (typeof res.apiKey === 'string' && res.apiKey.trim()) {
      apiKeys = [res.apiKey.trim()];
      chrome.storage.local.set({ apiKeys, activeKeyIndex: 0 });
    }
    if (typeof res.activeKeyIndex === 'number') {
      activeKeyIndex = res.activeKeyIndex;
    }
    renderKeyList();
    setKeyMode(apiKeys.length > 0);

    if (res.targetLang && VALID_LANGS.has(res.targetLang)) {
      targetLangEl.value = res.targetLang;
    }
    if (res.voiceName !== undefined && VALID_VOICES.has(res.voiceName)) {
      voiceNameEl.value = res.voiceName;
    }
    if (res.origVolume !== undefined) {
      origVolumeEl.value = res.origVolume;
      origVolumeValEl.textContent = `${res.origVolume}%`;
    }
    if (res.dubVolume !== undefined) {
      dubVolumeEl.value = res.dubVolume;
      dubVolumeValEl.textContent = `${res.dubVolume}%`;
    }
    if (res.dubSpeed !== undefined) {
      const spd = Math.max(1, Math.min(3, Number(res.dubSpeed) || 1));
      dubSpeedEl.value = spd;
    }
    if (res.autoSpeed !== undefined) {
      autoSpeed = Boolean(res.autoSpeed);
    }
    renderSpeedUI();
    if (res.autoDuck !== undefined) {
      autoDuckEl.checked = Boolean(res.autoDuck);
    }
    if (res.showCaptions !== undefined) {
      showCaptionsEl.checked = Boolean(res.showCaptions);
    }
    syncCaptionsVisibility();
  }
);

function saveSettings() {
  normalizeActiveIndex();
  chrome.storage.local.set({
    uiLang,
    apiKeys,
    activeKeyIndex,
    targetLang: targetLangEl.value,
    voiceName: voiceNameEl.value,
    origVolume: Number(origVolumeEl.value),
    dubVolume: Number(dubVolumeEl.value),
    dubSpeed: Number(dubSpeedEl.value),
    autoSpeed,
    autoDuck: autoDuckEl.checked,
    showCaptions: showCaptionsEl.checked,
  });
}

function formatSpeedNum(val) {
  return `${Number(val).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}x`;
}

function renderSpeedUI() {
  if (autoSpeed) {
    autoSpeedBtn.classList.add('active');
    document.querySelectorAll('.preset-btn[data-speed]').forEach((b) => b.classList.remove('active'));
    if (currentState === 'live' && liveEffectiveSpeed > 1.02) {
      dubSpeedValEl.textContent = `${t('autoSpeedBtn')} ${formatSpeedNum(liveEffectiveSpeed)}`;
    } else {
      dubSpeedValEl.textContent = t('autoSpeedBtn');
    }
  } else {
    autoSpeedBtn.classList.remove('active');
    const cur = Number(dubSpeedEl.value);
    dubSpeedValEl.textContent = formatSpeedNum(cur);
    document.querySelectorAll('.preset-btn[data-speed]').forEach((b) => {
      b.classList.toggle('active', Math.abs(Number(b.dataset.speed) - cur) < 0.01);
    });
  }
}

function sendMixerUpdate() {
  chrome.runtime.sendMessage({
    type: 'UPDATE_MIXER',
    origVolume: Number(origVolumeEl.value) / 100,
    dubVolume: Number(dubVolumeEl.value) / 100,
    autoDuck: autoDuckEl.checked,
    autoSpeed,
    dubSpeed: Number(dubSpeedEl.value),
  });
}

function syncCaptionsVisibility() {
  if (showCaptionsEl.checked && (currentState === 'live' || latestCaptions.length > 0)) {
    captionsCard.classList.remove('hidden');
  } else {
    captionsCard.classList.add('hidden');
  }
}

function renderCaptions(lines) {
  latestCaptions = Array.isArray(lines) ? lines : [];
  syncCaptionsVisibility();
  if (latestCaptions.length === 0) {
    captionsBody.innerHTML = `<span class="captions-placeholder">${t('waitingSpeech')}</span>`;
    return;
  }
  captionsBody.textContent = latestCaptions.join(' ');
  captionsBody.scrollTop = captionsBody.scrollHeight;
}

function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function updateTimer() {
  if (currentState === 'live' && sessionStartedAt) {
    timerText.textContent = formatDuration(Date.now() - sessionStartedAt);
    timerText.classList.remove('hidden');
  } else {
    timerText.classList.add('hidden');
  }
}

function updateUI(state, errorMsg = '', startedAt = null, captions = null, notice = '', keyIdx = null) {
  currentState = state;
  statusPill.className = 'status-pill';
  toggleBtn.className = 'cta-btn';
  errorBox.classList.add('hidden');

  if (typeof keyIdx === 'number' && keyIdx >= 0 && keyIdx < apiKeys.length) {
    activeKeyIndex = keyIdx;
    renderKeyList();
    updateKeySummary();
  }

  if (notice) {
    showTemporaryNotice(notice, 0);
  }

  if (state === 'live') {
    isDubbing = true;
    sessionStartedAt = startedAt || sessionStartedAt || Date.now();
    statusPill.classList.add('live');
    toggleBtn.classList.add('stop', 'live');
    setKeyMode(true);
    if (!timerInterval) {
      timerInterval = setInterval(updateTimer, 1000);
    }
    updateTimer();
  } else if (state === 'connecting') {
    isDubbing = true;
    sessionStartedAt = null;
    statusPill.classList.add('connecting');
    toggleBtn.classList.add('stop');
    updateTimer();
  } else if (state === 'error') {
    isDubbing = false;
    liveEffectiveSpeed = 1.0;
    sessionStartedAt = null;
    statusPill.classList.add('error');
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    updateTimer();
    if (errorMsg) {
      errorBox.textContent = errorMsg;
      errorBox.classList.remove('hidden');
    }
  } else {
    isDubbing = false;
    liveEffectiveSpeed = 1.0;
    sessionStartedAt = null;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    updateTimer();
  }

  refreshStatusLabels();
  renderSpeedUI();

  if (captions !== null) {
    renderCaptions(captions);
  } else {
    syncCaptionsVisibility();
  }
}

// Voice Preview Player
function stopVoicePreview() {
  isPreviewBusy = false;
  previewVoiceBtn.classList.remove('loading', 'playing');
  if (previewSocket) {
    try {
      previewSocket.close(1000);
    } catch {}
    previewSocket = null;
  }
  if (previewSource) {
    try {
      previewSource.stop();
    } catch {}
    previewSource = null;
  }
}

function decodeBase64Pcm(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

async function playPreviewInt16(int16) {
  if (!int16 || int16.length === 0) return;
  if (!previewAudioCtx) {
    previewAudioCtx = new AudioContext({ sampleRate: 24000 });
  }
  if (previewAudioCtx.state === 'suspended') {
    await previewAudioCtx.resume();
  }

  const buf = previewAudioCtx.createBuffer(1, int16.length, 24000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < int16.length; i++) {
    ch[i] = int16[i] / 32768.0;
  }

  const src = previewAudioCtx.createBufferSource();
  src.buffer = buf;
  src.connect(previewAudioCtx.destination);
  previewSource = src;
  previewVoiceBtn.classList.remove('loading');
  previewVoiceBtn.classList.add('playing');

  src.onended = () => {
    if (previewSource === src) {
      previewSource = null;
      previewVoiceBtn.classList.remove('playing');
      isPreviewBusy = false;
    }
  };
  src.start();
}

function fetchAndPlayPreview(voiceName, apiKey) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalSamples = 0;
    let settled = false;

    const url = new URL(PREVIEW_WS_URL);
    url.searchParams.set('key', apiKey);
    const sock = new WebSocket(url.toString());
    previewSocket = sock;

    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          sock.close(1000);
        } catch {}
        if (totalSamples > 0) {
          resolve(mergeInt16(chunks, totalSamples));
        } else {
          reject(new Error('timeout'));
        }
      }
    }, 6000);

    function mergeInt16(arr, total) {
      const merged = new Int16Array(total);
      let off = 0;
      for (const c of arr) {
        merged.set(c, off);
        off += c.length;
      }
      return merged;
    }

    sock.addEventListener('open', () => {
      sock.send(
        JSON.stringify({
          setup: {
            model: PREVIEW_MODEL,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
            systemInstruction: {
              parts: [{ text: 'Speak the exact phrase aloud naturally and briefly.' }],
            },
          },
        })
      );
    });

    sock.addEventListener('message', async (ev) => {
      try {
        let raw = ev.data;
        if (typeof Blob !== 'undefined' && raw instanceof Blob) raw = await raw.text();
        const msg = JSON.parse(raw);

        if (msg.error?.message) {
          clearTimeout(timeoutId);
          settled = true;
          sock.close(1000);
          reject(new Error(msg.error.message));
          return;
        }

        if (msg.setupComplete || msg.setup_complete) {
          sock.send(
            JSON.stringify({
              clientContent: {
                turns: [
                  {
                    role: 'user',
                    parts: [{ text: `Say: Hi, I am ${voiceName}, ready to dub!` }],
                  },
                ],
                turnComplete: true,
              },
            })
          );
          return;
        }

        const sc = msg.serverContent ?? msg.server_content;
        const parts = sc?.modelTurn?.parts ?? sc?.model_turn?.parts ?? [];
        for (const p of parts) {
          const inline = p.inlineData ?? p.inline_data;
          if (!inline?.data) continue;
          const pcm = decodeBase64Pcm(inline.data);
          chunks.push(pcm);
          totalSamples += pcm.length;
        }

        if (sc?.turnComplete || sc?.turn_complete || totalSamples >= 24000 * 3) {
          clearTimeout(timeoutId);
          settled = true;
          sock.close(1000);
          resolve(mergeInt16(chunks, totalSamples));
        }
      } catch (err) {
        clearTimeout(timeoutId);
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });

    sock.addEventListener('error', () => {
      clearTimeout(timeoutId);
      if (!settled) {
        settled = true;
        reject(new Error('WebSocket error'));
      }
    });

    sock.addEventListener('close', () => {
      clearTimeout(timeoutId);
      if (previewSocket === sock) previewSocket = null;
      if (!settled) {
        settled = true;
        if (totalSamples > 0) {
          resolve(mergeInt16(chunks, totalSamples));
        } else {
          reject(new Error('Closed'));
        }
      }
    });
  });
}

previewVoiceBtn.addEventListener('click', async () => {
  if (isPreviewBusy) {
    stopVoicePreview();
    return;
  }

  const voice = voiceNameEl.value;
  if (!voice) {
    showTemporaryNotice(t('autoVoiceNote'), 4500);
    return;
  }

  if (voicePreviewCache.has(voice)) {
    isPreviewBusy = true;
    await playPreviewInt16(voicePreviewCache.get(voice));
    return;
  }

  if (apiKeyInput.value.trim()) {
    addKeysFromInput();
  }
  normalizeActiveIndex();
  const key = apiKeys[activeKeyIndex];
  if (!key) {
    showTemporaryNotice(t('needKeyForPreview'), 3500);
    setKeyMode(false);
    apiKeyInput.focus();
    return;
  }

  isPreviewBusy = true;
  previewVoiceBtn.classList.add('loading');

  try {
    const pcm = await fetchAndPlayPreview(voice, key);
    if (!isPreviewBusy) return;
    if (pcm && pcm.length > 0) {
      voicePreviewCache.set(voice, pcm);
      await playPreviewInt16(pcm);
    } else {
      stopVoicePreview();
      showTemporaryNotice(t('previewFailed'), 3000);
    }
  } catch {
    stopVoicePreview();
    showTemporaryNotice(t('previewFailed'), 3000);
  }
});

// UI Language Switcher
uiLangSelect.addEventListener('change', () => {
  applyUiLanguage(uiLangSelect.value);
  saveSettings();
});

// Key Manager events
getKeyBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://aistudio.google.com/apikey' });
});

editKeysBtn.addEventListener('click', () => {
  setKeyMode(false);
  apiKeyInput.focus();
});

doneKeysBtn.addEventListener('click', () => {
  addKeysFromInput();
  setKeyMode(true);
});

addKeyBtn.addEventListener('click', () => {
  addKeysFromInput();
});

apiKeyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addKeysFromInput();
  }
});

toggleKeyVisBtn.addEventListener('click', () => {
  apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
});

// Donate modal events
donateBtn.addEventListener('click', () => {
  donateModal.classList.remove('hidden');
});

closeDonateBtn.addEventListener('click', () => {
  donateModal.classList.add('hidden');
});

donateModal.addEventListener('click', (e) => {
  if (e.target === donateModal) {
    donateModal.classList.add('hidden');
  }
});

copyWalletBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(walletAddressEl.textContent.trim());
    copyWalletBtn.textContent = t('copied');
    setTimeout(() => {
      copyWalletBtn.textContent = t('copy');
    }, 1400);
  } catch {}
});

// Settings & mixer events
targetLangEl.addEventListener('change', () => {
  saveSettings();
  if (isDubbing) {
    chrome.runtime.sendMessage({
      type: 'UPDATE_TARGET_LANG',
      targetLangCode: targetLangEl.value,
    });
  }
});

voiceNameEl.addEventListener('change', () => {
  saveSettings();
  if (!voiceNameEl.value) {
    showTemporaryNotice(t('autoVoiceNote'), 4000);
  }
  if (isDubbing) {
    chrome.runtime.sendMessage({
      type: 'UPDATE_VOICE',
      voiceName: voiceNameEl.value,
    });
  }
});

origVolumeEl.addEventListener('input', () => {
  origVolumeValEl.textContent = `${origVolumeEl.value}%`;
  saveSettings();
  sendMixerUpdate();
});

dubVolumeEl.addEventListener('input', () => {
  dubVolumeValEl.textContent = `${dubVolumeEl.value}%`;
  saveSettings();
  sendMixerUpdate();
});

dubSpeedEl.addEventListener('input', () => {
  autoSpeed = false;
  renderSpeedUI();
  saveSettings();
  sendMixerUpdate();
});

autoSpeedBtn.addEventListener('click', () => {
  autoSpeed = true;
  renderSpeedUI();
  saveSettings();
  sendMixerUpdate();
});

document.querySelectorAll('.preset-btn[data-speed]').forEach((btn) => {
  btn.addEventListener('click', () => {
    autoSpeed = false;
    dubSpeedEl.value = Number(btn.dataset.speed);
    renderSpeedUI();
    saveSettings();
    sendMixerUpdate();
  });
});

document.querySelectorAll('.preset-btn[data-vol]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const vol = Number(btn.dataset.vol);
    origVolumeEl.value = vol;
    origVolumeValEl.textContent = `${vol}%`;
    saveSettings();
    sendMixerUpdate();
  });
});

autoDuckEl.addEventListener('change', () => {
  saveSettings();
  sendMixerUpdate();
});

showCaptionsEl.addEventListener('change', () => {
  saveSettings();
  syncCaptionsVisibility();
  if (isDubbing) {
    chrome.runtime.sendMessage({
      type: 'UPDATE_CAPTIONS',
      enabled: showCaptionsEl.checked,
    });
  }
});

copyCaptionsBtn.addEventListener('click', async () => {
  if (latestCaptions.length === 0) return;
  try {
    await navigator.clipboard.writeText(latestCaptions.join(' '));
    copyCaptionsBtn.textContent = t('copied');
    setTimeout(() => {
      copyCaptionsBtn.textContent = t('copy');
    }, 1200);
  } catch {}
});

chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (res) => {
  if (chrome.runtime.lastError || !res) return;
  if (typeof res.effectiveSpeed === 'number') {
    liveEffectiveSpeed = res.effectiveSpeed;
  }
  updateUI(res.state, res.error, res.startedAt, res.captions, res.notice, res.activeKeyIndex);
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'STATUS_UPDATE') {
    updateUI(msg.state, msg.error, msg.startedAt, msg.captions, msg.notice, msg.activeKeyIndex);
  } else if (msg.type === 'CAPTIONS_UPDATE') {
    renderCaptions(msg.captions);
  } else if (msg.type === 'SPEED_UPDATE') {
    if (typeof msg.effectiveSpeed === 'number') {
      liveEffectiveSpeed = msg.effectiveSpeed;
      renderSpeedUI();
    }
  }
});

toggleBtn.addEventListener('click', async () => {
  if (isDubbing) {
    chrome.runtime.sendMessage({ type: 'STOP_DUBBING' });
    updateUI('idle', '', null, [], '');
    return;
  }

  if (apiKeyInput.value.trim()) {
    addKeysFromInput();
  }

  if (apiKeys.length === 0) {
    setKeyMode(false);
    apiKeyInput.focus();
    updateUI('error', t('errNoKey'));
    return;
  }

  saveSettings();
  latestCaptions = [];
  updateUI('connecting', '', null, [], '');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    updateUI('error', t('errNoTab'));
    return;
  }

  if (tab.url && (tab.url.startsWith('chrome://') || tab.url.startsWith('edge://') || tab.url.startsWith('about:'))) {
    updateUI('error', t('errSystemPage'));
    return;
  }

  chrome.runtime.sendMessage({
    type: 'START_DUBBING',
    tabId: tab.id,
    config: {
      apiKeys,
      activeKeyIndex,
      targetLangCode: targetLangEl.value,
      voiceName: voiceNameEl.value,
      origVolume: Number(origVolumeEl.value) / 100,
      dubVolume: Number(dubVolumeEl.value) / 100,
      dubSpeed: Number(dubSpeedEl.value),
      autoSpeed,
      autoDuck: autoDuckEl.checked,
      showCaptions: showCaptionsEl.checked,
    },
  });
});
