import { decodeHtmlEntities } from './rssParser.mjs';
import { formatSecondsDuration } from './vspoMatcher.mjs';

const SHORTS_TITLE_PATTERN = /(?:^|[\s#＃【\[（(])shorts?(?:$|[\s#＃】\]）)])/i;
const SHORTS_DESC_PATTERN = /#shorts?\b/i;

export function isYouTubeShortClip({ title = '', description = '', durationSeconds = 0 } = {}) {
  if (Number(durationSeconds) > 0 && Number(durationSeconds) < 60) {
    return true;
  }
  return SHORTS_TITLE_PATTERN.test(String(title)) || SHORTS_DESC_PATTERN.test(String(description));
}

export function parseTimestampSeconds(timestamp = '') {
  const match = String(timestamp || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  if (match[3] !== undefined) {
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function clampTimestampToDuration(timestamp = '', durationSeconds = 0) {
  const parsed = parseTimestampSeconds(timestamp);
  const safeDuration = Math.floor(Number(durationSeconds) || 0);
  if (parsed === null || parsed < 0) {
    return '00:00';
  }
  if (safeDuration > 0 && parsed >= safeDuration) {
    const clamped = Math.max(0, safeDuration - 10);
    return formatSecondsDuration(clamped);
  }
  return formatSecondsDuration(parsed);
}

/**
 * 嚴格驗證可選時間戳記：空值或無效格式回傳空字串（不偽造 00:00），
 * 若超出指定上限秒數（如片長或 480 秒分析視窗）則捨棄回傳空字串。
 */
export function sanitizeOptionalTimestamp(timestamp = '', maxSeconds = 0) {
  const parsed = parseTimestampSeconds(timestamp);
  const safeMax = Math.floor(Number(maxSeconds) || 0);
  if (parsed === null || parsed < 0) {
    return '';
  }
  if (safeMax > 0 && parsed >= safeMax) {
    return '';
  }
  return formatSecondsDuration(parsed);
}

/**
 * 從 YouTube 影片說明欄擷取創作者手寫的章節時間軸（例如 `03:51 爆笑シーン`）。
 */
export function extractDescriptionChapters(
  description = '',
  durationSeconds = 0,
  { maxLines = 24, maxChars = 900 } = {}
) {
  if (!description || typeof description !== 'string') {
    return { excerpt: '', lines: [] };
  }
  const safeDuration = Math.floor(Number(durationSeconds) || 0);
  const rawLines = description.split(/\r?\n/);
  const seenSec = new Set();
  const chapters = [];

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(
      /^(?:[\[\(（【・•▶▷●◆\-*]\s*)?(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[\]\)）】])?(?:\s*[-–—:：|｜]\s*|\s+)(.+)$/
    );
    if (!match) continue;
    const sec = parseTimestampSeconds(match[1]);
    const label = match[2].replace(/\s+/g, ' ').trim();
    if (sec === null || !label) continue;
    if (safeDuration > 0 && sec >= safeDuration) continue;
    if (seenSec.has(sec)) continue;
    seenSec.add(sec);
    chapters.push({
      sec,
      time: formatSecondsDuration(sec),
      text: label.slice(0, 80),
    });
  }

  chapters.sort((a, b) => a.sec - b.sec);
  const limited = chapters.slice(0, maxLines);
  const excerptLines = [];
  let total = 0;
  for (const ch of limited) {
    const entry = `[${ch.time}] ${ch.text}`;
    const nextTotal = total + entry.length + (excerptLines.length > 0 ? 1 : 0);
    if (nextTotal > maxChars) break;
    excerptLines.push(entry);
    total = nextTotal;
  }
  return {
    excerpt: excerptLines.join('\n'),
    lines: limited,
  };
}

export function parseTimedTextXml(xml = '') {
  if (!xml || typeof xml !== 'string') return [];
  const segments = [];
  const regex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    const attrs = match[1] || '';
    const startMatch = attrs.match(/\bstart="([^"]+)"/i);
    const startSec = startMatch ? Number(startMatch[1]) : NaN;
    const rawText = decodeHtmlEntities(match[2] || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!Number.isNaN(startSec) && rawText) {
      segments.push({ startSec: Math.max(0, Math.floor(startSec)), text: rawText });
    }
  }
  return segments;
}

export function extractTranscriptLines(segments = [], { maxLines = 24 } = {}) {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const targetLines = Math.min(segments.length, maxLines);
  const step = segments.length > targetLines ? segments.length / targetLines : 1;
  const result = [];
  const seenIdx = new Set();

  for (let i = 0; i < targetLines; i += 1) {
    const idx = Math.min(segments.length - 1, Math.floor(i * step));
    if (seenIdx.has(idx)) continue;
    seenIdx.add(idx);
    const seg = segments[idx];
    result.push({
      sec: seg.startSec,
      time: formatSecondsDuration(seg.startSec),
      text: seg.text,
    });
  }
  return result;
}

export function formatTranscriptExcerpt(segments = [], { maxChars = 900 } = {}) {
  const sampled = extractTranscriptLines(segments, { maxLines: 24 });
  if (sampled.length === 0) return '';

  const lines = [];
  let total = 0;
  for (const seg of sampled) {
    const line = `[${seg.time}] ${seg.text}`;
    const nextTotal = total + line.length + (lines.length > 0 ? 1 : 0);
    if (nextTotal > maxChars) break;
    lines.push(line);
    total = nextTotal;
  }
  return lines.join('\n');
}

function extractCaptionTracksFromHtml(html = '') {
  const marker = '"captionTracks":';
  const startIdx = html.indexOf(marker);
  if (startIdx < 0) return [];
  const arrStart = html.indexOf('[', startIdx + marker.length);
  if (arrStart < 0) return [];

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = arrStart; i < html.length; i += 1) {
    const ch = html[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(arrStart, i + 1));
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
    }
  }
  return [];
}

async function fetchWithTimeout(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; vspo-jp-news-study-bot/1.0)',
        'Accept-Language': 'ja,en;q=0.5',
      },
      signal: controller.signal,
    });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 嘗試透過 YouTube 公開影片頁取得日文字幕（不消耗 YouTube Data API 配額）。
 * 若影片無字幕或連線受限則靜默回傳空字串。
 */
export async function fetchYouTubeTranscriptData(
  videoId,
  { timeoutMs = 6000, maxChars = 900, maxLines = 24 } = {}
) {
  if (!videoId) return { excerpt: '', lines: [] };
  try {
    const html = await fetchWithTimeout(
      `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=ja`,
      timeoutMs
    );
    if (!html) return { excerpt: '', lines: [] };
    const tracks = extractCaptionTracksFromHtml(html);
    const jaTracks = tracks.filter((t) => /^ja\b/i.test(String(t?.languageCode || '')));
    if (jaTracks.length === 0) return { excerpt: '', lines: [] };

    const preferred = jaTracks.find((t) => t?.kind !== 'asr') || jaTracks[0];
    if (!preferred?.baseUrl) return { excerpt: '', lines: [] };

    const xml = await fetchWithTimeout(preferred.baseUrl, timeoutMs);
    if (!xml) return { excerpt: '', lines: [] };
    const segments = parseTimedTextXml(xml);
    return {
      excerpt: formatTranscriptExcerpt(segments, { maxChars }),
      lines: extractTranscriptLines(segments, { maxLines }),
    };
  } catch {
    return { excerpt: '', lines: [] };
  }
}

export async function fetchYouTubeJapaneseTranscript(videoId, options = {}) {
  const { excerpt } = await fetchYouTubeTranscriptData(videoId, options);
  return excerpt;
}
