import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRssFeed, decodeHtmlEntities } from '../scripts/lib/rssParser.mjs';
import { matchVspoMembers, parseIsoDuration, formatSecondsDuration } from '../scripts/lib/vspoMatcher.mjs';
import {
  buildUpdatedHistory,
  extractHistorySeenIds,
  extractPreviousSeenIds,
  isExcludedNewsTitle,
  normalizeNewsUrl,
  pickCategoryNewsItems,
  pruneArchiveDates,
  selectDiverseClipPool,
  shouldSkipScheduledRun,
} from '../scripts/lib/deduplicator.mjs';
import {
  clampTimestampToDuration,
  extractDescriptionChapters,
  formatTranscriptExcerpt,
  isYouTubeShortClip,
  parseTimedTextXml,
  sanitizeOptionalTimestamp,
} from '../scripts/lib/youtubeTranscript.mjs';
import {
  buildVideoClipAnalysisPayload,
  extractInteractionText,
  toJsonSchema,
} from '../scripts/lib/geminiClient.mjs';
import { sanitizeAndAuditDailyOutput } from '../scripts/lib/contentValidator.mjs';

test('parseRssFeed extracts RSS 2.0 items and decodes CDATA/entities', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0">
    <channel>
      <item>
        <title><![CDATA[補正予算案 &amp; 審議が本格化]]></title>
        <link>https://news.web.nhk/news/item1</link>
        <description><![CDATA[<p>国会での協議が続いています。</p>]]></description>
        <pubDate>Wed, 18 Nov 2026 07:30:00 +0900</pubDate>
      </item>
    </channel>
  </rss>`;

  const items = parseRssFeed(sampleXml);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, '補正予算案 & 審議が本格化');
  assert.equal(items[0].link, 'https://news.web.nhk/news/item1');
  assert.equal(items[0].description, '国会での協議が続いています。');
});

test('decodeHtmlEntities decodes numeric character references cleanly', () => {
  assert.equal(decodeHtmlEntities('&#26085;&#26412; &quot;NHK&quot; &#128293;'), '日本 "NHK" 🔥');
});

test('matchVspoMembers identifies full names, English aliases, safe nicknames, and ignores boilerplate full-roster descriptions', () => {
  const englishOnly = matchVspoMembers({
    title: 'Crazy Clutch Highlight',
    mentions: [{ english_name: 'Tachibana Hinano' }],
  });
  assert.deepEqual(englishOnly, ['tachibana-hinano']);
  const matched = matchVspoMembers({
    title: '【切り抜き】花芽すみれとひなーのの爆笑VALORANT',
    description:
      '▼ぶいすぽっ！メンバー一覧\n花芽すみれ 花芽なずな 小雀とと 一ノ瀬うるは 胡桃のあ 兎咲ミミ 空澄セナ 橘ひなの 英リサ 如月れん',
  });
  assert.deepEqual(matched.sort(), ['kaga-sumire', 'tachibana-hinano'].sort());

  // 標題未寫出成員時，才退回比對簡潔說明欄
  const descOnly = matchVspoMembers({
    title: '【ぶいすぽ切り抜き】深夜の神プレイ集',
    description: '元配信：一ノ瀬うるは さんのVALORANT配信より',
  });
  assert.deepEqual(descOnly, ['ichinose-uruha']);

  // 標題未寫成員但說明欄貼滿全體成員名單時，避免誤標為全員同台
  const boilerplateOnly = matchVspoMembers({
    title: '【ぶいすぽ切り抜き】大会ハイライト',
    description:
      '花芽すみれ 花芽なずな 小雀とと 一ノ瀬うるは 胡桃のあ 兎咲ミミ 空澄セナ 橘ひなの',
  });
  assert.deepEqual(boilerplateOnly, []);

  // 確保日文常見字詞「つなぐ」「れんしゅう」不會誤判為 猫汰つな 或 如月れん
  const noFalseMatch = matchVspoMembers({
    title: 'みんなで思いをつなぐ練習配信',
    description: '今日は楽しくゲームします',
  });
  assert.deepEqual(noFalseMatch, []);
});

test('parseIsoDuration and formatSecondsDuration normalize clip lengths', () => {
  assert.deepEqual(parseIsoDuration('PT4M18S'), { formatted: '04:18', seconds: 258 });
  assert.deepEqual(parseIsoDuration('PT1H2M5S'), { formatted: '62:05', seconds: 3725 });
  assert.equal(formatSecondsDuration(125), '02:05');
});

test('extractPreviousSeenIds collects previous news links and YouTube video IDs', () => {
  const seen = extractPreviousSeenIds({
    news: [{ sourceUrl: 'https://news.web.nhk/a' }, { link: 'https://news.web.nhk/b' }],
    clipCandidates: [{ youtubeId: 'vidA' }, { videoId: 'vidB' }],
  });
  assert.deepEqual([...seen.newsLinks].sort(), ['https://news.web.nhk/a', 'https://news.web.nhk/b']);
  assert.deepEqual([...seen.videoIds].sort(), ['vidA', 'vidB']);
});

test('pickCategoryNewsItems prioritizes unseen news links and falls back only when needed', () => {
  const prev = new Set(['https://news.web.nhk/old1', 'https://news.web.nhk/old2']);
  const candidates = [
    { title: '【動画】Pickup NEWS（11月20日）', link: 'https://news.web.nhk/pickup' },
    { title: '高市首相動静 2026年11月25日', link: 'https://news.web.nhk/shusho-dosei' },
    { title: 'Old 1', link: 'https://news.web.nhk/old1' },
    { title: 'New 1', link: 'https://news.web.nhk/new1' },
    { title: 'Old 2', link: 'https://news.web.nhk/old2' },
  ];

  assert.equal(isExcludedNewsTitle('【動画】Pickup NEWS（11月20日）'), true);
  assert.equal(isExcludedNewsTitle('高市首相動静 2026年11月25日'), true);
  assert.equal(isExcludedNewsTitle('首相動静（11月26日）'), true);
  assert.equal(isExcludedNewsTitle('首相動静―11月26日 - 朝日新聞'), true);
  assert.equal(isExcludedNewsTitle('高市総理の動静'), true);
  assert.equal(isExcludedNewsTitle('カイロスロケット4号機 来年1月打ち上げへ'), false);
  assert.equal(isExcludedNewsTitle('高市首相 補正予算案の早期成立を目指す'), false);

  const first = pickCategoryNewsItems(candidates, { previousNewsLinks: prev, targetCount: 1 });
  assert.equal(first.chosen.length, 1);
  assert.equal(first.chosen[0].link, 'https://news.web.nhk/new1');

  const needTwo = pickCategoryNewsItems(candidates, { previousNewsLinks: prev, targetCount: 2 });
  assert.deepEqual(
    needTwo.chosen.map((i) => i.link),
    ['https://news.web.nhk/new1', 'https://news.web.nhk/old1']
  );
});

test('selectDiverseClipPool filters previously seen videoIds and falls back if none are unseen', () => {
  const clips = [
    { youtubeId: 'seen1', memberIds: ['kaga-sumire'], publishedAtMs: 300 },
    { youtubeId: 'new1', memberIds: ['tachibana-hinano'], publishedAtMs: 200 },
    { youtubeId: 'new2', memberIds: ['kurumi-noa'], publishedAtMs: 100 },
  ];

  const res = selectDiverseClipPool(clips, 8, new Set(['seen1']));
  assert.equal(res.usedFallback, false);
  assert.equal(res.filteredOutCount, 1);
  assert.deepEqual(
    res.pool.map((c) => c.youtubeId),
    ['new1', 'new2']
  );

  const fallbackRes = selectDiverseClipPool(
    clips.slice(0, 1),
    8,
    new Set(['seen1'])
  );
  assert.equal(fallbackRes.usedFallback, true);
  assert.deepEqual(
    fallbackRes.pool.map((c) => c.youtubeId),
    ['seen1']
  );
});

test('extractHistorySeenIds and buildUpdatedHistory maintain a 7-day rolling deduplication window', () => {
  const nowMs = Date.UTC(2026, 10, 23); // 2026-11-23
  const history = {
    entries: [
      { date: '2026-11-22', newsLinks: ['https://nhk/recent'], videoIds: ['vidRecent'] },
      { date: '2026-11-10', newsLinks: ['https://nhk/expired'], videoIds: ['vidExpired'] },
    ],
  };

  const seen = extractHistorySeenIds(
    history,
    { news: [{ sourceUrl: 'https://nhk/today' }], clipCandidates: [{ youtubeId: 'vidToday' }] },
    { nowMs, retentionDays: 7 }
  );
  assert.equal(seen.newsLinks.has('https://nhk/recent'), true);
  assert.equal(seen.newsLinks.has('https://nhk/today'), true);
  assert.equal(seen.newsLinks.has('https://nhk/expired'), false);
  assert.equal(seen.videoIds.has('vidRecent'), true);
  assert.equal(seen.videoIds.has('vidExpired'), false);

  const updated = buildUpdatedHistory(
    history,
    { date: '2026-11-23', newsLinks: ['https://nhk/new'], videoIds: ['vidNew'] },
    { nowMs, retentionDays: 7 }
  );
  assert.deepEqual(
    updated.entries.map((e) => e.date),
    ['2026-11-23', '2026-11-22']
  );
});

test('selectDiverseClipPool merges non-empty YouTube description with Holodex member tags', () => {
  const clips = [
    {
      youtubeId: 'clipSame',
      memberIds: ['kaga-sumire', 'tachibana-hinano'],
      description: '',
      publishedAtMs: 500,
    },
    {
      youtubeId: 'clipSame',
      memberIds: ['kaga-sumire'],
      description: 'VALORANTの連携プレイ切り抜きです！',
      publishedAtMs: 500,
    },
  ];

  const res = selectDiverseClipPool(clips, 8, new Set());
  assert.equal(res.pool.length, 1);
  assert.deepEqual(res.pool[0].memberIds, ['kaga-sumire', 'tachibana-hinano']);
  assert.equal(res.pool[0].description, 'VALORANTの連携プレイ切り抜きです！');
});

test('normalizeNewsUrl strips tracking params and pickCategoryNewsItems deduplicates by normalized link and title', () => {
  assert.equal(
    normalizeNewsUrl('https://news.web.nhk/item/123?utm_source=rss&id=5#top'),
    'https://news.web.nhk/item/123?id=5'
  );

  const res = pickCategoryNewsItems(
    [
      { title: '既出ニュース', link: 'https://news.web.nhk/item/123?utm_source=rss&id=5' },
      { title: '同標題別網域', link: 'https://news.google.com/articles/abc' },
      { title: '全新ニュース', link: 'https://news.web.nhk/item/999' },
    ],
    {
      previousNewsLinks: new Set(['https://news.web.nhk/item/123?id=5']),
      previousNewsTitles: new Set(['同標題別網域']),
      targetCount: 1,
    }
  );
  assert.equal(res.chosen.length, 1);
  assert.equal(res.chosen[0].title, '全新ニュース');
  assert.equal(res.skippedCount, 2);
});

test('youtubeTranscript parses TimedText XML, clamps out-of-range timestamps, and filters #shorts', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
    <transcript>
      <text start="12.4" dur="2.1">マジで&amp;神エイムだった</text>
      <text start="65.9" dur="3.0">それは裏切者じゃん&#39;w</text>
    </transcript>`;
  const segs = parseTimedTextXml(xml);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0], { startSec: 12, text: 'マジで&神エイムだった' });
  assert.equal(segs[1].text, "それは裏切者じゃん'w");

  const excerpt = formatTranscriptExcerpt(segs, { maxChars: 200 });
  assert.ok(excerpt.includes('[00:12] マジで&神エイムだった'));
  assert.ok(excerpt.includes("[01:05] それは裏切者じゃん'w"));

  // 片長 79 秒（01:19）時，越界的 02:00 必須被修正進合理片長內
  assert.equal(clampTimestampToDuration('02:00', 79), '01:09');
  assert.equal(clampTimestampToDuration('00:45', 79), '00:45');
  assert.equal(clampTimestampToDuration('invalid', 79), '00:00');

  assert.equal(isYouTubeShortClip({ title: '雑談切り抜き #shorts', durationSeconds: 79 }), true);
  assert.equal(isYouTubeShortClip({ title: '神プレイ集', durationSeconds: 45 }), true);
  assert.equal(isYouTubeShortClip({ title: '爆笑VALORANT切り抜き', durationSeconds: 320 }), false);
});

test('pruneArchiveDates retains only valid dates within the rolling window', () => {
  const kept = pruneArchiveDates(
    ['2026-12-01.json', '2026-12-13.json', '2026-12-18.json', '2026-12-20.json', 'index.json'],
    '2026-12-19',
    7
  );
  assert.deepEqual(kept, ['2026-12-19', '2026-12-18', '2026-12-13']);
});

test('shouldSkipScheduledRun skips duplicate scheduled runs on the same live date only', () => {
  const liveToday = {
    meta: { date: '2026-12-20', mode: 'live' },
    news: [{ id: 'n1' }],
    clipCandidates: [{ id: 'c1' }],
  };
  assert.equal(shouldSkipScheduledRun(liveToday, '2026-12-20', { skipIfUpdated: true }), true);
  assert.equal(shouldSkipScheduledRun(liveToday, '2026-12-20', { skipIfUpdated: false }), false);
  assert.equal(shouldSkipScheduledRun(liveToday, '2026-12-21', { skipIfUpdated: true }), false);
  assert.equal(
    shouldSkipScheduledRun({ ...liveToday, meta: { date: '2026-12-20', mode: 'mock' } }, '2026-12-20', {
      skipIfUpdated: true,
    }),
    false
  );
});

test('extractDescriptionChapters parses real chapters and sanitizeOptionalTimestamp drops invalid/out-of-range times', () => {
  const desc = `元配信はこちら
00:00 オープニング
03:51 - 爆笑クラッチシーン
[10:26] 雑談タイム
25:00 超出片長`;
  const { excerpt, lines } = extractDescriptionChapters(desc, 720);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { sec: 0, time: '00:00', text: 'オープニング' });
  assert.deepEqual(lines[1], { sec: 231, time: '03:51', text: '爆笑クラッチシーン' });
  assert.deepEqual(lines[2], { sec: 626, time: '10:26', text: '雑談タイム' });
  assert.ok(excerpt.includes('[03:51] 爆笑クラッチシーン'));

  assert.equal(sanitizeOptionalTimestamp('', 480), '');
  assert.equal(sanitizeOptionalTimestamp('invalid', 480), '');
  assert.equal(sanitizeOptionalTimestamp('09:00', 480), '');
  assert.equal(sanitizeOptionalTimestamp('04:12', 480), '04:12');
});

test('geminiClient builds extreme-savings Interactions payload (transcript layer + 480s cap) and parses steps/outputs', () => {
  const { endSeconds, body } = buildVideoClipAnalysisPayload(
    {
      youtubeId: 'abc123XYZ',
      titleJa: 'テスト切り抜き',
      channelName: 'テストch',
      duration: '20:00',
      durationSeconds: 1200,
      memberNames: ['花芽すみれ'],
      description: '説明',
    },
    { model: 'gemini-3.5-flash-lite' }
  );

  assert.equal(endSeconds, 480);
  assert.equal(body.input[0].type, 'video');
  assert.equal(body.input[0].uri, 'https://www.youtube.com/watch?v=abc123XYZ');
  assert.deepEqual(body.input[0].processing, {
    type: 'static',
    start_offset: '0s',
    end_offset: '480s',
    content_layers: ['transcript'],
  });
  assert.equal(body.response_format.type, 'text');
  assert.equal(body.response_format.mime_type, 'application/json');
  assert.equal(body.response_format.schema.type, 'object');
  assert.equal(body.response_format.schema.properties.hasGroundedTranscript.type, 'boolean');

  const shortPayload = buildVideoClipAnalysisPayload(
    { youtubeId: 'short1', titleJa: '短片', channelName: 'ch', duration: '01:20', durationSeconds: 80 },
    { model: 'gemini-3.5-flash-lite' }
  );
  assert.equal(shortPayload.endSeconds, 80);
  assert.equal(shortPayload.body.input[0].processing.end_offset, '80s');

  assert.deepEqual(toJsonSchema({ type: 'OBJECT', properties: { a: { type: 'STRING' } } }), {
    type: 'object',
    properties: { a: { type: 'string' } },
  });

  assert.equal(
    extractInteractionText({
      steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"ok":true}' }] }],
    }),
    '{"ok":true}'
  );
  assert.equal(
    extractInteractionText({ outputs: [{ type: 'text', text: '{"legacy":true}' }] }),
    '{"legacy":true}'
  );
});

test('sanitizeAndAuditDailyOutput strips inline ruby from pure-Japanese fields and clears unverified timestamps', () => {
  const { output, stats } = sanitizeAndAuditDailyOutput({
    news: [
      {
        keySentenceJa: '物価[ぶっか]が上昇[じょうしょう]した。',
        vocabulary: [
          { word: '上昇', exampleJa: '物価[ぶっか]が上昇[じょうしょう]した。' },
          { word: '懸念', exampleJa: '天気[てんき]がいい。' },
        ],
      },
    ],
    clipCandidates: [
      {
        timestampSource: 'none',
        transcriptLines: [{ sec: 5, time: '00:05', text: '本気[ほんき]でやばい', textRuby: '本気[ほんき]でやばい', zh: '真的超扯' }],
        slangVocab: [{ term: 'やばい', timestamp: '00:12', exampleJa: 'マジ[真剣]やばい' }],
        grammarPoints: [{ pattern: '〜じゃん', exampleJa: '凄[すご]いじゃん' }],
      },
    ],
  });

  assert.equal(output.news[0].keySentenceJa, '物価が上昇した。');
  assert.equal(output.news[0].vocabulary[0].exampleJa, '物価が上昇した。');
  assert.equal(output.clipCandidates[0].transcriptLines[0].text, '本気でやばい');
  assert.equal(output.clipCandidates[0].transcriptLines[0].zh, '真的超扯');
  assert.equal(output.clipCandidates[0].slangVocab[0].timestamp, '');
  assert.equal(output.clipCandidates[0].slangVocab[0].exampleJa, 'マジやばい');
  assert.equal(output.clipCandidates[0].grammarPoints[0].exampleJa, '凄いじゃん');
  assert.ok(stats.strippedCount >= 5);
  assert.ok(stats.warningCount >= 1);
});
