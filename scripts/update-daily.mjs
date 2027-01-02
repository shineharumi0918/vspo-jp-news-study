import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VSPO_MEMBER_MAP } from '../src/data/vspoMembers.js';
import { MOCK_DAILY_DATA } from '../src/data/mockDailyData.js';
import { parseRssFeed, decodeHtmlEntities, formatJstTimestamp } from './lib/rssParser.mjs';
import { matchVspoMembers, parseIsoDuration, formatSecondsDuration } from './lib/vspoMatcher.mjs';
import {
  analyzeNewsBatch,
  analyzeVspoClipFromYouTube,
  analyzeVspoClipsBatch,
  DEFAULT_MAX_VIDEO_SECONDS,
} from './lib/geminiClient.mjs';
import {
  extractDescriptionChapters,
  fetchYouTubeTranscriptData,
  isYouTubeShortClip,
  parseTimestampSeconds,
  sanitizeOptionalTimestamp,
} from './lib/youtubeTranscript.mjs';
import { sanitizeAndAuditDailyOutput, stripInlineRuby } from './lib/contentValidator.mjs';
import {
  buildUpdatedHistory,
  extractHistorySeenIds,
  isExcludedNewsTitle,
  normalizeNewsTitle,
  normalizeNewsUrl,
  pickCategoryNewsItems,
  pruneArchiveDates,
  selectDiverseClipPool,
  shouldSkipScheduledRun,
} from './lib/deduplicator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(ROOT_DIR, 'public', 'data', 'daily-content.json');
const HISTORY_PATH = path.join(ROOT_DIR, 'public', 'data', 'history.json');
const ARCHIVE_DIR = path.join(ROOT_DIR, 'public', 'data', 'archive');

const NEWS_FEED_CONFIGS = [
  {
    category: '政治',
    categoryKey: 'politics',
    targetCount: 1,
    feeds: [
      { source: 'NHK NEWS WEB', url: 'https://news.web.nhk/n-data/conf/na/rss/cat4.xml' },
      { source: 'NHK NEWS WEB', url: 'https://www.nhk.or.jp/rss/news/cat4.xml' },
      { source: 'Google ニュース (日本政治)', url: 'https://news.google.com/rss/headlines/section/topic/POLITICS?hl=ja&gl=JP&ceid=JP:ja' },
    ],
  },
  {
    category: '經濟',
    categoryKey: 'economy',
    targetCount: 1,
    feeds: [
      { source: 'NHK NEWS WEB', url: 'https://news.web.nhk/n-data/conf/na/rss/cat5.xml' },
      { source: 'NHK NEWS WEB', url: 'https://www.nhk.or.jp/rss/news/cat5.xml' },
      { source: 'Google ニュース (日本経済)', url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=ja&gl=JP&ceid=JP:ja' },
    ],
  },
  {
    category: '民生・社會',
    categoryKey: 'society',
    targetCount: 2,
    feeds: [
      { source: 'NHK NEWS WEB', url: 'https://news.web.nhk/n-data/conf/na/rss/cat1.xml' },
      { source: 'NHK NEWS WEB', url: 'https://www.nhk.or.jp/rss/news/cat1.xml' },
      { source: 'Google ニュース (日本社会)', url: 'https://news.google.com/rss/headlines/section/topic/NATION?hl=ja&gl=JP&ceid=JP:ja' },
    ],
  },
];

async function loadLocalEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  try {
    const raw = await fs.readFile(envPath, 'utf8');
    const content = raw.replace(/^\uFEFF/, '');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim().replace(/^export\s+/, '');
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIndex = trimmed.indexOf('=');
      if (eqIndex <= 0) continue;
      const key = trimmed.slice(0, eqIndex).trim();
      const val = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env 不存在時略過
  }
}

function getJstDateString() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function fetchTextWithTimeout(url, headers = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'vspo-jp-news-study-bot/1.0',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} (${url})`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchArticleExcerpt(url) {
  if (!url.includes('nhk.or.jp') && !url.includes('news.web.nhk')) {
    return '';
  }
  try {
    const html = await fetchTextWithTimeout(url, {}, 8000);
    const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => decodeHtmlEntities(m[1]))
      .filter(
        (p) =>
          p.length >= 25 &&
          !/^(?:NHK\s*NEWS|©\s*NHK|関連ニュース|あわせて読みたい|シェアする|トップページ)/.test(p) &&
          !p.includes('無断転載')
      );
    return paragraphs.slice(0, 6).join(' ').slice(0, 1200);
  } catch {
    return '';
  }
}

async function readJsonSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function loadPreviousSeenState() {
  const [historyData, dailyData] = await Promise.all([
    readJsonSafe(HISTORY_PATH),
    readJsonSafe(OUTPUT_PATH),
  ]);
  const seen = extractHistorySeenIds(historyData, dailyData);
  return { historyData, dailyData, seen };
}

async function fetchDailyNewsItems(previousNewsLinks = new Set(), previousNewsTitles = new Set()) {
  const collected = [];
  const seenTitles = new Set();
  const seenLinks = new Set();

  for (const cfg of NEWS_FEED_CONFIGS) {
    const categoryCandidates = [];

    for (const feed of cfg.feeds) {
      try {
        const xml = await fetchTextWithTimeout(feed.url);
        const items = parseRssFeed(xml)
          .filter((item) => !isExcludedNewsTitle(item.title))
          .map((item) => ({ ...item, source: feed.source }));
        categoryCandidates.push(...items);

        // 若目前抓到的未重複新文章已達標，就不必再打備援 RSS
        const unseenSoFar = categoryCandidates.filter((item) => {
          const normLink = normalizeNewsUrl(item.link);
          const normTitle = normalizeNewsTitle(item.title);
          return (
            !previousNewsLinks.has(normLink) &&
            !previousNewsTitles.has(normTitle) &&
            !seenLinks.has(normLink) &&
            !seenTitles.has(normTitle)
          );
        });
        if (unseenSoFar.length >= cfg.targetCount) {
          break;
        }
      } catch (err) {
        console.warn(`[News RSS] 讀取失敗 ${feed.url}: ${err.message}`);
      }
    }

    const { chosen, skippedCount } = pickCategoryNewsItems(categoryCandidates, {
      previousNewsLinks,
      previousNewsTitles,
      seenTitles,
      seenLinks,
      targetCount: cfg.targetCount,
    });

    if (skippedCount > 0) {
      console.log(`  - [${cfg.category}] 已過濾 ${skippedCount} 則前次出現過的新聞`);
    }

    const enrichedItems = await Promise.all(
      chosen.map(async (item) => ({
        category: cfg.category,
        categoryKey: cfg.categoryKey,
        source: item.source,
        publishedAt: formatJstTimestamp(item.pubDate),
        titleJa: item.title,
        description: item.description,
        bodyExcerpt: await fetchArticleExcerpt(item.link),
        sourceUrl: item.link,
      }))
    );
    collected.push(...enrichedItems);
  }

  return collected;
}

async function fetchHolodexVspoClips(apiKey, cutoffMs) {
  if (!apiKey) return [];
  const url = 'https://holodex.net/api/v2/videos?org=VSpo&type=clip&lang=ja&include=mentions&max_upcoming_hours=0&limit=50';
  const raw = await fetchTextWithTimeout(url, { 'X-APIKEY': apiKey });
  const videos = JSON.parse(raw);
  if (!Array.isArray(videos)) return [];

  const results = [];
  for (const v of videos) {
    const publishedTime = new Date(v.available_at || v.published_at || 0).getTime();
    if (!publishedTime || publishedTime < cutoffMs) continue;
    const durationSec = Number(v.duration) || 0;
    if (durationSec < 60 || durationSec > 1800) continue;
    if (isYouTubeShortClip({ title: v.title || '', durationSeconds: durationSec })) continue;

    const memberIds = matchVspoMembers({
      title: v.title || '',
      mentions: v.mentions || [],
    });

    results.push({
      youtubeId: v.id,
      titleJa: v.title,
      description: '',
      channelName: v.channel?.name || 'VSPO! 切り抜き',
      publishedAtMs: publishedTime,
      publishedAt: new Date(publishedTime).toISOString(),
      publishedHoursAgo: Math.max(1, Math.round((Date.now() - publishedTime) / 3600000)),
      duration: formatSecondsDuration(durationSec),
      durationSeconds: durationSec,
      memberIds,
    });
  }
  return results;
}

async function fetchYouTubeVspoClips(apiKey, cutoffIso, cutoffMs) {
  if (!apiKey) return [];
  const queries = ['ぶいすぽ 切り抜き', 'ぶいすぽっ 切り抜き'];
  const videoIdSet = new Set();

  for (const q of queries) {
    const searchParams = new URLSearchParams({
      part: 'snippet',
      q,
      type: 'video',
      videoEmbeddable: 'true',
      order: 'date',
      relevanceLanguage: 'ja',
      regionCode: 'JP',
      maxResults: '30',
      publishedAfter: cutoffIso,
      key: apiKey,
    });

    const searchRaw = await fetchTextWithTimeout(
      `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`
    );
    const searchJson = JSON.parse(searchRaw);
    for (const item of searchJson.items || []) {
      if (item.id?.videoId) {
        videoIdSet.add(item.id.videoId);
      }
    }
  }

  const videoIds = [...videoIdSet].slice(0, 50);
  if (videoIds.length === 0) return [];

  const detailsParams = new URLSearchParams({
    part: 'snippet,contentDetails,status',
    id: videoIds.join(','),
    key: apiKey,
  });

  const detailsRaw = await fetchTextWithTimeout(
    `https://www.googleapis.com/youtube/v3/videos?${detailsParams.toString()}`
  );
  const detailsJson = JSON.parse(detailsRaw);

  const results = [];
  for (const v of detailsJson.items || []) {
    if (v.status?.embeddable === false) continue;
    const snippet = v.snippet || {};
    if (snippet.liveBroadcastContent && snippet.liveBroadcastContent !== 'none') continue;
    const titleJa = snippet.title || '';
    const description = snippet.description || '';
    const publishedTime = new Date(snippet.publishedAt || 0).getTime();
    if (!publishedTime || publishedTime < cutoffMs) continue;

    // 必須是日文標題（含平假名或片假名）以符合日文切り抜き學習需求
    if (!/[\u3040-\u30ff]/.test(titleJa)) continue;

    const { formatted, seconds } = parseIsoDuration(v.contentDetails?.duration || '');
    if (seconds < 60 || seconds > 1800) continue; // 排除 Shorts (<60s) 與完整直播檔 (>30m)
    if (isYouTubeShortClip({ title: titleJa, description, durationSeconds: seconds })) continue;

    const memberIds = matchVspoMembers({ title: titleJa, description });
    // 確保影片與ぶいすぽっ！相關
    const isVspoRelated =
      memberIds.length > 0 ||
      /ぶいすぽ|vspo/i.test(`${titleJa} ${description}`);
    if (!isVspoRelated) continue;

    results.push({
      youtubeId: v.id,
      titleJa,
      description,
      channelName: snippet.channelTitle || 'YouTube 切り抜き',
      publishedAtMs: publishedTime,
      publishedAt: new Date(publishedTime).toISOString(),
      publishedHoursAgo: Math.max(1, Math.round((Date.now() - publishedTime) / 3600000)),
      duration: formatted,
      durationSeconds: seconds,
      memberIds,
    });
  }
  return results;
}

async function seedMockData() {
  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(MOCK_DAILY_DATA, null, 2), 'utf8');
  console.log(`已寫入初始 Mock 資料至 ${OUTPUT_PATH}`);
}

async function main() {
  await loadLocalEnv();

  if (process.argv.includes('--seed-mock')) {
    await seedMockData();
    return;
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  const youtubeKey = process.env.YOUTUBE_API_KEY;
  const holodexKey = process.env.HOLODEX_API_KEY;

  if (!geminiKey) {
    throw new Error('請設定 GEMINI_API_KEY（或先使用 --seed-mock 產出靜態測試資料）。');
  }
  if (!youtubeKey && !holodexKey) {
    throw new Error('請至少設定 YOUTUBE_API_KEY 或 HOLODEX_API_KEY 以抓取過去 24 小時 ぶいすぽっ！切り抜き。');
  }

  const todayJst = getJstDateString();
  const compactDate = todayJst.replace(/-/g, '');
  const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
  const cutoffIso = new Date(cutoffMs).toISOString();

  const { historyData, dailyData, seen: previousSeen } = await loadPreviousSeenState();
  const skipIfUpdated =
    process.env.SKIP_IF_TODAY_UPDATED === 'true' && !process.argv.includes('--force');
  if (shouldSkipScheduledRun(dailyData, todayJst, { skipIfUpdated })) {
    console.log(
      `[排程略過] 今日（${todayJst}）daily-content.json 已完成更新，跳過備援補跑（零 API 消耗）。`
    );
    return;
  }
  console.log(
    `[去重檢查] 載入近 7 日紀錄：新聞連結 ${previousSeen.newsLinks.size} 筆、YouTube 影片 ${previousSeen.videoIds.size} 部`
  );

  console.log(`[1/4] 並行抓取 ${todayJst} 日本時事新聞 RSS 與 24 小時 ぶいすぽっ！日文切り抜き...`);
  const [rawNews, holodexClips, youtubeClips] = await Promise.all([
    fetchDailyNewsItems(previousSeen.newsLinks, previousSeen.newsTitles),
    fetchHolodexVspoClips(holodexKey, cutoffMs).catch((err) => {
      console.warn(`[Holodex] 抓取警告: ${err.message}`);
      return [];
    }),
    fetchYouTubeVspoClips(youtubeKey, cutoffIso, cutoffMs).catch((err) => {
      console.warn(`[YouTube] 抓取警告: ${err.message}`);
      return [];
    }),
  ]);
  if (rawNews.length === 0) {
    throw new Error('無法從 RSS 取得任何日本新聞');
  }

  let rawClipCandidates = [...holodexClips, ...youtubeClips];
  let selection = selectDiverseClipPool(rawClipCandidates, 8, previousSeen.videoIds);

  // 冷門或連假期間 24h 內候選不足 5 部時，自動放寬補抓 48h 內未出現過的剪輯
  if (selection.pool.length < 5) {
    const cutoff48Ms = Date.now() - 48 * 60 * 60 * 1000;
    const cutoff48Iso = new Date(cutoff48Ms).toISOString();
    console.log(
      `  - [VSPO 剪輯補抓] 24h 內僅得 ${selection.pool.length} 部（低於 5 部），自動放寬至 48h 補齊候選池...`
    );
    const [holodex48, youtube48] = await Promise.all([
      fetchHolodexVspoClips(holodexKey, cutoff48Ms).catch(() => []),
      fetchYouTubeVspoClips(youtubeKey, cutoff48Iso, cutoff48Ms).catch(() => []),
    ]);
    rawClipCandidates = [...rawClipCandidates, ...holodex48, ...youtube48];
    selection = selectDiverseClipPool(rawClipCandidates, 8, previousSeen.videoIds);
  }

  const { pool: clipPool, filteredOutCount, usedFallback } = selection;
  if (filteredOutCount > 0) {
    console.log(`  - [VSPO 剪輯] 已過濾 ${filteredOutCount} 部前次出現過的影片`);
  }
  if (usedFallback) {
    console.warn('  - [VSPO 剪輯] 過去 24 小時內暫無未出現過的新剪輯，保留既有候選作為備援');
  }
  if (clipPool.length === 0) {
    throw new Error('過去 24 小時內找不到符合條件且已標記成員的 ぶいすぽっ！切り抜き影片');
  }

  console.log(`[2/4] 並行執行 Gemini 新聞解析（${rawNews.length} 篇）與 ${clipPool.length} 部剪輯日文字幕擷取...`);
  const [{ data: newsBatch, model: newsModel }, clipTranscripts] = await Promise.all([
    analyzeNewsBatch(geminiKey, rawNews),
    Promise.all(clipPool.map((clip) => fetchYouTubeTranscriptData(clip.youtubeId))),
  ]);

  const newsByIndex = new Map((newsBatch.items || []).map((x) => [x.index, x]));
  const analyzedNews = rawNews.map((item, i) => {
    const analyzed = newsByIndex.get(i) || newsBatch.items?.[i];
    if (!analyzed) {
      throw new Error(`Gemini 新聞回傳缺少第 ${i + 1} 篇解析`);
    }
    return {
      id: `news-${compactDate}-${String(i + 1).padStart(2, '0')}`,
      category: item.category,
      categoryKey: item.categoryKey,
      source: item.source,
      publishedAt: item.publishedAt,
      titleJa: item.titleJa,
      titleReading: analyzed.titleReading,
      titleRuby: analyzed.titleRuby || '',
      titleZh: analyzed.titleZh,
      keySentenceJa: stripInlineRuby(analyzed.keySentenceJa || ''),
      keySentenceRuby: analyzed.keySentenceRuby || '',
      keySentenceZh: analyzed.keySentenceZh || '',
      summaryZh: analyzed.summaryZh,
      sourceUrl: item.sourceUrl,
      vocabulary: (analyzed.vocabulary || []).map((v) => ({
        ...v,
        exampleJa: stripInlineRuby(v.exampleJa || ''),
      })),
    };
  });
  const transcriptHits = clipTranscripts.filter((t) => Boolean(t?.excerpt)).length;
  console.log(
    `  - ${analyzedNews.length} 篇新聞解析完成 [${newsModel}]；成功擷取 ${transcriptHits}/${clipPool.length} 部日文字幕`
  );

  console.log(`[3/4] 使用 Gemini 生成 ${clipPool.length} 部切り抜き候選池的口語單字與文法解析（優先讀取前 8 分鐘逐字稿層）...`);
  const enableVideoTranscript = process.env.DISABLE_GEMINI_VIDEO_TRANSCRIPT !== 'true';
  const maxVideoSeconds = Number(process.env.GEMINI_VIDEO_MAX_SECONDS) || DEFAULT_MAX_VIDEO_SECONDS;
  const videoDelayMs = 2500;

  const enrichedPool = clipPool.map((clip, idx) => {
    const chapters = extractDescriptionChapters(clip.description, clip.durationSeconds);
    return {
      ...clip,
      poolIndex: idx,
      transcriptExcerpt: clipTranscripts[idx]?.excerpt || '',
      transcriptLines: clipTranscripts[idx]?.lines || [],
      chapterExcerpt: chapters.excerpt,
      chapterLines: chapters.lines,
      memberNames: clip.memberIds.map((id) => VSPO_MEMBER_MAP[id]?.name || id),
    };
  });

  const resolvedByPoolIndex = new Map();
  const textFallbackQueue = [];
  let videoTranscriptHits = 0;
  let videoQuotaExhausted = false;

  for (let i = 0; i < enrichedPool.length; i += 1) {
    const clip = enrichedPool[i];
    // 已有 YouTube 公開字幕時直接走低耗純文字批次，不額外消耗影片逐字稿配額
    if (clip.transcriptExcerpt || !enableVideoTranscript || videoQuotaExhausted) {
      textFallbackQueue.push(clip);
      continue;
    }

    try {
      const { data: analyzed, model: clipModel, endSeconds } = await analyzeVspoClipFromYouTube(
        geminiKey,
        clip,
        { maxSeconds: maxVideoSeconds }
      );
      const validWindowSec = clip.durationSeconds > 0 ? Math.min(clip.durationSeconds, endSeconds) : endSeconds;
      const sanitizedSlang = (analyzed.slangVocab || []).map((sv) => ({
        ...sv,
        exampleJa: stripInlineRuby(sv.exampleJa),
        timestamp: analyzed.hasGroundedTranscript
          ? sanitizeOptionalTimestamp(sv.timestamp, validWindowSec)
          : '',
      }));
      const sanitizedGrammar = (analyzed.grammarPoints || []).map((gp) => ({
        ...gp,
        exampleJa: stripInlineRuby(gp.exampleJa),
      }));
      const sanitizedLines = analyzed.hasGroundedTranscript
        ? (analyzed.transcriptLines || [])
            .map((line) => {
              const cleanTime = sanitizeOptionalTimestamp(line?.time, validWindowSec);
              const sec = parseTimestampSeconds(cleanTime);
              const text = stripInlineRuby(String(line?.text || ''))
                .replace(/\s+/g, ' ')
                .trim();
              const textRuby = String(line?.textRuby || '').replace(/\s+/g, ' ').trim();
              const zh = String(line?.zh || '').replace(/\s+/g, ' ').trim();
              return cleanTime && sec !== null && text
                ? { sec, time: cleanTime, text, ...(textRuby ? { textRuby } : {}), ...(zh ? { zh } : {}) }
                : null;
            })
            .filter(Boolean)
            .sort((a, b) => a.sec - b.sec)
        : [];
      const hasVerifiedAnyTimestamp =
        Boolean(analyzed.hasGroundedTranscript) &&
        (sanitizedSlang.some((sv) => Boolean(sv.timestamp)) || sanitizedLines.length > 0);

      if (hasVerifiedAnyTimestamp) {
        videoTranscriptHits += 1;
        resolvedByPoolIndex.set(clip.poolIndex, {
          youtubeId: clip.youtubeId,
          titleJa: clip.titleJa,
          titleZh: analyzed.titleZh,
          channelName: clip.channelName,
          publishedAt: clip.publishedAt || '',
          publishedHoursAgo: clip.publishedHoursAgo,
          duration: clip.duration,
          durationSeconds: clip.durationSeconds || 0,
          hasTranscript: true,
          timestampSource: 'video-transcript',
          analyzedWindowSeconds: validWindowSec,
          transcriptLines: sanitizedLines,
          memberIds: clip.memberIds,
          gameOrTopic: analyzed.gameOrTopic,
          contextSummaryZh: analyzed.contextSummaryZh,
          slangVocab: sanitizedSlang,
          grammarPoints: sanitizedGrammar,
        });
        console.log(
          `  - 剪輯 ${i + 1}/${enrichedPool.length} 已透過影片逐字稿層對齊時間軸（前 ${validWindowSec}s）[${clipModel}]`
        );
      } else {
        console.warn(
          `  - 剪輯 ${i + 1}/${enrichedPool.length} 影片無可用逐字稿層，改由純文字批次處理`
        );
        textFallbackQueue.push(clip);
      }
    } catch (err) {
      if (err?.isRateLimited) {
        videoQuotaExhausted = true;
        console.warn(
          `  - [額度保護] 影片逐字稿 API 觸及限流，其餘剪輯立即退回純文字批次: ${err.message}`
        );
      } else {
        console.warn(
          `  - 剪輯 ${i + 1}/${enrichedPool.length} 影片逐字稿讀取失敗，退回純文字批次: ${err.message}`
        );
      }
      textFallbackQueue.push(clip);
    }

    if (i < enrichedPool.length - 1 && !videoQuotaExhausted) {
      await new Promise((r) => setTimeout(r, videoDelayMs));
    }
  }

  const chunkSize = 4;
  for (let start = 0; start < textFallbackQueue.length; start += chunkSize) {
    const slice = textFallbackQueue.slice(start, start + chunkSize);
    try {
      const { data: clipBatch, model: clipModel } = await analyzeVspoClipsBatch(geminiKey, slice);
      const clipByIndex = new Map((clipBatch.items || []).map((x) => [x.index, x]));

      slice.forEach((clip, localIdx) => {
        const analyzed = clipByIndex.get(localIdx) || clipBatch.items?.[localIdx];
        if (!analyzed) return;

        const timestampSource = clip.transcriptExcerpt
          ? 'transcript'
          : clip.chapterExcerpt
            ? 'chapters'
            : 'none';
        const sanitizedSlang = (analyzed.slangVocab || []).map((sv) => ({
          ...sv,
          exampleJa: stripInlineRuby(sv.exampleJa),
          timestamp:
            timestampSource === 'none'
              ? ''
              : sanitizeOptionalTimestamp(sv.timestamp, clip.durationSeconds),
        }));
        const sanitizedGrammar = (analyzed.grammarPoints || []).map((gp) => ({
          ...gp,
          exampleJa: stripInlineRuby(gp.exampleJa),
        }));

        resolvedByPoolIndex.set(clip.poolIndex, {
          youtubeId: clip.youtubeId,
          titleJa: clip.titleJa,
          titleZh: analyzed.titleZh,
          channelName: clip.channelName,
          publishedAt: clip.publishedAt || '',
          publishedHoursAgo: clip.publishedHoursAgo,
          duration: clip.duration,
          durationSeconds: clip.durationSeconds || 0,
          hasTranscript: timestampSource === 'transcript',
          timestampSource,
          transcriptLines:
            timestampSource === 'transcript'
              ? clip.transcriptLines
              : timestampSource === 'chapters'
                ? clip.chapterLines
                : [],
          memberIds: clip.memberIds,
          gameOrTopic: analyzed.gameOrTopic,
          contextSummaryZh: analyzed.contextSummaryZh,
          slangVocab: sanitizedSlang,
          grammarPoints: sanitizedGrammar,
        });
      });

      console.log(
        `  - 純文字備援批次 ${start + 1}–${start + slice.length}/${textFallbackQueue.length} 解析完成 [${clipModel}]`
      );
    } catch (err) {
      console.warn(
        `  - [部分容錯] 剪輯批次 ${start + 1}–${start + slice.length} 解析失敗，保留已成功批次: ${err.message}`
      );
    }
    if (start + chunkSize < textFallbackQueue.length) {
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  const analyzedClips = enrichedPool
    .map((clip) => resolvedByPoolIndex.get(clip.poolIndex))
    .filter(Boolean)
    .map((clip, idx) => ({
      id: `clip-${compactDate}-${String(idx + 1).padStart(2, '0')}`,
      ...clip,
    }));

  console.log(
    `  - 剪輯解析彙總：共 ${analyzedClips.length} 部（逐字稿層 ${videoTranscriptHits} 部、公開字幕 ${transcriptHits} 部）`
  );
  if (analyzedClips.length === 0) {
    throw new Error('所有剪輯批次 Gemini 解析皆失敗');
  }

  console.log('[4/4] 寫入 daily-content.json、history.json 與近 7 日歷史存檔...');
  const rawOutput = {
    meta: {
      date: todayJst,
      generatedAt: new Date().toISOString(),
      mode: 'live',
      note: '由 GitHub Actions 自動抓取 NHK/Google News RSS 與 24h VSPO! 切り抜き，並經 Gemini API 解析生成。',
    },
    news: analyzedNews,
    clipCandidates: analyzedClips,
  };
  const { output, stats: auditStats, warnings: auditWarnings } = sanitizeAndAuditDailyOutput(rawOutput);
  if (auditStats.strippedCount > 0 || auditStats.warningCount > 0) {
    console.log(
      `  - [品質驗證] 清除內嵌括號 ${auditStats.strippedCount} 處、提示 ${auditStats.warningCount} 項`
    );
    for (const w of auditWarnings.slice(0, 6)) {
      console.warn(`    · ${w}`);
    }
  }

  const updatedHistory = buildUpdatedHistory(historyData, {
    date: todayJst,
    newsLinks: analyzedNews.map((n) => n.sourceUrl),
    newsTitles: analyzedNews.map((n) => n.titleJa),
    videoIds: analyzedClips.map((c) => c.youtubeId),
  });

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(output, null, 2), 'utf8');
  await fs.writeFile(HISTORY_PATH, JSON.stringify(updatedHistory, null, 2), 'utf8');

  const archiveTarget = path.join(ARCHIVE_DIR, `${todayJst}.json`);
  await fs.writeFile(archiveTarget, JSON.stringify(output, null, 2), 'utf8');
  const existingFiles = await fs.readdir(ARCHIVE_DIR);
  const dateFiles = existingFiles.filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name));
  const retainedDates = pruneArchiveDates(dateFiles, todayJst);
  const retainedSet = new Set(retainedDates.map((d) => `${d}.json`));
  await Promise.all(
    dateFiles
      .filter((name) => !retainedSet.has(name))
      .map((name) => fs.unlink(path.join(ARCHIVE_DIR, name)).catch(() => {}))
  );
  await fs.writeFile(
    path.join(ARCHIVE_DIR, 'index.json'),
    JSON.stringify({ latest: todayJst, dates: retainedDates }, null, 2),
    'utf8'
  );

  console.log(
    `完成！已更新 ${OUTPUT_PATH}、${HISTORY_PATH} 與 archive（共保留 ${retainedDates.length} 天）`
  );
}

main().catch((err) => {
  console.error('[update-daily 失敗]', err);
  process.exit(1);
});
