import { findHighlightMatches, maskTargetInRubySentence } from './jpText.js';
import { getLocalDateString, isVocabDue } from './vocabStorage.js';

function shuffleArray(list, rng = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 依 SRS 急迫度分桶排序（到期優先 → 低熟練度／新收錄 → 已熟練），同桶內隨機洗牌。
 */
export function prioritizeQuizTargets(entries = [], { todayStr = getLocalDateString(), rng = Math.random } = {}) {
  const dueBucket = [];
  const weakBucket = [];
  const steadyBucket = [];

  for (const entry of entries) {
    if (!entry) continue;
    if (isVocabDue(entry, todayStr)) {
      dueBucket.push(entry);
    } else if ((Number(entry.srsLevel) || 0) === 0) {
      weakBucket.push(entry);
    } else {
      steadyBucket.push(entry);
    }
  }

  return [
    ...shuffleArray(dueBucket, rng),
    ...shuffleArray(weakBucket, rng),
    ...shuffleArray(steadyBucket, rng),
  ];
}

/**
 * 將答錯題目重新洗牌選項並標記為本輪錯題重考題。
 */
export function buildRetryQuestion(question, retrySeq = 1, rng = Math.random) {
  if (!question) return null;
  return {
    ...question,
    id: `${question.id}-retry-${retrySeq}`,
    isRetry: true,
    options: shuffleArray(question.options || [], rng),
  };
}

/**
 * 將日文例句中的目標生詞（含動詞／形容詞活用）替換為克漏字填空【＿＿】。
 */
export function maskTargetInSentence(sentence = '', word = '') {
  const segments = findHighlightMatches(sentence, word);
  const hasMatch = segments.some((s) => s.highlight);
  if (!hasMatch) return null;
  return segments.map((s) => (s.highlight ? '【＿＿】' : s.text)).join('');
}

/**
 * 以零外部 API 方式，由複習本與當日資料建構主動回憶四選一測驗題組。
 * mode: 'cloze'（例句克漏字／看詞選義） | 'listening'（盲聽 TTS 選中文）
 */
export function buildQuizQuestions(
  targetEntries = [],
  distractorPool = [],
  { mode = 'cloze', maxCount = 8, rng = Math.random, todayStr = getLocalDateString() } = {}
) {
  const validTargets = (targetEntries || []).filter((e) => e && e.word && e.meaningZh);
  if (validTargets.length === 0) return [];

  const allPool = [];
  const seenMeaning = new Set();
  for (const item of [...validTargets, ...(distractorPool || [])]) {
    if (!item?.word || !item?.meaningZh) continue;
    const key = `${item.word}::${item.meaningZh}`;
    if (seenMeaning.has(key)) continue;
    seenMeaning.add(key);
    allPool.push(item);
  }

  const selected = prioritizeQuizTargets(validTargets, { todayStr, rng }).slice(0, maxCount);

  return selected.map((entry, idx) => {
    const others = shuffleArray(
      allPool.filter(
        (cand) => cand.word !== entry.word && cand.meaningZh !== entry.meaningZh
      ),
      rng
    ).slice(0, 3);

    const clozeSentence =
      mode === 'cloze' && entry.exampleJa
        ? maskTargetInSentence(entry.exampleJa, entry.word)
        : null;
    const clozeRuby =
      clozeSentence && entry.exampleRuby && entry.exampleRuby.includes('[')
        ? maskTargetInRubySentence(entry.exampleRuby, entry.word)
        : null;

    // 有例句克漏字時選日文目標詞；無例句或聽力模式則選中文釋義
    const isClozeWordChoice = Boolean(clozeSentence);
    const correctText = isClozeWordChoice
      ? entry.reading
        ? `${entry.word}（${entry.reading}）`
        : entry.word
      : entry.meaningZh;

    const rawOptions = [
      {
        id: 'correct',
        label: correctText,
        isCorrect: true,
      },
      ...others.map((o, i) => ({
        id: `d-${i}`,
        label: isClozeWordChoice
          ? o.reading
            ? `${o.word}（${o.reading}）`
            : o.word
          : o.meaningZh,
        isCorrect: false,
      })),
    ];

    const options = shuffleArray(rawOptions, rng);

    return {
      id: `q-${idx}-${entry.key || entry.word}`,
      entryKey: entry.key || null,
      isRetry: false,
      word: entry.word,
      reading: entry.reading || '',
      jlpt: entry.jlpt || '',
      pos: entry.pos || '',
      tag: entry.tag || '',
      usageNote: entry.usageNote || '',
      meaningZh: entry.meaningZh,
      exampleJa: entry.exampleJa || '',
      exampleRuby: entry.exampleRuby || '',
      exampleZh: entry.exampleZh || '',
      sourceType: entry.sourceType || 'news',
      questionType: isClozeWordChoice ? 'cloze' : mode === 'listening' ? 'listening' : 'meaning',
      promptText: isClozeWordChoice ? clozeSentence : entry.word,
      promptRuby: isClozeWordChoice ? clozeRuby || '' : '',
      promptHint: isClozeWordChoice ? entry.exampleZh || entry.meaningZh : '',
      speakText:
        mode === 'listening'
          ? entry.exampleJa || entry.reading || entry.word
          : entry.reading || entry.word,
      options,
    };
  });
}
