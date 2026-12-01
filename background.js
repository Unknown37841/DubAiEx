let currentState = 'idle'; // 'idle' | 'connecting' | 'live' | 'error'
let lastError = '';
let lastNotice = '';
let sessionStartedAt = null;
let activeKeyIndex = 0;
let captionChunks = [];

const MAX_CAPTION_CHUNKS = 30;

async function ensureOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL('offscreen.html')],
  });

  if (existingContexts.length > 0) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Capture tab audio and stream live dubbed audio from Gemini Live Translate.',
  });
}

function updateActionBadge(state) {
  if (state === 'live') {
    chrome.action.setBadgeText({ text: 'LIVE' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#16a34a' }).catch(() => {});
  } else if (state === 'connecting') {
    chrome.action.setBadgeText({ text: '...' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#d97706' }).catch(() => {});
  } else if (state === 'error') {
    chrome.action.setBadgeText({ text: 'ERR' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#dc2626' }).catch(() => {});
  } else {
    chrome.action.setBadgeText({ text: '' }).catch(() => {});
  }
}

function broadcastStatus() {
  chrome.runtime
    .sendMessage({
      type: 'STATUS_UPDATE',
      state: currentState,
      error: lastError,
      notice: lastNotice,
      startedAt: sessionStartedAt,
      captions: captionChunks,
      activeKeyIndex,
    })
    .catch(() => {});
}

function setStatus(state, error = '') {
  currentState = state;
  lastError = error;
  if (state === 'live' && !sessionStartedAt) {
    sessionStartedAt = Date.now();
  } else if (state !== 'live') {
    sessionStartedAt = null;
  }
  if (state === 'idle' || state === 'error') {
    lastNotice = '';
  }
  updateActionBadge(state);
  broadcastStatus();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'GET_STATUS') {
    sendResponse({
      state: currentState,
      error: lastError,
      notice: lastNotice,
      startedAt: sessionStartedAt,
      captions: captionChunks,
      activeKeyIndex,
    });
    return false;
  }

  if (msg.type === 'OFFSCREEN_STATUS') {
    setStatus(msg.state, msg.error || '');
    return false;
  }

  if (msg.type === 'OFFSCREEN_KEY_SWITCHED') {
    activeKeyIndex = msg.activeKeyIndex ?? 0;
    lastNotice = msg.notice || '';
    chrome.storage.local.set({ activeKeyIndex }).catch(() => {});
    broadcastStatus();
    return false;
  }

  if (msg.type === 'OFFSCREEN_CAPTION') {
    if (msg.text) {
      captionChunks.push(msg.text);
      if (captionChunks.length > MAX_CAPTION_CHUNKS) {
        captionChunks = captionChunks.slice(-MAX_CAPTION_CHUNKS);
      }
      chrome.runtime.sendMessage({ type: 'CAPTIONS_UPDATE', captions: captionChunks }).catch(() => {});
    }
    return false;
  }

  if (msg.type === 'START_DUBBING') {
    (async () => {
      try {
        captionChunks = [];
        sessionStartedAt = null;
        lastNotice = '';
        activeKeyIndex = msg.config?.activeKeyIndex ?? 0;
        setStatus('connecting');
        const streamId = await chrome.tabCapture.getMediaStreamId({
          targetTabId: msg.tabId,
        });

        await ensureOffscreenDocument();

        chrome.runtime.sendMessage({
          type: 'OFFSCREEN_START',
          streamId,
          config: msg.config,
        });
      } catch (err) {
        setStatus('error', err.message || 'Failed to capture tab audio.');
      }
    })();
    return false;
  }

  if (msg.type === 'STOP_DUBBING') {
    captionChunks = [];
    lastNotice = '';
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP' }).catch(() => {});
    setStatus('idle');
    return false;
  }

  if (msg.type === 'UPDATE_MIXER') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_MIXER',
        origVolume: msg.origVolume,
        dubVolume: msg.dubVolume,
        autoDuck: msg.autoDuck,
      })
      .catch(() => {});
    return false;
  }

  if (msg.type === 'UPDATE_TARGET_LANG') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_TARGET_LANG',
        targetLangCode: msg.targetLangCode,
      })
      .catch(() => {});
    return false;
  }

  if (msg.type === 'UPDATE_VOICE') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_VOICE',
        voiceName: msg.voiceName,
      })
      .catch(() => {});
    return false;
  }

  if (msg.type === 'UPDATE_CAPTIONS') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_CAPTIONS_TOGGLE',
        enabled: msg.enabled,
      })
      .catch(() => {});
    return false;
  }
});
