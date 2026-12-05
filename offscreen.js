const WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const DEFAULT_MODEL_NAME = 'models/gemini-4-live-translate';
const TARGET_INPUT_RATE = 16000;
const CHUNK_MS = 40; // Low-latency 40ms input packets
const CHUNK_SAMPLES = (TARGET_INPUT_RATE * CHUNK_MS) / 1000;
const DEFAULT_OUTPUT_RATE = 24000;

// Playback & latency constants
const PREBUFFER_MS = 140; // Smooth startup buffer to absorb WS jitter without stuttering
const MANUAL_REBUFFER_MS = 240; // Smooth hysteresis when manual speed > 1x outruns live stream
const WORKLET_LOOKAHEAD_MS = 280;
const MAX_QUEUE_BUDGET_MS = 15000;
const DUCK_HOLD_MS = 450;
const TAIL_FLUSH_DELAY_MS = 900; // Wait past normal WS jitter before flushing sentence tail

// WSOLA pitch-preserving time-stretcher constants (24kHz mono)
const WSOLA_WIN = 1200; // 50ms
const WSOLA_OVERLAP = 360; // 15ms crossfade (covers full vocal pitch period)
const WSOLA_HOP_OUT = WSOLA_WIN - WSOLA_OVERLAP; // 840 samples = 35ms
const WSOLA_SEARCH = 180; // +-7.5ms (360-sample search span)
const HANN_FADE = new Float32Array(WSOLA_OVERLAP);
for (let i = 0; i < WSOLA_OVERLAP; i++) {
  HANN_FADE[i] = 0.5 * (1 - Math.cos((Math.PI * i) / WSOLA_OVERLAP));
}

// Smart Auto catch-up speed constants (must stay well above WORKLET_LOOKAHEAD_MS)
const AUTO_LOW_WATER_MS = 650;
const AUTO_DIVISOR_MS = 1200;
const MIN_SPEED = 1.0;
const MAX_SPEED = 3.0;

let ws = null;
let mediaStream = null;
let inputAudioCtx = null;
let outputAudioCtx = null;
let monitorGainNode = null;
let dubGainNode = null;
let workletNode = null;
let playbackWorklet = null;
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
let tailFlushTimer = null;
let isDuckingActive = false;
let streamGeneration = 0;
let failedKeyCountInCycle = 0;
let triedResumption = false;

// Mixer & speed state
let audioOutputEnabled = true;
let baseOrigVolume = 0.15;
let dubVolume = 1.0;
let autoDuckEnabled = true;
let autoSpeedEnabled = true;
let manualSpeed = 1.0;
let currentAutoSpeed = 1.0;
let lastReportedSpeed = 1.0;
let lastSpeedReportAt = 0;

// Resampling / input chunking state
let pendingNativeFloat = new Float32Array(0);
let resamplePhase = 0;
let pendingFloat = new Float32Array(0);
let pendingAudioQueue = [];

// WSOLA + AudioWorklet playback state
let wsolaInput = new Float32Array(0);
let prevTail = new Float32Array(WSOLA_OVERLAP);
let hasPrevTail = false;
let idealNextStart = 0;
let workletAvailableSamples = 0;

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

function reportSourceCaption(text) {
  chrome.runtime.sendMessage({ type: 'OFFSCREEN_SOURCE_TEXT', text }).catch(() => {});
}

function reportKeySwitch(activeKeyIndex, notice) {
  chrome.runtime
    .sendMessage({ type: 'OFFSCREEN_KEY_SWITCHED', activeKeyIndex, notice })
    .catch(() => {});
}

function maybeReportEffectiveSpeed(rate, force = false) {
  const rounded = Math.round(rate * 20) / 20;
  const now = Date.now();
  if (!force && Math.abs(rounded - lastReportedSpeed) < 0.05) return;
  if (!force && now - lastSpeedReportAt < 300) return;
  lastReportedSpeed = rounded;
  lastSpeedReportAt = now;
  chrome.runtime
    .sendMessage({
      type: 'OFFSCREEN_SPEED_LIVE',
      effectiveSpeed: rounded,
      autoSpeed: autoSpeedEnabled,
    })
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
  console.warn('[DubAiEx]', notice, reason);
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

function appendAndResampleInput(rawFloat, srcRate, dstRate) {
  if (srcRate === dstRate) {
    return rawFloat;
  }
  const combined = new Float32Array(pendingNativeFloat.length + rawFloat.length);
  combined.set(pendingNativeFloat, 0);
  combined.set(rawFloat, pendingNativeFloat.length);
  pendingNativeFloat = combined;

  const step = srcRate / dstRate;
  if (pendingNativeFloat.length < 2) {
    return new Float32Array(0);
  }

  const maxPos = pendingNativeFloat.length - 2;
  if (resamplePhase > maxPos) {
    return new Float32Array(0);
  }
  const outCount = Math.floor((maxPos - resamplePhase) / step) + 1;
  if (outCount <= 0) {
    return new Float32Array(0);
  }

  const output = new Float32Array(outCount);
  let pos = resamplePhase;
  for (let i = 0; i < outCount; i++) {
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = pendingNativeFloat[idx];
    const s1 = pendingNativeFloat[idx + 1];
    output[i] = s0 + (s1 - s0) * frac;
    pos += step;
  }

  const drop = Math.min(pendingNativeFloat.length, Math.floor(pos));
  if (drop > 0) {
    pendingNativeFloat = pendingNativeFloat.slice(drop);
    resamplePhase = pos - drop;
  } else {
    resamplePhase = pos;
  }
  return output;
}

function downsampleBuffer(input, srcRate, dstRate) {
  if (srcRate === dstRate) return input;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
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

function normalizeVolume(val, fallback, max = 1.0) {
  if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
  const scaled = val > 1.5 ? val / 100 : val;
  return Math.max(0, Math.min(max, scaled));
}

function applyMonitorGain() {
  if (!monitorGainNode || !inputAudioCtx) return;
  if (!audioOutputEnabled) {
    // Subtitles-only mode: keep original video audio at 100%
    monitorGainNode.gain.setTargetAtTime(1.0, inputAudioCtx.currentTime, 0.06);
    return;
  }
  const factor = autoDuckEnabled && isDuckingActive ? 0.35 : 1.0;
  const target = Math.max(0, Math.min(1, baseOrigVolume * factor));
  monitorGainNode.gain.setTargetAtTime(target, inputAudioCtx.currentTime, 0.06);
}

function applyDubGain() {
  if (!dubGainNode || !outputAudioCtx) return;
  const target = Math.max(0, Math.min(1.5, dubVolume));
  dubGainNode.gain.setTargetAtTime(target, outputAudioCtx.currentTime, 0.04);
}

function syncWorkletBufferingConfig() {
  if (!playbackWorklet) return;
  const preMs = !autoSpeedEnabled && manualSpeed > 1.05 ? MANUAL_REBUFFER_MS : PREBUFFER_MS;
  const rebufMs = !autoSpeedEnabled && manualSpeed > 1.05 ? MANUAL_REBUFFER_MS : PREBUFFER_MS;
  playbackWorklet.port.postMessage({
    type: 'config',
    prebufferSamples: Math.round((DEFAULT_OUTPUT_RATE * preMs) / 1000),
    rebufferSamples: Math.round((DEFAULT_OUTPUT_RATE * rebufMs) / 1000),
  });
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
    if (workletAvailableSamples === 0 && getUnconsumedSampleCount() === 0) {
      isDuckingActive = false;
      applyMonitorGain();
    }
  }, DUCK_HOLD_MS);
}

function getUnconsumedSampleCount() {
  const base = hasPrevTail ? Math.min(idealNextStart, wsolaInput.length) : 0;
  return Math.max(0, wsolaInput.length - base);
}

function flushPlayback() {
  wsolaInput = new Float32Array(0);
  prevTail.fill(0);
  hasPrevTail = false;
  idealNextStart = 0;
  workletAvailableSamples = 0;
  currentAutoSpeed = autoSpeedEnabled ? 1.0 : clampSpeed(manualSpeed);
  isDuckingActive = false;
  if (playbackWorklet) {
    try {
      playbackWorklet.port.postMessage({ type: 'clear' });
    } catch {}
  }
  if (duckRestoreTimer) {
    clearTimeout(duckRestoreTimer);
    duckRestoreTimer = null;
  }
  if (tailFlushTimer) {
    clearTimeout(tailFlushTimer);
    tailFlushTimer = null;
  }
  applyMonitorGain();
}

function clampSpeed(rate) {
  if (!Number.isFinite(rate)) return MIN_SPEED;
  return Math.max(MIN_SPEED, Math.min(MAX_SPEED, rate));
}

function computeEffectiveSpeed() {
  if (!autoSpeedEnabled) {
    currentAutoSpeed = clampSpeed(manualSpeed);
    return currentAutoSpeed;
  }

  const totalSamples = getUnconsumedSampleCount() + workletAvailableSamples;
  const totalBacklogMs = (totalSamples / DEFAULT_OUTPUT_RATE) * 1000;

  let target = MIN_SPEED;
  if (totalBacklogMs > AUTO_LOW_WATER_MS) {
    target = Math.min(MAX_SPEED, MIN_SPEED + (totalBacklogMs - AUTO_LOW_WATER_MS) / AUTO_DIVISOR_MS);
  }

  const alpha = target > currentAutoSpeed ? 0.24 : 0.12;
  currentAutoSpeed = clampSpeed(currentAutoSpeed + (target - currentAutoSpeed) * alpha);
  maybeReportEffectiveSpeed(currentAutoSpeed);
  return currentAutoSpeed;
}

function findBestOverlapOffset(minOff, maxOff) {
  let bestOff = Math.max(minOff, Math.min(maxOff, idealNextStart));
  let bestSad = Infinity;

  for (let off = minOff; off <= maxOff; off += 4) {
    let sad = 0;
    for (let k = 0; k < WSOLA_OVERLAP; k += 2) {
      sad += Math.abs(prevTail[k] - wsolaInput[off + k]);
    }
    if (sad < bestSad) {
      bestSad = sad;
      bestOff = off;
    }
  }

  const fineStart = Math.max(minOff, bestOff - 3);
  const fineEnd = Math.min(maxOff, bestOff + 3);
  for (let off = fineStart; off <= fineEnd; off++) {
    let sad = 0;
    for (let k = 0; k < WSOLA_OVERLAP; k += 2) {
      sad += Math.abs(prevTail[k] - wsolaInput[off + k]);
    }
    if (sad < bestSad) {
      bestSad = sad;
      bestOff = off;
    }
  }

  return bestOff;
}

function stepWsola(rate) {
  // Fast 0ms-latency pass-through path at 1.0x
  if (rate <= 1.02) {
    if (!hasPrevTail) {
      if (wsolaInput.length === 0) return null;
      const take = Math.min(WSOLA_HOP_OUT, wsolaInput.length);
      const out = wsolaInput.slice(0, take);
      wsolaInput = wsolaInput.slice(take);
      return out;
    }

    // Smoothly transition out of WSOLA overlap back into 0ms pass-through
    if (wsolaInput.length < idealNextStart + WSOLA_OVERLAP) return null;
    const out = new Float32Array(WSOLA_OVERLAP);
    for (let k = 0; k < WSOLA_OVERLAP; k++) {
      const w = HANN_FADE[k];
      out[k] = prevTail[k] * (1 - w) + wsolaInput[idealNextStart + k] * w;
    }
    wsolaInput = wsolaInput.slice(idealNextStart + WSOLA_OVERLAP);
    prevTail.fill(0);
    hasPrevTail = false;
    idealNextStart = 0;
    return out;
  }

  // WSOLA pitch-preserving compression path for rate > 1.02x
  if (!hasPrevTail) {
    if (wsolaInput.length < WSOLA_WIN) return null;
    const out = wsolaInput.slice(0, WSOLA_HOP_OUT);
    prevTail.set(wsolaInput.subarray(WSOLA_HOP_OUT, WSOLA_WIN));
    hasPrevTail = true;
    idealNextStart = Math.round(WSOLA_HOP_OUT * rate);
    return out;
  }

  const minNeeded = idealNextStart + WSOLA_SEARCH + WSOLA_WIN;
  if (wsolaInput.length < minNeeded) return null;

  const minOff = Math.max(0, idealNextStart - WSOLA_SEARCH);
  const maxOff = Math.min(wsolaInput.length - WSOLA_WIN, idealNextStart + WSOLA_SEARCH);
  const bestOff = findBestOverlapOffset(minOff, maxOff);

  const out = new Float32Array(WSOLA_HOP_OUT);
  for (let k = 0; k < WSOLA_OVERLAP; k++) {
    const w = HANN_FADE[k];
    out[k] = prevTail[k] * (1 - w) + wsolaInput[bestOff + k] * w;
  }
  out.set(wsolaInput.subarray(bestOff + WSOLA_OVERLAP, bestOff + WSOLA_HOP_OUT), WSOLA_OVERLAP);

  prevTail.set(wsolaInput.subarray(bestOff + WSOLA_HOP_OUT, bestOff + WSOLA_WIN));
  idealNextStart = bestOff + Math.round(WSOLA_HOP_OUT * rate);

  const safeDrop = Math.max(0, idealNextStart - WSOLA_SEARCH);
  if (safeDrop > 0) {
    wsolaInput = wsolaInput.slice(safeDrop);
    idealNextStart -= safeDrop;
  }

  return out;
}

function pushFrameToWorklet(float32) {
  if (!playbackWorklet || float32.length === 0) return;
  triggerDucking();
  workletAvailableSamples += float32.length;
  const copy = new Float32Array(float32.length);
  copy.set(float32);
  playbackWorklet.port.postMessage({ type: 'push', samples: copy.buffer }, [copy.buffer]);
}

function drainPlaybackQueue() {
  if (!playbackWorklet) return;
  const lookaheadSamples = Math.round((DEFAULT_OUTPUT_RATE * WORKLET_LOOKAHEAD_MS) / 1000);

  while (workletAvailableSamples < lookaheadSamples) {
    const rate = computeEffectiveSpeed();
    const frame = stepWsola(rate);
    if (!frame) break;
    pushFrameToWorklet(frame);
  }
}

function flushWsolaTail() {
  if (!playbackWorklet) return;

  drainPlaybackQueue();

  const startPos = hasPrevTail ? Math.min(idealNextStart, wsolaInput.length) : 0;
  const remLen = wsolaInput.length - startPos;
  if (remLen > 0) {
    const tailOut = new Float32Array(remLen);
    tailOut.set(wsolaInput.subarray(startPos));
    if (hasPrevTail) {
      const blendLen = Math.min(WSOLA_OVERLAP, remLen);
      for (let k = 0; k < blendLen; k++) {
        const w = HANN_FADE[k];
        tailOut[k] = prevTail[k] * (1 - w) + tailOut[k] * w;
      }
    }
    pushFrameToWorklet(tailOut);
  } else if (hasPrevTail) {
    const fadeOut = new Float32Array(WSOLA_OVERLAP);
    for (let k = 0; k < WSOLA_OVERLAP; k++) {
      fadeOut[k] = prevTail[k] * (1 - HANN_FADE[k]);
    }
    pushFrameToWorklet(fadeOut);
  }

  wsolaInput = new Float32Array(0);
  prevTail.fill(0);
  hasPrevTail = false;
  idealNextStart = 0;

  // Ensure short final utterances start playing even if under prebufferSamples
  playbackWorklet.port.postMessage({ type: 'forceStart' });
}

function resetTailFlushTimer() {
  if (tailFlushTimer) {
    clearTimeout(tailFlushTimer);
  }
  tailFlushTimer = setTimeout(() => {
    tailFlushTimer = null;
    if (isRunning && (wsolaInput.length > 0 || hasPrevTail || workletAvailableSamples > 0)) {
      flushWsolaTail();
    }
  }, TAIL_FLUSH_DELAY_MS);
}

function trimEmergencyBudget() {
  const maxSamples = Math.floor((DEFAULT_OUTPUT_RATE * MAX_QUEUE_BUDGET_MS) / 1000);
  if (wsolaInput.length > maxSamples) {
    const drop = wsolaInput.length - maxSamples;
    wsolaInput = wsolaInput.slice(drop);
    prevTail.fill(0);
    hasPrevTail = false;
    idealNextStart = 0;
  }
}

function enqueueDubAudio(pcmBuffer, sampleRate) {
  if (!audioOutputEnabled || pcmBuffer.byteLength < 2 || !playbackWorklet) return;

  const int16 = new Int16Array(pcmBuffer);
  let incoming = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    incoming[i] = int16[i] / 32768.0;
  }

  if (sampleRate > 0 && sampleRate !== DEFAULT_OUTPUT_RATE) {
    incoming = downsampleBuffer(incoming, sampleRate, DEFAULT_OUTPUT_RATE);
  }

  const combined = new Float32Array(wsolaInput.length + incoming.length);
  combined.set(wsolaInput, 0);
  combined.set(incoming, wsolaInput.length);
  wsolaInput = combined;
  trimEmergencyBudget();

  resetTailFlushTimer();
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

  const modelName =
    config.modelName && config.modelName.trim()
      ? config.modelName.trim()
      : DEFAULT_MODEL_NAME;

  const setup = {
    model: modelName,
    generationConfig,
    sessionResumption: {
      handle: sessionResumptionHandle,
    },
  };

  if (config.sourceLangCode && config.sourceLangCode !== 'auto') {
    const langLabel = config.sourceLangName || config.sourceLangCode;
    setup.systemInstruction = {
      parts: [
        {
          text: `The primary spoken source language in the incoming audio is ${langLabel}. Prioritize accurate speech recognition and natural translation from ${langLabel}.`,
        },
      ],
    };
  }

  // Always keep transcriptions enabled on the stream so toggling subtitles or
  // dual-subtitles live never forces a WebSocket reconnect or pauses dubbing audio.
  setup.outputAudioTranscription = {};
  setup.inputAudioTranscription = {};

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
      const inTrans = serverContent?.inputTranscription ?? serverContent?.input_transcription;
      if (inTrans?.text && inTrans.text.trim()) {
        reportSourceCaption(inTrans.text.trim());
      }

      const outTrans = serverContent?.outputTranscription ?? serverContent?.output_transcription;
      if (outTrans?.text && outTrans.text.trim()) {
        reportCaption(outTrans.text.trim());
      }

      if (audioOutputEnabled) {
        const parts = serverContent?.modelTurn?.parts ?? serverContent?.model_turn?.parts ?? [];
        for (const part of parts) {
          const inline = part.inlineData ?? part.inline_data;
          if (!inline?.data) continue;
          const rate = parseSampleRate(inline.mimeType ?? inline.mime_type);
          const pcm = base64ToArrayBuffer(inline.data);
          enqueueDubAudio(pcm, rate);
        }

        if (serverContent?.turnComplete || serverContent?.turn_complete) {
          if (tailFlushTimer) {
            clearTimeout(tailFlushTimer);
            tailFlushTimer = null;
          }
          flushWsolaTail();
        }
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

    if (!lastServerError && event.code !== 1008 && sessionResumptionHandle && !triedResumption) {
      triedResumption = true;
      openWebSocket(activeConfig);
      return;
    }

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
  pendingNativeFloat = new Float32Array(0);
  resamplePhase = 0;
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
  if (playbackWorklet) {
    try {
      playbackWorklet.port.close();
      playbackWorklet.disconnect();
    } catch {}
    playbackWorklet = null;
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
  baseOrigVolume = normalizeVolume(config.origVolume, 0.15, 1.0);
  dubVolume = normalizeVolume(config.dubVolume, 1.0, 1.5);
  audioOutputEnabled = config.dubbingEnabled !== false;
  autoDuckEnabled = config.autoDuck !== false;
  autoSpeedEnabled = config.autoSpeed !== false;
  manualSpeed = clampSpeed(config.dubSpeed ?? 1.0);
  currentAutoSpeed = autoSpeedEnabled ? 1.0 : manualSpeed;
  lastReportedSpeed = currentAutoSpeed;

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
    monitorGainNode.gain.value = audioOutputEnabled ? baseOrigVolume : 1.0;
    sourceNode.connect(monitorGainNode);
    monitorGainNode.connect(inputAudioCtx.destination);

    dubGainNode = outputAudioCtx.createGain();
    dubGainNode.gain.value = dubVolume;
    dubGainNode.connect(outputAudioCtx.destination);

    // Output AudioWorklet ring buffer for click-free continuous playback
    await outputAudioCtx.audioWorklet.addModule('playback-processor.js');
    if (!isRunning || !outputAudioCtx) return;

    playbackWorklet = new AudioWorkletNode(outputAudioCtx, 'dub-playback-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    playbackWorklet.connect(dubGainNode);
    syncWorkletBufferingConfig();

    playbackWorklet.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.type !== 'level') return;
      workletAvailableSamples = msg.available || 0;
      if (!msg.active && getUnconsumedSampleCount() === 0) {
        scheduleDuckRestore();
        if (autoSpeedEnabled) {
          currentAutoSpeed = 1.0;
          maybeReportEffectiveSpeed(1.0);
        }
      }
      drainPlaybackQueue();
    };

    // Input capture AudioWorklet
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
      const resampled = appendAndResampleInput(rawFloat, nativeRate, TARGET_INPUT_RATE);
      if (resampled.length === 0) return;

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
      effectiveSpeed: autoSpeedEnabled ? Math.round(currentAutoSpeed * 20) / 20 : manualSpeed,
      dubbingEnabled: audioOutputEnabled,
      subtitlesEnabled: Boolean(activeConfig?.subtitlesEnabled),
    });
    return false;
  } else if (msg.type === 'OFFSCREEN_SET_MODE') {
    if (!activeConfig) return;

    if (typeof msg.dubbingEnabled === 'boolean') {
      audioOutputEnabled = msg.dubbingEnabled;
      activeConfig.dubbingEnabled = msg.dubbingEnabled;
      if (!audioOutputEnabled) {
        flushPlayback();
      }
      applyMonitorGain();
    }
    if (typeof msg.subtitlesEnabled === 'boolean') {
      activeConfig.subtitlesEnabled = msg.subtitlesEnabled;
    }
    if (typeof msg.dualSubtitles === 'boolean') {
      activeConfig.dualSubtitles = msg.dualSubtitles;
    }
    if (typeof msg.showCaptions === 'boolean') {
      activeConfig.showCaptions = msg.showCaptions;
    }
  } else if (msg.type === 'OFFSCREEN_SOURCE_LANG') {
    if (activeConfig && msg.sourceLangCode && activeConfig.sourceLangCode !== msg.sourceLangCode) {
      activeConfig.sourceLangCode = msg.sourceLangCode;
      activeConfig.sourceLangName = msg.sourceLangName || '';
      resetStreamForConfigChange();
    }
  } else if (msg.type === 'OFFSCREEN_UPDATE_MODEL') {
    if (activeConfig && msg.modelName && activeConfig.modelName !== msg.modelName) {
      activeConfig.modelName = msg.modelName;
      resetStreamForConfigChange();
    }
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
    if (typeof msg.origVolume === 'number') baseOrigVolume = normalizeVolume(msg.origVolume, baseOrigVolume, 1.0);
    if (typeof msg.dubVolume === 'number') dubVolume = normalizeVolume(msg.dubVolume, dubVolume, 1.5);
    if (typeof msg.autoDuck === 'boolean') autoDuckEnabled = msg.autoDuck;
    if (typeof msg.autoSpeed === 'boolean') autoSpeedEnabled = msg.autoSpeed;
    if (typeof msg.dubSpeed === 'number') manualSpeed = clampSpeed(msg.dubSpeed);
    syncWorkletBufferingConfig();
    if (!autoSpeedEnabled) {
      currentAutoSpeed = manualSpeed;
      maybeReportEffectiveSpeed(manualSpeed, true);
    } else {
      maybeReportEffectiveSpeed(currentAutoSpeed, true);
    }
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
    if (activeConfig && typeof msg.enabled === 'boolean') {
      activeConfig.showCaptions = msg.enabled;
    }
  }
});
