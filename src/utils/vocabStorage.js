export const MASTERED_STORAGE_KEY_V2 = 'jp_study_mastered_vocab_v2';
export const LEGACY_MASTERED_KEY_V1 = 'jp_study_mastered_vocab_v1';
export const SRS_INTERVALS_DAYS = [1, 3, 7, 14, 30];

export function getLocalDateString(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDate(dateStr, days = 1) {
  const match = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const baseMs = match
    ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : Date.now();
  const target = new Date(baseMs + Math.round(Number(days) || 0) * 86400000);
  return target.toISOString().slice(0, 10);
}

export function getVocabKey(vocab) {
  const word = String(vocab?.word || '').trim();
  const reading = String(vocab?.reading || '').trim();
  const base = reading ? `${word}:${reading}` : word;
  const sourceType = vocab?.sourceType;
  if (sourceType === 'slang' || sourceType === 'grammar' || sourceType === 'custom') {
    return `${sourceType}:${base}`;
  }
  return base;
}

export function isVocabMastered(masteredMap, vocab) {
  if (!masteredMap || !vocab) return false;
  const key = getVocabKey(vocab);
  if (masteredMap[key]) return true;
  if (!vocab.sourceType || vocab.sourceType === 'news') {
    return Boolean(vocab.word && masteredMap[vocab.word]);
  }
  return false;
}

export function getSrsNextReviewDate(entry) {
  if (!entry) return '';
  if (entry.nextReviewAt) return entry.nextReviewAt;
  if (entry.masteredAt) return addDaysToDate(entry.masteredAt, SRS_INTERVALS_DAYS[0]);
  return '';
}

export function isVocabDue(entry, todayStr = getLocalDateString()) {
  const nextDate = getSrsNextReviewDate(entry);
  return Boolean(nextDate && nextDate <= todayStr);
}

export function loadMasteredVocab(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (!storage) return {};

  try {
    const rawV2 = storage.getItem(MASTERED_STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    }
  } catch {
    // 忽略損毀資料
  }

  // 相容舊版 v1（key 格式為 "news-YYYYMMDD-01:word"）
  try {
    const rawV1 = storage.getItem(LEGACY_MASTERED_KEY_V1);
    if (!rawV1) return {};
    const legacy = JSON.parse(rawV1);
    if (!legacy || typeof legacy !== 'object') return {};

    const migrated = {};
    const today = getLocalDateString();
    for (const [legacyKey, flag] of Object.entries(legacy)) {
      if (!flag) continue;
      const word = legacyKey.includes(':') ? legacyKey.split(':').slice(1).join(':') : legacyKey;
      const trimmed = word.trim();
      if (!trimmed) continue;
      migrated[trimmed] = {
        sourceType: 'news',
        word: trimmed,
        reading: '',
        jlpt: '',
        pos: '',
        tag: '',
        meaningZh: '',
        exampleJa: '',
        exampleZh: '',
        usageNote: '',
        masteredAt: today,
        srsLevel: 0,
        nextReviewAt: addDaysToDate(today, SRS_INTERVALS_DAYS[0]),
        reviewCount: 0,
      };
    }
    return migrated;
  } catch {
    return {};
  }
}

export function toggleMasteredVocabEntry(masteredMap, vocab, currentDate) {
  const key = getVocabKey(vocab);
  const next = { ...masteredMap };
  const isNews = !vocab?.sourceType || vocab.sourceType === 'news';

  if (next[key] || (isNews && vocab?.word && next[vocab.word])) {
    delete next[key];
    if (isNews && vocab?.word) delete next[vocab.word];
    return next;
  }

  const baseDate = currentDate || getLocalDateString();
  next[key] = {
    sourceType: vocab.sourceType || 'news',
    word: vocab.word || '',
    reading: vocab.reading || '',
    jlpt: vocab.jlpt || '',
    pos: vocab.pos || '',
    tag: vocab.tag || '',
    meaningZh: vocab.meaningZh || '',
    exampleJa: vocab.exampleJa || '',
    exampleRuby: vocab.exampleRuby || '',
    exampleZh: vocab.exampleZh || '',
    usageNote: vocab.usageNote || '',
    masteredAt: baseDate,
    srsLevel: 0,
    nextReviewAt: addDaysToDate(baseDate, SRS_INTERVALS_DAYS[0]),
    reviewCount: 0,
  };
  return next;
}

/**
 * 依間隔重複（SRS）評級更新複習等級與下次到期日。
 * rating: 'again'（忘了→1天） | 'hard'（模糊→維持間隔） | 'good'（記住了→進階）
 */
export function reviewVocabEntry(masteredMap, key, rating, todayStr = getLocalDateString()) {
  const existing = masteredMap?.[key];
  if (!existing) return masteredMap;

  const currentLevel = Math.max(0, Math.min(SRS_INTERVALS_DAYS.length - 1, Number(existing.srsLevel) || 0));
  let nextLevel = currentLevel;
  if (rating === 'again') {
    nextLevel = 0;
  } else if (rating === 'good') {
    nextLevel = Math.min(SRS_INTERVALS_DAYS.length - 1, currentLevel + 1);
  }

  const intervalDays = rating === 'again' ? SRS_INTERVALS_DAYS[0] : SRS_INTERVALS_DAYS[nextLevel];
  return {
    ...masteredMap,
    [key]: {
      ...existing,
      srsLevel: nextLevel,
      nextReviewAt: addDaysToDate(todayStr, intervalDays),
      lastReviewedAt: todayStr,
      reviewCount: (Number(existing.reviewCount) || 0) + 1,
    },
  };
}

export function buildBackupPayload({ memberWeights, masteredVocab, studyPrefs }) {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    memberWeights: memberWeights || {},
    masteredVocab: masteredVocab || {},
    studyPrefs: studyPrefs || {},
  };
}

export function parseBackupPayload(rawText) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('備份檔格式錯誤：必須為 JSON 物件');
  }

  const hasKnownKey =
    'memberWeights' in parsed || 'masteredVocab' in parsed || 'studyPrefs' in parsed;
  if (!hasKnownKey) {
    throw new Error('備份檔缺少可還原的學習資料欄位');
  }

  let memberWeights = null;
  if (parsed.memberWeights && typeof parsed.memberWeights === 'object' && !Array.isArray(parsed.memberWeights)) {
    memberWeights = {};
    for (const [id, val] of Object.entries(parsed.memberWeights)) {
      const num = Number(val);
      if (!Number.isNaN(num)) {
        memberWeights[id] = Math.max(0, Math.min(10, Math.round(num)));
      }
    }
  }

  const masteredVocab =
    parsed.masteredVocab && typeof parsed.masteredVocab === 'object' && !Array.isArray(parsed.masteredVocab)
      ? parsed.masteredVocab
      : null;

  let studyPrefs = null;
  if (parsed.studyPrefs && typeof parsed.studyPrefs === 'object' && !Array.isArray(parsed.studyPrefs)) {
    studyPrefs = {};
    for (const k of ['showReadings', 'hideMeanings', 'slowSpeech', 'darkMode', 'muted']) {
      if (typeof parsed.studyPrefs[k] === 'boolean') {
        studyPrefs[k] = parsed.studyPrefs[k];
      }
    }
    if (typeof parsed.studyPrefs.volume === 'number' && !Number.isNaN(parsed.studyPrefs.volume)) {
      studyPrefs.volume = Math.max(0, Math.min(100, Math.round(parsed.studyPrefs.volume)));
    }
    if (parsed.studyPrefs.weightMode === 'max' || parsed.studyPrefs.weightMode === 'sum') {
      studyPrefs.weightMode = parsed.studyPrefs.weightMode;
    }
  }

  return { memberWeights, masteredVocab, studyPrefs };
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildAnkiCsv(entries) {
  const header = ['Front', 'Back', 'JLPT', 'POS', 'ExampleJa', 'ExampleZh', 'MasteredAt', 'Tags'];
  const rows = entries.map((entry) => {
    const front = entry.reading ? `${entry.word}（${entry.reading}）` : entry.word;
    const sourceType = entry.sourceType || 'news';
    const tags = [
      sourceType === 'slang'
        ? 'vspo-slang'
        : sourceType === 'grammar'
          ? 'vspo-grammar'
          : sourceType === 'custom'
            ? 'custom'
            : 'news',
      entry.jlpt || '',
      entry.tag || '',
    ]
      .filter(Boolean)
      .join(' ');

    return [
      front,
      entry.meaningZh || '',
      entry.jlpt || '',
      entry.pos || entry.tag || '',
      entry.exampleJa || '',
      entry.exampleZh || '',
      entry.masteredAt || '',
      tags,
    ].map(escapeCsvCell);
  });

  return `\uFEFF${[header.join(','), ...rows.map((r) => r.join(','))].join('\r\n')}`;
}
