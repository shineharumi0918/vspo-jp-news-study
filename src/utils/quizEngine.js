import { findHighlightMatches, maskTargetInRubySentence } from './jpText.js';

function shuffleArray(list, rng = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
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
  { mode = 'cloze', maxCount = 8, rng = Math.random } = {}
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

  const selected = shuffleArray(validTargets, rng).slice(0, maxCount);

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
      word: entry.word,
      reading: entry.reading || '',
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
