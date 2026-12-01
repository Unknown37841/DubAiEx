const WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const MODEL_NAME = 'models/gemini-3.5-live-translate-preview';
const TARGET_INPUT_RATE = 16000;
const CHUNK_MS = 100;
const CHUNK_SAMPLES = (TARGET_INPUT_RATE * CHUNK_MS) / 1000;
const DEFAULT_OUTPUT_RATE = 24000;

// Playback buffering / gapless scheduling constants
const PREBUFFER_MS = 180;
const LOOKAHEAD_MS = 220;
const MAX_QUEUE_BUDGET_MS = 700;
const DRAIN_SLICE_MS = 80;
const SCHEDULE_LEAD_SEC = 0.02;
const FADE_IN_SEC = 0.012;
const DUCK_HOLD_MS = 450;

let ws = null;
let mediaStream = null;
let inputAudioCtx = null;
let outputAudioCtx = null;
let monitorGainNode = null;
let dubGainNode = null;
let workletNode = null;
let muteNode = null;
let sourceNode = null;

let isRunning = false;
let setupComplete = false;
let offscreenState = 'idle';
let offscreenError = '';
let offscreenStartedAt = null;
let activeConfig = null;
let sessionResumptionHandle = null;
let reconnectTimer = null;
let duckRestoreTimer = null;
let isDuckingActive = false;
let streamGeneration = 0;
let failedKeyCountInCycle = 0;
let triedResumption = false;

// Mixer state
let baseOrigVolume = 0.15;
let dubVolume = 1.0;
let autoDuckEnabled = true;

// Resampling / chunking state
let pendingFloat = new Float32Array(0);
let pendingAudioQueue = [];

// Playback queue state
let queuedPcm = [];
let queuedSamples = 0;
let outputSampleRate = DEFAULT_OUTPUT_RATE;
let startedPlaying = false;
let scheduledOutputEndTime = 0;
let scheduledSources = [];
let playbackGeneration = 0;

function reportStatus(state, error = '') {
  offscreenState = state;
  offscreenError = error;
  if (state === 'live' && !offscreenStartedAt) {
    offscreenStartedAt = Date.now();
  } else if (state !== 'live') {
    offscreenStartedAt = null;
  }
  chrome.runtime.sendMessage({ type: 'OFFSCREEN_STATUS', state, error }).catch(() => {});
}

function reportCaption(text) {
  chrome.runtime.sendMessage({ type: 'OFFSCREEN_CAPTION', text }).catch(() => {});
}

function reportKeySwitch(activeKeyIndex, notice) {
  chrome.runtime
    .sendMessage({ type: 'OFFSCREEN_KEY_SWITCHED', activeKeyIndex, notice })
    .catch(() => {});
}

function getCurrentApiKey(config) {
  if (!config) return '';
  if (Array.isArray(config.apiKeys) && config.apiKeys.length > 0) {
    const idx = Math.max(0, Math.min(config.activeKeyIndex || 0, config.apiKeys.length - 1));
    return config.apiKeys[idx] || '';
  }
  return config.apiKey || '';
}

function tryFailoverKey(reason) {
  if (!isRunning || !activeConfig) return false;
  const keys = Array.isArray(activeConfig.apiKeys) ? activeConfig.apiKeys : [];
  if (keys.length <= 1) return false;
  if (failedKeyCountInCycle >= keys.length - 1) return false;

  const prevIdx = activeConfig.activeKeyIndex || 0;
  const nextIdx = (prevIdx + 1) % keys.length;
  failedKeyCountInCycle += 1;
  activeConfig.activeKeyIndex = nextIdx;
  sessionResumptionHandle = null;
  triedResumption = false;

  const notice = `Key #${prevIdx + 1} hit limit/error → Switched to Key #${nextIdx + 1}`;
  console.warn('[LiveDub]', notice, reason);
  reportKeySwitch(nextIdx, notice);
  openWebSocket(activeConfig);
  return true;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function parseSampleRate(mimeType) {
  const match = /rate=(\d+)/.exec(mimeType || '');
  if (!match) return DEFAULT_OUTPUT_RATE;
  const rate = Number.parseInt(match[1], 10);
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_OUTPUT_RATE;
}

function downsampleBuffer(input, srcRate, dstRate) {
  if (srcRate === dstRate) return input;
  const ratio = srcRate / dstRate;
  const outLen = Math.round(input.length / ratio);
  const output = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
    }
    output[i] = sum / Math.max(1, end - start);
  }
  return output;
}

function floatToInt16Buffer(float32) {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16.buffer;
}

function applyMonitorGain() {
  if (!monitorGainNode || !inputAudioCtx) return;
  const factor = autoDuckEnabled && isDuckingActive ? 0.35 : 1.0;
  const target = Math.max(0, Math.min(1, baseOrigVolume * factor));
  monitorGainNode.gain.setTargetAtTime(target, inputAudioCtx.currentTime, 0.06);
}

function applyDubGain() {
  if (!dubGainNode || !outputAudioCtx) return;
  const target = Math.max(0, Math.min(1.5, dubVolume));
  dubGainNode.gain.setTargetAtTime(target, outputAudioCtx.currentTime, 0.04);
}

function triggerDucking() {
  if (duckRestoreTimer) {
    clearTimeout(duckRestoreTimer);
    duckRestoreTimer = null;
  }
  if (!isDuckingActive) {
    isDuckingActive = true;
    applyMonitorGain();
  }
}

function scheduleDuckRestore() {
  if (duckRestoreTimer) {
    clearTimeout(duckRestoreTimer);
  }
  duckRestoreTimer = setTimeout(() => {
    duckRestoreTimer = null;
    if (scheduledSources.length === 0 && queuedSamples === 0) {
      isDuckingActive = false;
      applyMonitorGain();
    }
  }, DUCK_HOLD_MS);
}

function flushPlayback() {
  for (const src of scheduledSources) {
    try {
      src.stop();
    } catch {}
  }
  scheduledSources = [];
  queuedPcm = [];
  queuedSamples = 0;
  startedPlaying = false;
  scheduledOutputEndTime = 0;
  playbackGeneration += 1;
  isDuckingActive = false;
  if (duckRestoreTimer) {
    clearTimeout(duckRestoreTimer);
    duckRestoreTimer = null;
  }
  applyMonitorGain();
}

function trimQueuedBudget() {
  let queuedMs = (queuedSamples / outputSampleRate) * 1000;
  while (queuedPcm.length > 0 && queuedMs > MAX_QUEUE_BUDGET_MS) {
    const dropped = queuedPcm.shift();
    if (!dropped) break;
    queuedSamples = Math.max(0, queuedSamples - dropped.byteLength / 2);
    queuedMs = (queuedSamples / outputSampleRate) * 1000;
  }
}

function takeQueuedSamples(sampleCount) {
  if (sampleCount <= 0 || queuedSamples <= 0) return null;
  const count = Math.min(sampleCount, queuedSamples);
  const out = new Int16Array(count);
  let offset = 0;

  while (offset < count && queuedPcm.length > 0) {
    const head = new Int16Array(queuedPcm[0]);
    const needed = count - offset;
    if (head.length <= needed) {
      out.set(head, offset);
      offset += head.length;
      queuedPcm.shift();
    } else {
      out.set(head.subarray(0, needed), offset);
      const rest = head.subarray(needed);
      queuedPcm[0] = rest.buffer.slice(rest.byteOffset, rest.byteOffset + rest.byteLength);
      offset += needed;
    }
  }

  queuedSamples -= offset;
  return out.buffer;
}

function scheduleGapless(pcmBuffer) {
  if (!outputAudioCtx || !dubGainNode) return;
  const gen = playbackGeneration;
  const int16 = new Int16Array(pcmBuffer);
  const audioBuffer = outputAudioCtx.createBuffer(1, int16.length, outputSampleRate);
  const channel = audioBuffer.getChannelData(0);
  for (let i = 0; i < int16.length; i++) {
    channel[i] = int16[i] / 32768.0;
  }

  if (gen !== playbackGeneration || !outputAudioCtx) return;

  const src = outputAudioCtx.createBufferSource();
  const fadeGain = outputAudioCtx.createGain();
  src.buffer = audioBuffer;
  src.connect(fadeGain);
  fadeGain.connect(dubGainNode);

  const now = outputAudioCtx.currentTime;
  const startAt =
    scheduledOutputEndTime > now + SCHEDULE_LEAD_SEC
      ? scheduledOutputEndTime
      : now + SCHEDULE_LEAD_SEC;

  if (scheduledOutputEndTime <= now) {
    fadeGain.gain.setValueAtTime(0, startAt);
    fadeGain.gain.linearRampToValueAtTime(1, startAt + Math.min(FADE_IN_SEC, audioBuffer.duration / 2));
  } else {
    fadeGain.gain.setValueAtTime(1, startAt);
  }

  triggerDucking();
  src.start(startAt);
  scheduledOutputEndTime = startAt + audioBuffer.duration;
  scheduledSources.push(src);

  src.onended = () => {
    scheduledSources = scheduledSources.filter((item) => item !== src);
    src.disconnect();
    fadeGain.disconnect();
    drainPlaybackQueue();
    if (scheduledSources.length === 0 && queuedSamples === 0) {
      scheduleDuckRestore();
    }
  };
}

function drainPlaybackQueue() {
  if (!outputAudioCtx || !startedPlaying) return;

  while (queuedSamples > 0) {
    const aheadMs = (scheduledOutputEndTime - outputAudioCtx.currentTime) * 1000;
    const sliceSamples = Math.max(1, Math.floor((outputSampleRate * DRAIN_SLICE_MS) / 1000));
    if (aheadMs >= LOOKAHEAD_MS || (aheadMs > 80 && queuedSamples < sliceSamples)) {
      break;
    }

    const toTake = queuedSamples >= sliceSamples ? sliceSamples : queuedSamples;
    const pcm = takeQueuedSamples(toTake);
    if (!pcm) break;
    scheduleGapless(pcm);
  }
}

function enqueueDubAudio(pcmBuffer, sampleRate) {
  if (pcmBuffer.byteLength < 2 || !outputAudioCtx) return;
  if (sampleRate > 0) {
    outputSampleRate = sampleRate;
  }

  const samples = pcmBuffer.byteLength / 2;
  queuedPcm.push(pcmBuffer.slice(0));
  queuedSamples += samples;
  trimQueuedBudget();

  const bufferedMs = (queuedSamples / outputSampleRate) * 1000;
  if (!startedPlaying) {
    if (bufferedMs < PREBUFFER_MS) return;
    startedPlaying = true;
  }
  drainPlaybackQueue();
}

function sendJson(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function sendAudioChunk(pcmBuffer) {
  if (!isRunning) return;
  if (!setupComplete || !ws || ws.readyState !== WebSocket.OPEN) {
    pendingAudioQueue.push(pcmBuffer);
    if (pendingAudioQueue.length > 8) {
      pendingAudioQueue.shift();
    }
    return;
  }

  sendJson({
    realtimeInput: {
      audio: {
        data: arrayBufferToBase64(pcmBuffer),
        mimeType: `audio/pcm;rate=${TARGET_INPUT_RATE}`,
      },
    },
  });
}

function flushPendingAudio() {
  const items = pendingAudioQueue;
  pendingAudioQueue = [];
  for (const buf of items) {
    sendAudioChunk(buf);
  }
}

function buildSetupPayload(config) {
  const generationConfig = {
    responseModalities: ['AUDIO'],
    translationConfig: {
      targetLanguageCode: config.targetLangCode || 'fa',
      echoTargetLanguage: true,
    },
  };

  if (config.voiceName && config.voiceName.trim()) {
    generationConfig.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: config.voiceName.trim(),
        },
      },
    };
  }

  const setup = {
    model: MODEL_NAME,
    generationConfig,
    sessionResumption: {
      handle: sessionResumptionHandle,
    },
  };

  if (config.showCaptions) {
    setup.outputAudioTranscription = {};
  }

  return { setup };
}

function resetStreamForConfigChange() {
  if (!isRunning || !activeConfig) return;
  sessionResumptionHandle = null;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  flushPlayback();
  if (ws) {
    try {
      ws.close(1000, 'config updated');
    } catch {}
    ws = null;
  }
  openWebSocket(activeConfig);
}

function openWebSocket(config) {
  if (!isRunning) return;
  const apiKey = getCurrentApiKey(config);
  if (!apiKey) {
    reportStatus('error', 'No API key available.');
    cleanup();
    return;
  }

  streamGeneration += 1;
  const gen = streamGeneration;
  setupComplete = false;
  let lastServerError = '';

  const url = new URL(WS_URL);
  url.searchParams.set('key', apiKey);

  const socket = new WebSocket(url.toString());
  ws = socket;

  socket.addEventListener('open', () => {
    if (ws !== socket || streamGeneration !== gen) {
      socket.close(1000, 'stale socket');
      return;
    }
    sendJson(buildSetupPayload(config));
  });

  socket.addEventListener('message', async (event) => {
    if (ws !== socket || streamGeneration !== gen) return;
    try {
      let raw = event.data;
      if (typeof Blob !== 'undefined' && raw instanceof Blob) {
        raw = await raw.text();
      } else if (raw instanceof ArrayBuffer) {
        raw = new TextDecoder().decode(raw);
      }
      const msg = JSON.parse(raw);

      if (msg.error?.message) {
        lastServerError = msg.error.message;
        try {
          socket.close(4000, lastServerError.slice(0, 100));
        } catch {}
        return;
      }

      const resumption = msg.sessionResumptionUpdate ?? msg.session_resumption_update;
      const newHandle = resumption?.newHandle ?? resumption?.new_handle;
      if (resumption?.resumable && newHandle) {
        sessionResumptionHandle = newHandle;
      }

      const goAway = msg.goAway ?? msg.go_away;
      if (goAway && !reconnectTimer) {
        const timeLeftStr = goAway.timeLeft ?? goAway.time_left;
        const m = timeLeftStr ? timeLeftStr.trim().match(/^(\d+(?:\.\d+)?)s$/) : null;
        const ms = m ? Math.max(0, Number.parseFloat(m[1]) * 1000 - 2000) : 0;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (isRunning && activeConfig) {
            socket.close(1000, 'proactive reconnect');
            openWebSocket(activeConfig);
          }
        }, ms);
      }

      if (msg.setupComplete || msg.setup_complete) {
        setupComplete = true;
        failedKeyCountInCycle = 0;
        triedResumption = false;
        reportStatus('live');
        flushPendingAudio();
        return;
      }

      const serverContent = msg.serverContent ?? msg.server_content;
      const outTrans = serverContent?.outputTranscription ?? serverContent?.output_transcription;
      if (outTrans?.text && outTrans.text.trim()) {
        reportCaption(outTrans.text.trim());
      }

      const parts = serverContent?.modelTurn?.parts ?? serverContent?.model_turn?.parts ?? [];
      for (const part of parts) {
        const inline = part.inlineData ?? part.inline_data;
        if (!inline?.data) continue;
        const rate = parseSampleRate(inline.mimeType ?? inline.mime_type);
        const pcm = base64ToArrayBuffer(inline.data);
        enqueueDubAudio(pcm, rate);
      }
    } catch (err) {
      console.error('[DubAiEx] Message error:', err);
    }
  });

  socket.addEventListener('error', () => {
    if (ws !== socket || streamGeneration !== gen) return;
    if (!lastServerError) {
      lastServerError = 'WebSocket connection error';
    }
  });

  socket.addEventListener('close', (event) => {
    if (ws !== socket || streamGeneration !== gen) return;
    ws = null;
    setupComplete = false;
    if (!isRunning) return;

    if (event.code === 1000) return;

    const reasonText = lastServerError || event.reason || `Code ${event.code}`;

    // If session died unexpectedly without an API-level error and we have a handle, try resuming once
    if (!lastServerError && event.code !== 1008 && sessionResumptionHandle && !triedResumption) {
      triedResumption = true;
      openWebSocket(activeConfig);
      return;
    }

    // Attempt automatic failover to the next configured API key
    if (tryFailoverKey(reasonText)) {
      return;
    }

    const totalKeys = Array.isArray(activeConfig?.apiKeys) ? activeConfig.apiKeys.length : 1;
    const prefix = totalKeys > 1 ? 'All API keys reached limits or failed. ' : '';
    reportStatus('error', `${prefix}${reasonText}`);
    cleanup();
  });
}

function cleanup() {
  streamGeneration += 1;
  isRunning = false;
  setupComplete = false;
  activeConfig = null;
  sessionResumptionHandle = null;
  failedKeyCountInCycle = 0;
  triedResumption = false;
  pendingFloat = new Float32Array(0);
  pendingAudioQueue = [];

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  flushPlayback();

  if (workletNode) {
    try {
      workletNode.port.close();
      workletNode.disconnect();
    } catch {}
    workletNode = null;
  }
  if (muteNode) {
    try {
      muteNode.disconnect();
    } catch {}
    muteNode = null;
  }
  if (monitorGainNode) {
    try {
      monitorGainNode.disconnect();
    } catch {}
    monitorGainNode = null;
  }
  if (dubGainNode) {
    try {
      dubGainNode.disconnect();
    } catch {}
    dubGainNode = null;
  }
  if (sourceNode) {
    try {
      sourceNode.disconnect();
    } catch {}
    sourceNode = null;
  }
  if (inputAudioCtx) {
    inputAudioCtx.close().catch(() => {});
    inputAudioCtx = null;
  }
  if (outputAudioCtx) {
    outputAudioCtx.close().catch(() => {});
    outputAudioCtx = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  if (ws) {
    try {
      ws.close(1000, 'session stopped');
    } catch {}
    ws = null;
  }
}

async function startDubbing(streamId, config) {
  cleanup();
  isRunning = true;
  offscreenState = 'connecting';
  offscreenError = '';
  offscreenStartedAt = null;
  failedKeyCountInCycle = 0;
  activeConfig = {
    ...config,
    apiKeys: Array.isArray(config.apiKeys) ? [...config.apiKeys] : [],
    activeKeyIndex: config.activeKeyIndex || 0,
  };
  baseOrigVolume = config.origVolume ?? 0.15;
  dubVolume = config.dubVolume ?? 1.0;
  autoDuckEnabled = config.autoDuck !== false;

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    });

    inputAudioCtx = new AudioContext();
    outputAudioCtx = new AudioContext({ sampleRate: DEFAULT_OUTPUT_RATE });
    if (inputAudioCtx.state === 'suspended') await inputAudioCtx.resume();
    if (outputAudioCtx.state === 'suspended') await outputAudioCtx.resume();

    sourceNode = inputAudioCtx.createMediaStreamSource(mediaStream);

    monitorGainNode = inputAudioCtx.createGain();
    monitorGainNode.gain.value = baseOrigVolume;
    sourceNode.connect(monitorGainNode);
    monitorGainNode.connect(inputAudioCtx.destination);

    dubGainNode = outputAudioCtx.createGain();
    dubGainNode.gain.value = dubVolume;
    dubGainNode.connect(outputAudioCtx.destination);

    await inputAudioCtx.audioWorklet.addModule('pcm-processor.js');
    if (!isRunning || !inputAudioCtx) return;

    workletNode = new AudioWorkletNode(inputAudioCtx, 'pcm-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    muteNode = inputAudioCtx.createGain();
    muteNode.gain.value = 0;

    const nativeRate = inputAudioCtx.sampleRate;
    workletNode.port.onmessage = (event) => {
      if (!isRunning) return;
      const rawFloat = new Float32Array(event.data);
      const resampled = downsampleBuffer(rawFloat, nativeRate, TARGET_INPUT_RATE);

      const combined = new Float32Array(pendingFloat.length + resampled.length);
      combined.set(pendingFloat, 0);
      combined.set(resampled, pendingFloat.length);
      pendingFloat = combined;

      while (pendingFloat.length >= CHUNK_SAMPLES) {
        const chunk = pendingFloat.slice(0, CHUNK_SAMPLES);
        pendingFloat = pendingFloat.slice(CHUNK_SAMPLES);
        sendAudioChunk(floatToInt16Buffer(chunk));
      }
    };

    sourceNode.connect(workletNode);
    workletNode.connect(muteNode);
    muteNode.connect(inputAudioCtx.destination);

    for (const track of mediaStream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (isRunning) {
          cleanup();
          reportStatus('idle');
        }
      });
    }

    openWebSocket(activeConfig);
  } catch (err) {
    reportStatus('error', err.message || 'Failed to start dubbing.');
    cleanup();
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'OFFSCREEN_GET_STATE') {
    sendResponse({
      state: isRunning ? offscreenState : offscreenState === 'error' ? 'error' : 'idle',
      error: offscreenError,
      startedAt: offscreenStartedAt,
      activeKeyIndex: activeConfig?.activeKeyIndex ?? 0,
    });
    return false;
  } else if (msg.type === 'OFFSCREEN_START') {
    startDubbing(msg.streamId, msg.config);
  } else if (msg.type === 'OFFSCREEN_STOP') {
    cleanup();
    offscreenState = 'idle';
    offscreenError = '';
    offscreenStartedAt = null;
    sendResponse({ ok: true });
    return false;
  } else if (msg.type === 'OFFSCREEN_MIXER') {
    if (typeof msg.origVolume === 'number') baseOrigVolume = msg.origVolume;
    if (typeof msg.dubVolume === 'number') dubVolume = msg.dubVolume;
    if (typeof msg.autoDuck === 'boolean') autoDuckEnabled = msg.autoDuck;
    applyMonitorGain();
    applyDubGain();
  } else if (msg.type === 'OFFSCREEN_TARGET_LANG') {
    if (activeConfig && msg.targetLangCode && activeConfig.targetLangCode !== msg.targetLangCode) {
      activeConfig.targetLangCode = msg.targetLangCode;
      resetStreamForConfigChange();
    }
  } else if (msg.type === 'OFFSCREEN_VOICE') {
    if (activeConfig && typeof msg.voiceName === 'string' && activeConfig.voiceName !== msg.voiceName) {
      activeConfig.voiceName = msg.voiceName;
      resetStreamForConfigChange();
    }
  } else if (msg.type === 'OFFSCREEN_CAPTIONS_TOGGLE') {
    if (activeConfig && typeof msg.enabled === 'boolean' && activeConfig.showCaptions !== msg.enabled) {
      activeConfig.showCaptions = msg.enabled;
      resetStreamForConfigChange();
    }
  }
});
