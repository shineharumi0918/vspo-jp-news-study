const PREFERRED_JA_VOICE_PATTERNS = [
  /nanami/i,
  /keita/i,
  /google\s*日本語/i,
  /google\s*japanese/i,
  /kyoko/i,
  /otoya/i,
  /o-ren/i,
  /haruka/i,
  /ayumi/i,
  /ichiro/i,
];

let cachedVoices = [];
let listenerAttached = false;
const statusSubscribers = new Set();
let activeSpeakingId = null;
let activeQueueId = null;
let activeUtteranceSeq = 0;
const speakingSubscribers = new Set();
const queueSubscribers = new Set();

function setActiveSpeakingId(nextId) {
  if (activeSpeakingId === nextId) return;
  activeSpeakingId = nextId;
  for (const cb of speakingSubscribers) {
    cb(activeSpeakingId);
  }
}

function setActiveQueueId(nextId) {
  if (activeQueueId === nextId) return;
  activeQueueId = nextId;
  for (const cb of queueSubscribers) {
    cb(activeQueueId);
  }
}

export function getActiveSpeakingId() {
  return activeSpeakingId;
}

export function subscribeActiveSpeakingId(listener) {
  speakingSubscribers.add(listener);
  return () => {
    speakingSubscribers.delete(listener);
  };
}

export function getActiveQueueId() {
  return activeQueueId;
}

export function subscribeActiveQueueId(listener) {
  queueSubscribers.add(listener);
  return () => {
    queueSubscribers.delete(listener);
  };
}

export function isTtsSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function isJapaneseVoice(voice) {
  if (!voice) return false;
  const lang = String(voice.lang || '').trim().toLowerCase();
  const name = String(voice.name || '').trim();
  if (/^ja([-_]|$)/.test(lang)) return true;
  return /japanese|日本語/i.test(name);
}

export function selectJapaneseVoice(voices = []) {
  const jaVoices = (voices || []).filter(isJapaneseVoice);
  if (jaVoices.length === 0) return null;

  for (const pattern of PREFERRED_JA_VOICE_PATTERNS) {
    const preferred = jaVoices.find((v) => pattern.test(v.name || ''));
    if (preferred) return preferred;
  }

  return jaVoices.find((v) => /^ja[-_]jp$/i.test(v.lang || '')) || jaVoices[0];
}

function refreshVoices() {
  if (!isTtsSupported()) return [];
  try {
    cachedVoices = window.speechSynthesis.getVoices() || [];
  } catch {
    cachedVoices = [];
  }
  return cachedVoices;
}

function notifySubscribers() {
  const status = getTtsStatus();
  for (const cb of statusSubscribers) {
    cb(status);
  }
}

function attachVoiceListener() {
  if (!isTtsSupported() || listenerAttached) return;
  listenerAttached = true;
  refreshVoices();
  try {
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      refreshVoices();
      notifySubscribers();
    });
  } catch {
    window.speechSynthesis.onvoiceschanged = () => {
      refreshVoices();
      notifySubscribers();
    };
  }
}

export function getTtsStatus() {
  if (!isTtsSupported()) {
    return { supported: false, hasJapaneseVoice: false, voiceName: null, voicesLoaded: true };
  }
  attachVoiceListener();
  const voices = cachedVoices.length > 0 ? cachedVoices : refreshVoices();
  const jaVoice = selectJapaneseVoice(voices);
  return {
    supported: true,
    hasJapaneseVoice: Boolean(jaVoice),
    voiceName: jaVoice?.name || null,
    voicesLoaded: voices.length > 0,
  };
}

export function subscribeTtsStatus(listener) {
  if (!isTtsSupported()) return () => {};
  attachVoiceListener();
  statusSubscribers.add(listener);
  return () => {
    statusSubscribers.delete(listener);
  };
}

export function ensureJapaneseVoice(timeoutMs = 700) {
  if (!isTtsSupported()) return Promise.resolve(null);
  attachVoiceListener();

  const existing = selectJapaneseVoice(refreshVoices());
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged);
      } catch {
        // ignore
      }
      resolve(selectJapaneseVoice(refreshVoices()));
    };

    const onVoicesChanged = () => {
      if (refreshVoices().length > 0) {
        finish();
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    try {
      window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged);
    } catch {
      finish();
    }
  });
}

export function stopSpeaking() {
  activeUtteranceSeq += 1;
  setActiveSpeakingId(null);
  setActiveQueueId(null);
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // 忽略瀏覽器語音引擎例外
  }
}

const INLINE_RUBY_BRACKET_RE = /\[[\u3040-\u309F\u30A0-\u30FFー・\u4E00-\u9FFF々]+\]/g;

/**
 * 清除日文朗讀字串中誤混入的內嵌振假名括號（例如 不祥事[ふしょうじ] → 不祥事），
 * 避免語音引擎把漢字與平假名重複唸兩次。
 */
export function sanitizeTtsText(text = '') {
  return String(text || '')
    .replace(INLINE_RUBY_BRACKET_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampVolume(vol) {
  const num = Number(vol);
  if (Number.isNaN(num)) return 1.0;
  return Math.max(0, Math.min(1, num));
}

export async function speakJapanese(
  text,
  { id = null, rate = 1.0, volume = 1.0, onStart, onEnd, onNoVoice } = {}
) {
  const cleanText = sanitizeTtsText(text);
  if (!isTtsSupported() || !cleanText) {
    if (onEnd) onEnd();
    return { ok: false, reason: 'unsupported' };
  }

  const seq = ++activeUtteranceSeq;
  setActiveQueueId(null);
  if (id !== null) {
    setActiveSpeakingId(id);
  }

  const jaVoice = await ensureJapaneseVoice();
  if (seq !== activeUtteranceSeq) {
    return { ok: false, reason: 'superseded' };
  }

  if (!jaVoice) {
    setActiveSpeakingId(null);
    if (onEnd) onEnd();
    if (onNoVoice) onNoVoice(cleanText);
    return { ok: false, reason: 'no-ja-voice' };
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.voice = jaVoice;
    utterance.lang = jaVoice.lang || 'ja-JP';
    utterance.rate = rate;
    utterance.volume = clampVolume(volume);

    const handleFinish = () => {
      if (seq === activeUtteranceSeq) {
        setActiveSpeakingId(null);
      }
      if (onEnd) onEnd();
    };

    if (onStart) utterance.onstart = onStart;
    utterance.onend = handleFinish;
    utterance.onerror = handleFinish;

    window.speechSynthesis.speak(utterance);
    return { ok: true, voiceName: jaVoice.name };
  } catch {
    if (seq === activeUtteranceSeq) {
      setActiveSpeakingId(null);
    }
    if (onEnd) onEnd();
    return { ok: false, reason: 'error' };
  }
}

export async function playTtsQueue(
  queueId,
  items = [],
  { rate = 1.0, volume = 1.0, onNoVoice } = {}
) {
  const validItems = (items || [])
    .map((item) => (item ? { ...item, text: sanitizeTtsText(item.text) } : null))
    .filter((item) => item && item.text);
  if (!isTtsSupported() || validItems.length === 0) {
    return { ok: false, reason: 'empty' };
  }

  const seq = ++activeUtteranceSeq;
  setActiveQueueId(queueId);

  const jaVoice = await ensureJapaneseVoice();
  if (seq !== activeUtteranceSeq) {
    return { ok: false, reason: 'superseded' };
  }

  if (!jaVoice) {
    setActiveQueueId(null);
    setActiveSpeakingId(null);
    if (onNoVoice) onNoVoice(String(validItems[0].text));
    return { ok: false, reason: 'no-ja-voice' };
  }

  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }

  const safeVolume = clampVolume(volume);

  for (const item of validItems) {
    if (seq !== activeUtteranceSeq) {
      return { ok: false, reason: 'superseded' };
    }
    setActiveSpeakingId(item.id || null);

    await new Promise((resolve) => {
      try {
        const utterance = new SpeechSynthesisUtterance(String(item.text));
        utterance.voice = jaVoice;
        utterance.lang = jaVoice.lang || 'ja-JP';
        utterance.rate = rate;
        utterance.volume = safeVolume;
        utterance.onend = () => resolve();
        utterance.onerror = () => resolve();
        window.speechSynthesis.speak(utterance);
      } catch {
        resolve();
      }
    });

    if (seq !== activeUtteranceSeq) {
      return { ok: false, reason: 'superseded' };
    }

    const pauseMs = Number(item.pauseAfterMs) || 0;
    if (pauseMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }

  if (seq === activeUtteranceSeq) {
    setActiveSpeakingId(null);
    setActiveQueueId(null);
  }
  return { ok: true, voiceName: jaVoice.name };
}

export function buildGoogleTranslateAudioLink(text) {
  return `https://translate.google.com/?sl=ja&tl=zh-TW&text=${encodeURIComponent(sanitizeTtsText(text))}&op=translate`;
}

export function parseTimestampToSeconds(timestamp = '') {
  const match = String(timestamp).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  if (match[3] !== undefined) {
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}
