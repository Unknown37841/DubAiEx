let currentState = 'idle'; // 'idle' | 'connecting' | 'live' | 'error'
let lastError = '';
let lastNotice = '';
let sessionStartedAt = null;
let activeKeyIndex = 0;
let activeTabId = null;
let effectiveSpeed = 1.0;
let captionChunks = [];

const MAX_CAPTION_CHUNKS = 30;
const SESSION_KEY = 'dubaiex_session_state';

function saveSessionState() {
  if (!chrome.storage?.session) return;
  chrome.storage.session
    .set({
      [SESSION_KEY]: {
        state: currentState,
        error: lastError,
        notice: lastNotice,
        startedAt: sessionStartedAt,
        activeKeyIndex,
        tabId: activeTabId,
        captions: captionChunks,
      },
    })
    .catch(() => {});
}

async function hydrateSessionState() {
  if (!chrome.storage?.session) return;
  try {
    const res = await chrome.storage.session.get(SESSION_KEY);
    const saved = res?.[SESSION_KEY];
    if (!saved) return;
    currentState = saved.state || 'idle';
    lastError = saved.error || '';
    lastNotice = saved.notice || '';
    sessionStartedAt = saved.startedAt || null;
    activeKeyIndex = saved.activeKeyIndex ?? 0;
    activeTabId = saved.tabId ?? null;
    captionChunks = Array.isArray(saved.captions) ? saved.captions : [];
  } catch {}
}

async function hasOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL('offscreen.html')],
  });
  return existingContexts.length > 0;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Capture tab audio and stream live dubbed audio from Gemini Live Translate.',
  });
}

function queryOffscreenState(timeoutMs = 350) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    chrome.runtime.sendMessage({ type: 'OFFSCREEN_GET_STATE' }, (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (chrome.runtime.lastError || !res) {
        resolve(null);
      } else {
        resolve(res);
      }
    });
  });
}

async function stopAndCloseOffscreen() {
  if (!(await hasOffscreenDocument())) return;

  await new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, 350);

    chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP' }, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void chrome.runtime.lastError;
      resolve();
    });
  });

  try {
    await chrome.offscreen.closeDocument();
  } catch {}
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
  if (state === 'idle') {
    activeTabId = null;
  }
  updateActionBadge(state);
  saveSessionState();
  broadcastStatus();
}

// Re-sync badge when service worker wakes up
(async () => {
  await hydrateSessionState();
  if (await hasOffscreenDocument()) {
    const live = await queryOffscreenState();
    if (live && live.state) {
      currentState = live.state;
      lastError = live.error || '';
      sessionStartedAt = live.startedAt || sessionStartedAt;
      activeKeyIndex = live.activeKeyIndex ?? activeKeyIndex;
      updateActionBadge(currentState);
      saveSessionState();
    }
  } else if (currentState === 'live' || currentState === 'connecting') {
    setStatus('idle');
  } else {
    updateActionBadge(currentState);
  }
})();

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeTabId !== null && tabId === activeTabId) {
    activeTabId = null;
    captionChunks = [];
    lastNotice = '';
    stopAndCloseOffscreen().finally(() => {
      setStatus('idle');
    });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'GET_STATUS') {
    (async () => {
      await hydrateSessionState();
      const hasDoc = await hasOffscreenDocument();

      let liveSpeed = null;
      if (hasDoc) {
        const live = await queryOffscreenState();
        if (live && live.state) {
          currentState = live.state;
          lastError = live.error || '';
          sessionStartedAt = live.startedAt || sessionStartedAt;
          activeKeyIndex = live.activeKeyIndex ?? activeKeyIndex;
          if (typeof live.effectiveSpeed === 'number') {
            liveSpeed = live.effectiveSpeed;
            effectiveSpeed = live.effectiveSpeed;
          }
          updateActionBadge(currentState);
          saveSessionState();
        }
      } else if (currentState === 'live' || currentState === 'connecting') {
        currentState = 'idle';
        sessionStartedAt = null;
        activeTabId = null;
        updateActionBadge('idle');
        saveSessionState();
      }

      sendResponse({
        state: currentState,
        error: lastError,
        notice: lastNotice,
        startedAt: sessionStartedAt,
        captions: captionChunks,
        activeKeyIndex,
        effectiveSpeed: liveSpeed ?? effectiveSpeed,
      });
    })();
    return true;
  }

  if (msg.type === 'OFFSCREEN_STATUS') {
    setStatus(msg.state, msg.error || '');
    return false;
  }

  if (msg.type === 'OFFSCREEN_KEY_SWITCHED') {
    activeKeyIndex = msg.activeKeyIndex ?? 0;
    lastNotice = msg.notice || '';
    chrome.storage.local.set({ activeKeyIndex }).catch(() => {});
    saveSessionState();
    broadcastStatus();
    return false;
  }

  if (msg.type === 'OFFSCREEN_SPEED_LIVE') {
    if (typeof msg.effectiveSpeed === 'number') {
      effectiveSpeed = msg.effectiveSpeed;
      chrome.runtime
        .sendMessage({
          type: 'SPEED_UPDATE',
          effectiveSpeed: msg.effectiveSpeed,
          autoSpeed: msg.autoSpeed,
        })
        .catch(() => {});
    }
    return false;
  }

  if (msg.type === 'OFFSCREEN_CAPTION') {
    if (msg.text) {
      captionChunks.push(msg.text);
      if (captionChunks.length > MAX_CAPTION_CHUNKS) {
        captionChunks = captionChunks.slice(-MAX_CAPTION_CHUNKS);
      }
      saveSessionState();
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
        activeTabId = msg.tabId;
        setStatus('connecting');

        // Always clean up any existing offscreen document / active stream first
        await stopAndCloseOffscreen();

        let streamId;
        try {
          streamId = await chrome.tabCapture.getMediaStreamId({
            targetTabId: msg.tabId,
          });
        } catch (firstErr) {
          // Wait briefly in case Chrome is still releasing the prior stream, then retry once
          await new Promise((r) => setTimeout(r, 180));
          await stopAndCloseOffscreen();
          streamId = await chrome.tabCapture.getMediaStreamId({
            targetTabId: msg.tabId,
          });
        }

        await ensureOffscreenDocument();

        chrome.runtime.sendMessage({
          type: 'OFFSCREEN_START',
          streamId,
          config: msg.config,
        });
      } catch (err) {
        activeTabId = null;
        setStatus('error', err.message || 'Failed to capture tab audio.');
      }
    })();
    return false;
  }

  if (msg.type === 'STOP_DUBBING') {
    (async () => {
      captionChunks = [];
      lastNotice = '';
      activeTabId = null;
      await stopAndCloseOffscreen();
      setStatus('idle');
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'UPDATE_MIXER') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_MIXER',
        origVolume: msg.origVolume,
        dubVolume: msg.dubVolume,
        autoDuck: msg.autoDuck,
        autoSpeed: msg.autoSpeed,
        dubSpeed: msg.dubSpeed,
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
