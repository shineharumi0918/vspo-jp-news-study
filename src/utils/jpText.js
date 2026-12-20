function escapeRegex(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 解析「漢字[かな]」振假名標記為渲染分段陣列。
 * 僅將漢字區塊後接 [平假名/片假名] 轉為 ruby，其餘文字原樣保留。
 */
export function parseRubySegments(rubyText = '') {
  const input = String(rubyText || '');
  if (!input) return [];
  const regex = /([\u4E00-\u9FFF々ヶ〆]+)\[([^\[\]]+)\]/g;
  const segments = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    segments.push({ type: 'ruby', base: match[1], reading: match[2] });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ type: 'text', value: input.slice(lastIndex) });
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
export function findRubyHighlightSegments(rubyText = '', word = '') {
  const { located = [], highlightSpans = [] } = mapRubyToHighlightSpans(rubyText, word);
  if (located.length === 0) return [];
  if (highlightSpans.length === 0) {
    return located.map((seg) =>
      seg.type === 'ruby'
        ? { type: 'ruby', base: seg.base, reading: seg.reading, highlight: false }
        : { type: 'text', value: seg.value, highlight: false }
    );
  }

  const out = [];
  for (const seg of located) {
    if (seg.type === 'ruby') {
      const overlaps = highlightSpans.some((sp) => seg.start < sp.end && seg.end > sp.start);
      out.push({ type: 'ruby', base: seg.base, reading: seg.reading, highlight: overlaps });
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
