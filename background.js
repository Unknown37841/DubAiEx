let currentState = 'idle'; // 'idle' | 'connecting' | 'live' | 'error'
let lastError = '';
let lastNotice = '';
let sessionStartedAt = null;
let activeKeyIndex = 0;
let activeTabId = null;
let effectiveSpeed = 1.0;
let dubbingEnabled = false;
let subtitlesEnabled = false;
let currentSubtitleStyle = null;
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
        dubbingEnabled,
        subtitlesEnabled,
        subtitleStyle: currentSubtitleStyle,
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
    dubbingEnabled = Boolean(saved.dubbingEnabled);
    subtitlesEnabled = Boolean(saved.subtitlesEnabled);
    currentSubtitleStyle = saved.subtitleStyle || null;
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
    justification: 'Capture tab audio and stream live dubbed audio and subtitles from Gemini Live Translate.',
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

const subtitlePorts = new Set();

function disconnectAllSubtitlePorts() {
  for (const port of subtitlePorts) {
    try {
      port.disconnect();
    } catch {}
  }
  subtitlePorts.clear();
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'dubaiex-subtitle-keepalive') return;
  const senderTabId = port.sender?.tab?.id;
  if (!subtitlesEnabled || (activeTabId !== null && senderTabId && senderTabId !== activeTabId)) {
    try {
      port.disconnect();
    } catch {}
    return;
  }
  subtitlePorts.add(port);
  port.onDisconnect.addListener(() => {
    subtitlePorts.delete(port);
  });
});

async function ensureOverlayOnTab(tabId, style) {
  if (!tabId || !subtitlesEnabled) return;
  try {
    if (chrome.scripting?.executeScript) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          files: ['subtitle-overlay.js'],
        });
      } catch {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['subtitle-overlay.js'],
        });
      }
    }
    if (!subtitlesEnabled || activeTabId !== tabId) return;
    await chrome.tabs.sendMessage(tabId, {
      type: 'SUBTITLE_SHOW',
      style: style || currentSubtitleStyle || undefined,
      hintText: 'DubAiEx Subtitles Ready',
    });
  } catch {}
}

async function hideOverlayOnTab(tabId) {
  disconnectAllSubtitlePorts();
  let targetId = tabId;
  if (!targetId) {
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      targetId = active?.id || null;
    } catch {}
  }
  if (!targetId) return;
  let sent = false;
  try {
    await chrome.tabs.sendMessage(targetId, { type: 'SUBTITLE_HIDE' });
    sent = true;
  } catch {}
  if (!sent && chrome.scripting?.executeScript) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: targetId, allFrames: true },
        func: () => {
          try {
            window.__dubaiexTeardown?.();
          } catch {}
          document.querySelectorAll('#dubaiex-subtitle-host').forEach((el) => el.remove());
        },
      });
    } catch {}
  }
}

function sendSubtitleToActiveTab(kind, text) {
  if (!subtitlesEnabled || activeTabId === null || !text) return;
  try {
    chrome.tabs.sendMessage(activeTabId, { type: 'SUBTITLE_TEXT', kind, text }).catch(() => {});
  } catch {}
}

function updateActionBadge(state) {
  if (state === 'live') {
    if (!dubbingEnabled && subtitlesEnabled) {
      chrome.action.setBadgeText({ text: 'CC' }).catch(() => {});
      chrome.action.setBadgeBackgroundColor({ color: '#0284c7' }).catch(() => {});
    } else {
      chrome.action.setBadgeText({ text: 'LIVE' }).catch(() => {});
      chrome.action.setBadgeBackgroundColor({ color: '#16a34a' }).catch(() => {});
    }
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
      dubbingEnabled,
      subtitlesEnabled,
      effectiveSpeed,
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
  if (state === 'idle' || state === 'error') {
    const prevTab = activeTabId;
    if (state === 'error') {
      dubbingEnabled = false;
      subtitlesEnabled = false;
      disconnectAllSubtitlePorts();
    }
    if (state === 'idle') {
      activeTabId = null;
      dubbingEnabled = false;
      subtitlesEnabled = false;
      disconnectAllSubtitlePorts();
    }
    if (prevTab) {
      hideOverlayOnTab(prevTab);
    }
  }
  updateActionBadge(state);
  saveSessionState();
  broadcastStatus();
}

let hydrationPromise = null;

async function ensureHydrated() {
  if (!hydrationPromise) {
    hydrationPromise = hydrateSessionState();
  }
  await hydrationPromise;
}

// Re-sync badge when service worker wakes up
(async () => {
  await ensureHydrated();
  if (await hasOffscreenDocument()) {
    const live = await queryOffscreenState();
    if (live && live.state) {
      currentState = live.state;
      lastError = live.error || '';
      sessionStartedAt = live.startedAt || sessionStartedAt;
      activeKeyIndex = live.activeKeyIndex ?? activeKeyIndex;
      if (typeof live.dubbingEnabled === 'boolean') dubbingEnabled = live.dubbingEnabled;
      if (typeof live.subtitlesEnabled === 'boolean') subtitlesEnabled = live.subtitlesEnabled;
      updateActionBadge(currentState);
      saveSessionState();
    }
  } else if (currentState === 'live' || currentState === 'connecting') {
    setStatus('idle');
  } else {
    updateActionBadge(currentState);
  }
})();

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete' && activeTabId !== null && tabId === activeTabId && subtitlesEnabled) {
    ensureOverlayOnTab(tabId, currentSubtitleStyle);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeTabId !== null && tabId === activeTabId) {
    activeTabId = null;
    captionChunks = [];
    lastNotice = '';
    dubbingEnabled = false;
    subtitlesEnabled = false;
    stopAndCloseOffscreen().finally(() => {
      setStatus('idle');
    });
  }
});

async function startCaptureSession(tabId, config, subtitleStyle) {
  const prevTab = activeTabId;
  if (prevTab && prevTab !== tabId) {
    await hideOverlayOnTab(prevTab);
  }

  captionChunks = [];
  sessionStartedAt = null;
  lastNotice = '';
  activeKeyIndex = config?.activeKeyIndex ?? 0;
  activeTabId = tabId;
  dubbingEnabled = config.dubbingEnabled !== false;
  subtitlesEnabled = Boolean(config.subtitlesEnabled);
  if (subtitleStyle) currentSubtitleStyle = subtitleStyle;

  setStatus('connecting');

  await stopAndCloseOffscreen();

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch {
    await new Promise((r) => setTimeout(r, 180));
    await stopAndCloseOffscreen();
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  }

  await ensureOffscreenDocument();

  if (subtitlesEnabled) {
    await ensureOverlayOnTab(tabId, currentSubtitleStyle);
  } else {
    await hideOverlayOnTab(tabId);
  }

  chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START',
    streamId,
    config,
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'GET_STATUS') {
    (async () => {
      await ensureHydrated();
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
          if (typeof live.dubbingEnabled === 'boolean') dubbingEnabled = live.dubbingEnabled;
          if (typeof live.subtitlesEnabled === 'boolean') subtitlesEnabled = live.subtitlesEnabled;
          updateActionBadge(currentState);
          saveSessionState();
        }
      } else if (currentState === 'live' || currentState === 'connecting') {
        const prevTab = activeTabId;
        currentState = 'idle';
        sessionStartedAt = null;
        activeTabId = null;
        dubbingEnabled = false;
        subtitlesEnabled = false;
        hideOverlayOnTab(prevTab);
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
        dubbingEnabled,
        subtitlesEnabled,
      });
    })();
    return true;
  }

  if (msg.type === 'OFFSCREEN_STATUS') {
    if ((msg.state === 'error' || msg.state === 'idle') && activeTabId) {
      hideOverlayOnTab(activeTabId);
    }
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

  if (msg.type === 'OFFSCREEN_SOURCE_TEXT') {
    ensureHydrated().then(() => {
      if (msg.text) {
        sendSubtitleToActiveTab('source', msg.text);
      }
    });
    return false;
  }

  if (msg.type === 'OFFSCREEN_CAPTION') {
    ensureHydrated().then(() => {
      if (msg.text) {
        captionChunks.push(msg.text);
        if (captionChunks.length > MAX_CAPTION_CHUNKS) {
          captionChunks = captionChunks.slice(-MAX_CAPTION_CHUNKS);
        }
        saveSessionState();
        chrome.runtime.sendMessage({ type: 'CAPTIONS_UPDATE', captions: captionChunks }).catch(() => {});
        sendSubtitleToActiveTab('translation', msg.text);
      }
    });
    return false;
  }

  if (msg.type === 'START_DUBBING') {
    (async () => {
      try {
        await startCaptureSession(msg.tabId, msg.config, msg.subtitleStyle);
      } catch (err) {
        activeTabId = null;
        setStatus('error', err.message || 'Failed to capture tab audio.');
      }
    })();
    return false;
  }

  if (msg.type === 'SET_MODE') {
    (async () => {
      try {
        await ensureHydrated();
        const nextDub = Boolean(msg.dubbingEnabled);
        const nextSub = Boolean(msg.subtitlesEnabled);
        if (msg.subtitleStyle) currentSubtitleStyle = msg.subtitleStyle;

        if (!nextDub && !nextSub) {
          const prevTab = activeTabId;
          captionChunks = [];
          lastNotice = '';
          activeTabId = null;
          dubbingEnabled = false;
          subtitlesEnabled = false;
          await hideOverlayOnTab(prevTab || msg.tabId);
          await stopAndCloseOffscreen();
          setStatus('idle');
          sendResponse({ ok: true });
          return;
        }

        const hasDoc = await hasOffscreenDocument();
        if (!hasDoc || currentState === 'idle' || currentState === 'error' || (activeTabId && activeTabId !== msg.tabId)) {
          await startCaptureSession(
            msg.tabId,
            { ...msg.config, dubbingEnabled: nextDub, subtitlesEnabled: nextSub },
            currentSubtitleStyle
          );
          sendResponse({ ok: true });
          return;
        }

        dubbingEnabled = nextDub;
        subtitlesEnabled = nextSub;
        if (!activeTabId) activeTabId = msg.tabId;

        if (subtitlesEnabled) {
          await ensureOverlayOnTab(activeTabId, currentSubtitleStyle);
        } else {
          await hideOverlayOnTab(activeTabId);
        }

        chrome.runtime
          .sendMessage({
            type: 'OFFSCREEN_SET_MODE',
            dubbingEnabled: nextDub,
            subtitlesEnabled: nextSub,
            dualSubtitles: Boolean(msg.config?.dualSubtitles),
            showCaptions: Boolean(msg.config?.showCaptions),
          })
          .catch(() => {});

        updateActionBadge(currentState);
        saveSessionState();
        broadcastStatus();
        sendResponse({ ok: true });
      } catch (err) {
        activeTabId = null;
        await stopAndCloseOffscreen();
        setStatus('error', err.message || 'Failed to update mode.');
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'STOP_DUBBING' || msg.type === 'STOP_ALL') {
    (async () => {
      const prevTab = activeTabId;
      captionChunks = [];
      lastNotice = '';
      activeTabId = null;
      dubbingEnabled = false;
      subtitlesEnabled = false;
      await hideOverlayOnTab(prevTab);
      await stopAndCloseOffscreen();
      setStatus('idle');
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'UPDATE_SUBTITLE_STYLE') {
    const cleanStyle = { ...(msg.style || {}) };
    delete cleanStyle.resetPosition;
    currentSubtitleStyle = cleanStyle;
    saveSessionState();
    if (subtitlesEnabled && activeTabId !== null) {
      try {
        chrome.tabs.sendMessage(activeTabId, { type: 'SUBTITLE_STYLE', style: msg.style }).catch(() => {});
      } catch {}
    }
    return false;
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
    if (subtitlesEnabled && activeTabId !== null) {
      currentSubtitleStyle = { ...(currentSubtitleStyle || {}), targetLangCode: msg.targetLangCode };
      try {
        chrome.tabs
          .sendMessage(activeTabId, { type: 'SUBTITLE_STYLE', style: currentSubtitleStyle })
          .catch(() => {});
      } catch {}
    }
    return false;
  }

  if (msg.type === 'UPDATE_SOURCE_LANG') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_SOURCE_LANG',
        sourceLangCode: msg.sourceLangCode,
        sourceLangName: msg.sourceLangName,
      })
      .catch(() => {});
    return false;
  }

  if (msg.type === 'UPDATE_MODEL') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_UPDATE_MODEL',
        modelName: msg.modelName,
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
        enabled: Boolean(msg.showCaptions ?? msg.enabled),
      })
      .catch(() => {});
    return false;
  }
});
