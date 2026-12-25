function escapeRegex(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RUBY_READING_RE = /^[\u3040-\u309F\u30A0-\u30FFー・]+$/;
const PURE_KANJI_GLOSS_RE = /^[\u4E00-\u9FFF々]{1,4}$/;
const TRAILING_KANJI_RE = /([\u4E00-\u9FFF々ヶ〆]+)$/;
const TRAILING_ALNUM_RE = /([A-Za-zＡ-Ｚａ-ｚ][A-Za-z0-9Ａ-Ｚａ-ｚ０-９]*)$/;
const TRAILING_KANA_RE = /([\u3040-\u309F\u30A0-\u30FFー]+)$/;
const PREV_COMPOUND_RE = /([\u4E00-\u9FFF々ヶ〆]+)([\u3040-\u309F\u30A0-\u30FFー]+)$/;
const COUNTER_GETSU_RE = /([0-9０-９一二三四五六七八九十]+(?:か|ヶ|ヵ|箇))月(?!\[)/g;
const NON_COMPOUND_PARTICLES = new Set(['を', 'が', 'は', 'へ', 'で', 'も']);

function toHiragana(text = '') {
  return String(text || '').replace(/[\u30A1-\u30F6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

function normalizeCounterRuby(input = '') {
  if (!input.includes('[')) return input;
  return input.replace(COUNTER_GETSU_RE, '$1月[げつ]');
}

function getWordKanjiStemReading(word = '', wordReading = '') {
  const cleanWord = String(word || '').trim();
  const cleanReading = toHiragana(String(wordReading || '').trim());
  if (!cleanWord || !cleanReading) return '';
  const trailingKana = cleanWord.match(TRAILING_KANA_RE)?.[1] || '';
  if (!trailingKana) return cleanReading;
  const trailingHira = toHiragana(trailingKana);
  if (cleanReading.endsWith(trailingHira) && cleanReading.length > trailingHira.length) {
    return cleanReading.slice(0, -trailingHira.length);
  }
  return cleanReading;
}

function pushTextSegment(segments, value) {
  if (!value) return;
  const prev = segments[segments.length - 1];
  if (prev && prev.type === 'text') {
    prev.value += value;
  } else {
    segments.push({ type: 'text', value });
  }
}

/**
 * 解析「漢字[かな]」振假名標記為渲染分段陣列。
 * 除標準「漢字[かな]」外，亦容錯交ぜ書き與送假名混合標記
 * （例如 漏えい[ろうえい] → 漏[ろう]+えい、切り抜き[きりぬき] → 切[き]+り+抜[ぬ]+き）。
 */
export function parseRubySegments(rubyText = '') {
  const input = normalizeCounterRuby(String(rubyText || ''));
  if (!input) return [];
  const regex = /\[([^\[\]]+)\]/g;
  const segments = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(input)) !== null) {
    const before = input.slice(lastIndex, match.index);
    const reading = match[1];
    lastIndex = regex.lastIndex;

    if (!RUBY_READING_RE.test(reading)) {
      // 清除模型誤寫的漢字注釋括號（例如 タレット[砲塔]、マジ[真剣]、やばい[危]），保留 [01:23] 等非純漢字標記
      if (PURE_KANJI_GLOSS_RE.test(reading)) {
        pushTextSegment(segments, before);
      } else {
        pushTextSegment(segments, before + match[0]);
      }
      continue;
    }

    const kanjiEnd = before.match(TRAILING_KANJI_RE);
    if (kanjiEnd) {
      let cursor = before.length - kanjiEnd[1].length;
      let curKanji = kanjiEnd[1];
      let remReading = reading;
      const built = [];

      // 容錯「切り抜[きりぬ]き」「酔っ払[よっぱら]い」這類讀音放在末漢字後的複合詞標記
      while (cursor > 0) {
        const prevCompound = before.slice(0, cursor).match(PREV_COMPOUND_RE);
        if (!prevCompound) break;
        const [, prevKanji, midKana] = prevCompound;
        if (NON_COMPOUND_PARTICLES.has(midKana)) break;
        const midHira = toHiragana(midKana);
        const remHira = toHiragana(remReading);
        const maxPos = remHira.length - curKanji.length - midHira.length;
        if (maxPos < prevKanji.length) break;
        const splitPos = remHira.lastIndexOf(midHira, maxPos);
        if (splitPos < prevKanji.length) break;

        const rightReading = remReading.slice(splitPos + midKana.length);
        built.push({ type: 'ruby', base: curKanji, reading: rightReading });
        built.push({ type: 'text', value: midKana });
        remReading = remReading.slice(0, splitPos);
        curKanji = prevKanji;
        cursor -= prevKanji.length + midKana.length;
      }

      built.push({ type: 'ruby', base: curKanji, reading: remReading });
      pushTextSegment(segments, before.slice(0, cursor));
      for (let i = built.length - 1; i >= 0; i -= 1) {
        if (built[i].type === 'text') pushTextSegment(segments, built[i].value);
        else segments.push(built[i]);
      }
      continue;
    }

    // 支援英文縮寫標音（例如 EV[いーぶい]、CP[シーピー]、FF[エフエフ]）
    const alnumEnd = before.match(TRAILING_ALNUM_RE);
    if (alnumEnd) {
      const base = alnumEnd[1];
      pushTextSegment(segments, before.slice(0, before.length - base.length));
      segments.push({ type: 'ruby', base, reading });
      continue;
    }

    const kanaEnd = before.match(TRAILING_KANA_RE);
    if (kanaEnd) {
      const trailingKana = kanaEnd[1];
      const beforeKana = before.slice(0, before.length - trailingKana.length);
      const readingHira = toHiragana(reading);
      const trailingHira = toHiragana(trailingKana);
      const kanjiBeforeKana = beforeKana.match(TRAILING_KANJI_RE);

      if (
        kanjiBeforeKana &&
        readingHira.endsWith(trailingHira) &&
        readingHira.length > trailingHira.length
      ) {
        let cursor = beforeKana.length - kanjiBeforeKana[1].length;
        let curKanji = kanjiBeforeKana[1];
        let remReading = reading.slice(0, reading.length - trailingKana.length);
        const built = [{ type: 'text', value: trailingKana }];

        while (cursor > 0) {
          const prevCompound = before.slice(0, cursor).match(PREV_COMPOUND_RE);
          if (!prevCompound) break;
          const [, prevKanji, midKana] = prevCompound;
          const midHira = toHiragana(midKana);
          const remHira = toHiragana(remReading);
          const maxPos = remHira.length - curKanji.length - midHira.length;
          if (maxPos < prevKanji.length) break;
          const splitPos = remHira.lastIndexOf(midHira, maxPos);
          if (splitPos < prevKanji.length) break;

          const rightReading = remReading.slice(splitPos + midKana.length);
          built.push({ type: 'ruby', base: curKanji, reading: rightReading });
          built.push({ type: 'text', value: midKana });
          remReading = remReading.slice(0, splitPos);
          curKanji = prevKanji;
          cursor -= prevKanji.length + midKana.length;
        }

        const prefixChar = cursor > 0 ? before[cursor - 1] : '';
        if (
          (prefixChar === 'お' || prefixChar === 'ご') &&
          toHiragana(remReading).startsWith(prefixChar) &&
          remReading.length - 1 >= curKanji.length
        ) {
          remReading = remReading.slice(1);
        }

        built.push({ type: 'ruby', base: curKanji, reading: remReading });
        pushTextSegment(segments, before.slice(0, cursor));
        for (let i = built.length - 1; i >= 0; i -= 1) {
          if (built[i].type === 'text') pushTextSegment(segments, built[i].value);
          else segments.push(built[i]);
        }
        continue;
      }

      if (trailingHira.endsWith(readingHira)) {
        pushTextSegment(segments, before);
        continue;
      }

      // 去除已標音動詞後方的重複整詞讀音（例如 言[い]われた[いわれた]、知[し]った[しった]）
      const prevSeg = segments[segments.length - 1];
      if (
        !beforeKana &&
        prevSeg?.type === 'ruby' &&
        readingHira.endsWith(toHiragana(prevSeg.reading) + trailingHira)
      ) {
        pushTextSegment(segments, before);
        continue;
      }

      if (kanjiBeforeKana && trailingKana.length <= 4) {
        const base = kanjiBeforeKana[1] + trailingKana;
        pushTextSegment(segments, before.slice(0, before.length - base.length));
        segments.push({ type: 'ruby', base, reading });
        continue;
      }

      // 容錯模型漏寫漢字直接輸出 [かな]（例如 の[なか]から → のなかから）
      pushTextSegment(segments, before + reading);
      continue;
    }

    // 容錯緊接在標音後的孤立 [かな]（例如 空[そら][と]べたり → 空[そら]とべたり；重複讀音則略過）
    const prevSeg = segments[segments.length - 1];
    if (!before && prevSeg?.type === 'ruby' && toHiragana(prevSeg.reading) === toHiragana(reading)) {
      continue;
    }
    pushTextSegment(segments, before + reading);
  }

  if (lastIndex < input.length) {
    pushTextSegment(segments, input.slice(lastIndex));
  }
  return segments;
}

/**
 * 在日文例句中找出目標單字（含動詞／い形容詞活用變化）並切分為高亮片段。
 */
export function findHighlightMatches(sentence = '', word = '') {
  const text = String(sentence || '');
  const target = String(word || '').trim();
  if (!text) return [];
  if (!target) return [{ text, highlight: false }];

  if (text.includes(target)) {
    const parts = text.split(target);
    const segments = [];
    parts.forEach((part, idx) => {
      if (part) segments.push({ text: part, highlight: false });
      if (idx < parts.length - 1) segments.push({ text: target, highlight: true });
    });
    return segments;
  }

  // 動詞／い形容詞詞幹活用比對（例如 見極める→見極めた、深刻化する→深刻化して、高い→高かった）
  let stem = '';
  if (target.endsWith('する') && target.length >= 3) {
    stem = target.slice(0, -2);
  } else if (/[うくぐすつぬぶむるい]$/.test(target) && target.length >= 2) {
    stem = target.slice(0, -1);
  }

  if (!stem || !text.includes(stem)) {
    return [{ text, highlight: false }];
  }

  const regex = new RegExp(`${escapeRegex(stem)}[ぁ-ん]{0,5}`, 'g');
  const segments = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), highlight: false });
    }
    segments.push({ text: match[0], highlight: true });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), highlight: false });
  }
  return segments.length > 0 ? segments : [{ text, highlight: false }];
}

function mapRubyToHighlightSpans(rubyText = '', word = '') {
  const rubySegments = parseRubySegments(rubyText);
  if (rubySegments.length === 0) return { rubySegments: [], highlightSpans: [] };

  let cursor = 0;
  const located = rubySegments.map((seg) => {
    const plain = seg.type === 'ruby' ? seg.base : seg.value;
    const start = cursor;
    const end = cursor + plain.length;
    cursor = end;
    return { ...seg, start, end };
  });

  const baseText = located.map((s) => (s.type === 'ruby' ? s.base : s.value)).join('');
  const matches = findHighlightMatches(baseText, word);

  const highlightSpans = [];
  let pos = 0;
  for (const m of matches) {
    const nextPos = pos + m.text.length;
    if (m.highlight) {
      highlightSpans.push({ start: pos, end: nextPos });
    }
    pos = nextPos;
  }

  return { located, highlightSpans };
}

/**
 * 結合「漢字[かな]」振假名與目標單字高亮（含動詞／形容詞活用），
 * 回傳可直接渲染 <ruby> 並標示 highlight 的分段陣列。
 */
export function findRubyHighlightSegments(rubyText = '', word = '', wordReading = '') {
  const { located = [], highlightSpans = [] } = mapRubyToHighlightSpans(rubyText, word);
  if (located.length === 0) return [];
  if (highlightSpans.length === 0) {
    return located.map((seg) =>
      seg.type === 'ruby'
        ? { type: 'ruby', base: seg.base, reading: seg.reading, highlight: false }
        : { type: 'text', value: seg.value, highlight: false }
    );
  }

  const targetStemReading = getWordKanjiStemReading(word, wordReading);
  const out = [];
  for (const seg of located) {
    if (seg.type === 'ruby') {
      const matchingSpan = highlightSpans.find((sp) => seg.start < sp.end && seg.end > sp.start);
      // 若前一個未標音漢字被後方 [讀音] 誤吞（例如「年見極[みきわ]」搭配 word=見極める），依目標讀音拆開前綴
      if (
        matchingSpan &&
        matchingSpan.start > seg.start &&
        targetStemReading &&
        toHiragana(seg.reading) === targetStemReading
      ) {
        const splitOffset = matchingSpan.start - seg.start;
        out.push({ type: 'text', value: seg.base.slice(0, splitOffset), highlight: false });
        out.push({
          type: 'ruby',
          base: seg.base.slice(splitOffset),
          reading: seg.reading,
          highlight: true,
        });
        continue;
      }
      out.push({ type: 'ruby', base: seg.base, reading: seg.reading, highlight: Boolean(matchingSpan) });
      continue;
    }

    // 純文字片段依高亮邊界精確切割
    let idx = seg.start;
    const relevant = highlightSpans.filter((sp) => seg.start < sp.end && seg.end > sp.start);
    for (const sp of relevant) {
      const hStart = Math.max(seg.start, sp.start);
      const hEnd = Math.min(seg.end, sp.end);
      if (hStart > idx) {
        out.push({ type: 'text', value: seg.value.slice(idx - seg.start, hStart - seg.start), highlight: false });
      }
      if (hEnd > hStart) {
        out.push({ type: 'text', value: seg.value.slice(hStart - seg.start, hEnd - seg.start), highlight: true });
      }
      idx = Math.max(idx, hEnd);
    }
    if (idx < seg.end) {
      out.push({ type: 'text', value: seg.value.slice(idx - seg.start), highlight: false });
    }
  }

  return out;
}

/**
 * 將「漢字[かな]」例句中的目標生詞（包含其振假名讀音）完整替換為【＿＿】，
 * 保留其餘非答案漢字的振假名，避免洩漏答案讀音。
 */
export function maskTargetInRubySentence(rubyText = '', word = '') {
  const { located = [], highlightSpans = [] } = mapRubyToHighlightSpans(rubyText, word);
  if (located.length === 0 || highlightSpans.length === 0) return null;

  const emittedSpans = new Set();
  const parts = [];

  for (const seg of located) {
    if (seg.type === 'ruby') {
      const spanIdx = highlightSpans.findIndex((sp) => seg.start < sp.end && seg.end > sp.start);
      if (spanIdx >= 0) {
        if (!emittedSpans.has(spanIdx)) {
          emittedSpans.add(spanIdx);
          parts.push('【＿＿】');
        }
      } else {
        parts.push(`${seg.base}[${seg.reading}]`);
      }
      continue;
    }

    let idx = seg.start;
    for (let spanIdx = 0; spanIdx < highlightSpans.length; spanIdx += 1) {
      const sp = highlightSpans[spanIdx];
      if (!(seg.start < sp.end && seg.end > sp.start)) continue;
      const hStart = Math.max(seg.start, sp.start);
      const hEnd = Math.min(seg.end, sp.end);
      if (hStart > idx) {
        parts.push(seg.value.slice(idx - seg.start, hStart - seg.start));
      }
      if (!emittedSpans.has(spanIdx)) {
        emittedSpans.add(spanIdx);
        parts.push('【＿＿】');
      }
      idx = Math.max(idx, hEnd);
    }
    if (idx < seg.end) {
      parts.push(seg.value.slice(idx - seg.start));
    }
  }

  return parts.join('');
}

/**
 * 依據 ISO 發布時間即時計算相對時間，舊資料無 publishedAt 時退回使用 fallbackHoursAgo。
 */
export function formatRelativeHours(publishedAt, fallbackHoursAgo = 1, nowMs = Date.now()) {
  if (publishedAt) {
    const parsedMs = new Date(publishedAt).getTime();
    if (!Number.isNaN(parsedMs)) {
      const diffHours = Math.max(0, Math.floor((nowMs - parsedMs) / 3600000));
      if (diffHours < 1) return '剛剛發布';
      if (diffHours < 24) return `${diffHours} 小時前發布`;
      return `${Math.floor(diffHours / 24)} 天前發布`;
    }
  }
  const safeHours = Math.max(1, Math.round(Number(fallbackHoursAgo) || 1));
  return `${safeHours} 小時前發布`;
}
