import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_MASTERED_KEY_V1,
  MASTERED_STORAGE_KEY_V2,
  buildAnkiCsv,
  buildBackupPayload,
  getVocabKey,
  isVocabDue,
  isVocabMastered,
  loadMasteredVocab,
  parseBackupPayload,
  reviewVocabEntry,
  toggleMasteredVocabEntry,
} from '../src/utils/vocabStorage.js';
import {
  findHighlightMatches,
  findRubyHighlightSegments,
  formatRelativeHours,
  maskTargetInRubySentence,
  parseRubySegments,
} from '../src/utils/jpText.js';
import {
  buildQuizQuestions,
  buildRetryQuestion,
  maskTargetInSentence,
  prioritizeQuizTargets,
} from '../src/utils/quizEngine.js';
import {
  buildSyncUrl,
  decodeSyncPayload,
  encodeSyncPayload,
  extractSyncTokenFromHash,
} from '../src/utils/syncCodec.js';
import { computeStreakSummary, recordStudyAction } from '../src/utils/studyActivity.js';
import {
  getActiveSpeakingId,
  isJapaneseVoice,
  parseTimestampToSeconds,
  sanitizeTtsText,
  selectJapaneseVoice,
  stopSpeaking,
  subscribeActiveSpeakingId,
} from '../src/utils/tts.js';

function createMemoryStorage(initial = {}) {
  const store = { ...initial };
  return {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
  };
}

test('loadMasteredVocab migrates legacy v1 article-scoped keys to cross-day vocab entries', () => {
  const storage = createMemoryStorage({
    [LEGACY_MASTERED_KEY_V1]: JSON.stringify({
      'news-20261118-01:懸念': true,
      'news-20261118-02:無視': false,
    }),
  });

  const migrated = loadMasteredVocab(storage);
  assert.equal(isVocabMastered(migrated, { word: '懸念', reading: 'けねん' }), true);
  assert.equal(isVocabMastered(migrated, { word: '無視', reading: 'むし' }), false);
});

test('toggleMasteredVocabEntry stores full metadata and toggles cleanly across days', () => {
  const vocab = {
    word: '懸念',
    reading: 'けねん',
    jlpt: 'N1',
    pos: '名詞・サ変',
    meaningZh: '憂慮、擔憂',
    exampleJa: '景気後退が懸念されている。',
    exampleZh: '景氣衰退令人憂慮。',
    usageNote: '新聞常見於經濟與政策風險報導。',
  };

  const added = toggleMasteredVocabEntry({}, vocab, '2026-11-23');
  assert.equal(isVocabMastered(added, vocab), true);
  assert.equal(added[getVocabKey(vocab)].masteredAt, '2026-11-23');
  assert.equal(added[getVocabKey(vocab)].usageNote, '新聞常見於經濟與政策風險報導。');

  const removed = toggleMasteredVocabEntry(added, vocab, '2026-11-24');
  assert.equal(isVocabMastered(removed, vocab), false);
});

test('loadMasteredVocab prefers v2 storage when present', () => {
  const storage = createMemoryStorage({
    [MASTERED_STORAGE_KEY_V2]: JSON.stringify({
      '継続:けいぞく': { word: '継続', reading: 'けいぞく', jlpt: 'N2', masteredAt: '2026-11-20' },
    }),
  });
  const loaded = loadMasteredVocab(storage);
  assert.equal(isVocabMastered(loaded, { word: '継続', reading: 'けいぞく' }), true);
});

test('buildAnkiCsv outputs UTF-8 BOM CSV with proper escaping', () => {
  const csv = buildAnkiCsv([
    {
      word: '懸念',
      reading: 'けねん',
      jlpt: 'N1',
      pos: '名詞',
      meaningZh: '憂慮, "擔憂"',
      exampleJa: '影響が懸念される。',
      exampleZh: '影響令人擔憂。',
      masteredAt: '2026-11-23',
    },
  ]);

  assert.ok(csv.startsWith('\uFEFFFront,Back,JLPT,POS,ExampleJa,ExampleZh,MasteredAt'));
  assert.ok(csv.includes('懸念（けねん）,"憂慮, ""擔憂""",N1,名詞'));
});

test('parseTimestampToSeconds parses mm:ss and hh:mm:ss timestamps', () => {
  assert.equal(parseTimestampToSeconds('01:30'), 90);
  assert.equal(parseTimestampToSeconds('00:00'), 0);
  assert.equal(parseTimestampToSeconds('1:02:05'), 3725);
  assert.equal(parseTimestampToSeconds('invalid'), null);
  assert.equal(
    sanitizeTtsText('不祥事[ふしょうじ]が相次[あいつ]いで発覚[はっかく]した。'),
    '不祥事が相次いで発覚した。'
  );
  assert.equal(sanitizeTtsText('マジ[真剣]でやばい[危]！'), 'マジでやばい！');
});

test('selectJapaneseVoice rejects Chinese/English voices and prioritizes Japanese voices', () => {
  const onlyZhEn = [
    { name: 'Microsoft Hanhan - Chinese (Traditional, Taiwan)', lang: 'zh-TW' },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US' },
  ];
  assert.equal(isJapaneseVoice(onlyZhEn[0]), false);
  assert.equal(selectJapaneseVoice(onlyZhEn), null);

  const mixed = [
    ...onlyZhEn,
    { name: 'Microsoft Haruka - Japanese (Japan)', lang: 'ja-JP' },
    { name: 'Microsoft Nanami Online (Natural) - Japanese (Japan)', lang: 'ja-JP' },
  ];
  assert.equal(selectJapaneseVoice(mixed)?.name, 'Microsoft Nanami Online (Natural) - Japanese (Japan)');
});

test('subscribeActiveSpeakingId and stopSpeaking maintain clean global playback state', () => {
  const seen = [];
  const unsubscribe = subscribeActiveSpeakingId((id) => seen.push(id));
  assert.equal(getActiveSpeakingId(), null);
  stopSpeaking();
  assert.equal(getActiveSpeakingId(), null);
  unsubscribe();
  assert.deepEqual(seen, []);
});

test('parseRubySegments, findHighlightMatches, and formatRelativeHours handle Japanese learning text cleanly', () => {
  const ruby = parseRubySegments('東京[とうきょう]23区[く]の物価[ぶっか]');
  assert.deepEqual(ruby, [
    { type: 'ruby', base: '東京', reading: 'とうきょう' },
    { type: 'text', value: '23' },
    { type: 'ruby', base: '区', reading: 'く' },
    { type: 'text', value: 'の' },
    { type: 'ruby', base: '物価', reading: 'ぶっか' },
  ]);

  // 交ぜ書き與送假名混合標記容錯（避免出現原始 [ろうえい]、[きりぬき] 括號）
  assert.deepEqual(parseRubySegments('個人[こじん]情報[じょうほう]が漏えい[ろうえい]した'), [
    { type: 'ruby', base: '個人', reading: 'こじん' },
    { type: 'ruby', base: '情報', reading: 'じょうほう' },
    { type: 'text', value: 'が' },
    { type: 'ruby', base: '漏', reading: 'ろう' },
    { type: 'text', value: 'えいした' },
  ]);

  assert.deepEqual(parseRubySegments('この切り抜き[きりぬき]動画[どうが]'), [
    { type: 'text', value: 'この' },
    { type: 'ruby', base: '切', reading: 'き' },
    { type: 'text', value: 'り' },
    { type: 'ruby', base: '抜', reading: 'ぬ' },
    { type: 'text', value: 'き' },
    { type: 'ruby', base: '動画', reading: 'どうが' },
  ]);

  // 容錯「1か月前倒[まえだお]し」（量詞漏標 [げつ]）以及「切り抜[きりぬ]き」「酔っ払[よっぱら]い」（讀音放在末漢字後）
  assert.deepEqual(parseRubySegments('予定[よてい]を1か月前倒[まえだお]しする。'), [
    { type: 'ruby', base: '予定', reading: 'よてい' },
    { type: 'text', value: 'を1か' },
    { type: 'ruby', base: '月', reading: 'げつ' },
    { type: 'ruby', base: '前倒', reading: 'まえだお' },
    { type: 'text', value: 'しする。' },
  ]);

  assert.deepEqual(parseRubySegments('この切り抜[きりぬ]き動画[どうが]と酔っ払[よっぱら]い'), [
    { type: 'text', value: 'この' },
    { type: 'ruby', base: '切', reading: 'き' },
    { type: 'text', value: 'り' },
    { type: 'ruby', base: '抜', reading: 'ぬ' },
    { type: 'text', value: 'き' },
    { type: 'ruby', base: '動画', reading: 'どうが' },
    { type: 'text', value: 'と' },
    { type: 'ruby', base: '酔', reading: 'よ' },
    { type: 'text', value: 'っ' },
    { type: 'ruby', base: '払', reading: 'ぱら' },
    { type: 'text', value: 'い' },
  ]);

  // 目標單字高亮時，若前一個未標音漢字被誤吞則依目標讀音拆開；但保留正常的複合詞（如無所属）
  assert.deepEqual(findRubyHighlightSegments('3年前倒[まえだお]しする', '前倒し', 'まえだおし'), [
    { type: 'text', value: '3', highlight: false },
    { type: 'text', value: '年', highlight: false },
    { type: 'ruby', base: '前倒', reading: 'まえだお', highlight: true },
    { type: 'text', value: 'し', highlight: true },
    { type: 'text', value: 'する', highlight: false },
  ]);
  assert.deepEqual(findRubyHighlightSegments('無所属[むしょぞく]の議員[ぎいん]', '所属', 'しょぞく'), [
    { type: 'ruby', base: '無所属', reading: 'むしょぞく', highlight: true },
    { type: 'text', value: 'の', highlight: false },
    { type: 'ruby', base: '議員', reading: 'ぎいん', highlight: false },
  ]);

  // 英文縮寫標音、重複整詞標音、孤立 [かな] 與誤寫漢字註解括號防漏
  assert.deepEqual(parseRubySegments('やEV[いーぶい]税制[ぜいせい]・FF[エフエフ]'), [
    { type: 'text', value: 'や' },
    { type: 'ruby', base: 'EV', reading: 'いーぶい' },
    { type: 'ruby', base: '税制', reading: 'ぜいせい' },
    { type: 'text', value: '・' },
    { type: 'ruby', base: 'FF', reading: 'エフエフ' },
  ]);
  assert.deepEqual(parseRubySegments('言[い]われた[いわれた]・知[し]った[しった]'), [
    { type: 'ruby', base: '言', reading: 'い' },
    { type: 'text', value: 'われた・' },
    { type: 'ruby', base: '知', reading: 'し' },
    { type: 'text', value: 'った' },
  ]);
  assert.deepEqual(parseRubySegments('の[なか]から空[そら][と]べたりマジ[真剣]やばい[危]'), [
    { type: 'text', value: 'のなかから' },
    { type: 'ruby', base: '空', reading: 'そら' },
    { type: 'text', value: 'とべたりマジやばい' },
  ]);

  assert.deepEqual(parseRubySegments('私は話す[はなす]・お知らせ[おしらせ]・神エイム[かみえいむ]・いじめ[いじめ]・[01:23]'), [
    { type: 'text', value: '私は' },
    { type: 'ruby', base: '話', reading: 'はな' },
    { type: 'text', value: 'す・お' },
    { type: 'ruby', base: '知', reading: 'し' },
    { type: 'text', value: 'らせ・' },
    { type: 'ruby', base: '神', reading: 'かみ' },
    { type: 'text', value: 'エイム・いじめ・[01:23]' },
  ]);

  assert.equal(
    maskTargetInRubySentence('機密[きみつ]情報[じょうほう]の漏えい[ろうえい]を防[ふせ]ぐ。', '漏えい'),
    '機密[きみつ]情報[じょうほう]の【＿＿】を防[ふせ]ぐ。'
  );
  assert.equal(
    maskTargetInRubySentence('この切り抜き[きりぬき]動画[どうが]を作[つく]る。', '切り抜き'),
    'この【＿＿】動画[どうが]を作[つく]る。'
  );

  // 動詞活用與サ変動詞高亮驗證
  const verbMatches = findHighlightMatches('今後の動向を見極めた上で判断する。', '見極める');
  assert.equal(verbMatches.some((m) => m.highlight && m.text.startsWith('見極め')), true);

  const suruMatches = findHighlightMatches('物価高が深刻化している。', '深刻化する');
  assert.equal(suruMatches.some((m) => m.highlight && m.text.startsWith('深刻化し')), true);

  const now = Date.UTC(2026, 11, 19, 12, 0, 0);
  assert.equal(formatRelativeHours('2026-12-19T09:00:00.000Z', 1, now), '3 小時前發布');
  assert.equal(formatRelativeHours('', 5, now), '5 小時前發布');
});

test('unified vocabStorage supports slang/grammar entries, SRS review intervals, and backup restore', () => {
  const slang = {
    sourceType: 'slang',
    word: '神エイム',
    reading: 'かみえいむ',
    tag: 'FPS術語',
    meaningZh: '神級瞄準',
    exampleJa: '今の神エイムやばい！',
    exampleZh: '剛剛那波神瞄超猛！',
  };
  const grammar = {
    sourceType: 'grammar',
    word: '〜じゃん',
    pos: '普通形 + じゃん',
    meaningZh: '表示確認或驚訝語氣',
    exampleJa: 'これ罠じゃん！',
    exampleZh: '這不是陷阱嗎！',
  };

  let store = toggleMasteredVocabEntry({}, slang, '2026-12-10');
  store = toggleMasteredVocabEntry(store, grammar, '2026-12-10');
  const slangKey = getVocabKey(slang);
  assert.equal(slangKey, 'slang:神エイム:かみえいむ');
  assert.equal(isVocabMastered(store, slang), true);
  assert.equal(isVocabMastered(store, grammar), true);
  assert.equal(isVocabDue(store[slangKey], '2026-12-11'), true);
  assert.equal(isVocabDue(store[slangKey], '2026-12-10'), false);

  // SRS 評級：good 進階至 Lv.1（+3 天），again 重設為 Lv.0（+1 天）
  store = reviewVocabEntry(store, slangKey, 'good', '2026-12-11');
  assert.equal(store[slangKey].srsLevel, 1);
  assert.equal(store[slangKey].nextReviewAt, '2026-12-14');
  assert.equal(store[slangKey].reviewCount, 1);

  store = reviewVocabEntry(store, slangKey, 'again', '2026-12-14');
  assert.equal(store[slangKey].srsLevel, 0);
  assert.equal(store[slangKey].nextReviewAt, '2026-12-15');

  const csv = buildAnkiCsv([store[slangKey]]);
  assert.ok(csv.includes('vspo-slang FPS術語'));

  const backup = buildBackupPayload({
    memberWeights: { 'kaga-sumire': 9 },
    masteredVocab: store,
    studyPrefs: { showReadings: false, volume: 65, muted: true },
  });
  const restored = parseBackupPayload(JSON.stringify(backup));
  assert.equal(restored.memberWeights['kaga-sumire'], 9);
  assert.equal(restored.studyPrefs.showReadings, false);
  assert.equal(restored.studyPrefs.volume, 65);
  assert.equal(restored.studyPrefs.muted, true);
  assert.equal(isVocabMastered(restored.masteredVocab, slang), true);
});

test('quizEngine creates cloze and listening questions with unique options', () => {
  assert.equal(
    maskTargetInSentence('今後の動向を見極めた上で判断する。', '見極める'),
    '今後の動向を【＿＿】上で判断する。'
  );

  const entries = [
    { key: 'k1', word: '見極める', reading: 'みきわめる', meaningZh: '看清、判斷', exampleJa: '動向を見極めた。', exampleZh: '看清了動向。' },
    { key: 'k2', word: '懸念', reading: 'けねん', meaningZh: '擔憂', exampleJa: '影響が懸念される。', exampleZh: '影響令人擔憂。' },
    { key: 'k3', word: '把握', reading: 'はあく', meaningZh: '掌握', exampleJa: '現状を把握する。', exampleZh: '掌握現狀。' },
    { key: 'k4', word: '贈呈', reading: 'ぞうてい', meaningZh: '贈送', exampleJa: '特産品が贈呈された。', exampleZh: '贈送了特產。' },
  ];

  const cloze = buildQuizQuestions(entries, entries, { mode: 'cloze', maxCount: 2, rng: () => 0.25 });
  assert.equal(cloze.length, 2);
  assert.equal(cloze[0].questionType, 'cloze');
  assert.equal(cloze[0].options.length, 4);
  assert.equal(cloze[0].options.filter((o) => o.isCorrect).length, 1);

  // 振假名克漏字必須完整隱藏答案讀音，僅保留其餘漢字平假名
  assert.equal(
    maskTargetInRubySentence(
      'この提案[ていあん]に対[たい]して慎重[しんちょう]な姿勢[しせい]を示[しめ]す。',
      '慎重'
    ),
    'この提案[ていあん]に対[たい]して【＿＿】な姿勢[しせい]を示[しめ]す。'
  );
  assert.equal(
    maskTargetInRubySentence(
      '今後[こんご]の動向[どうこう]を見極[みきわ]めた上[うえ]で判断[はんだん]する。',
      '見極める'
    ),
    '今後[こんご]の動向[どうこう]を【＿＿】上[うえ]で判断[はんだん]する。'
  );
  assert.equal(
    maskTargetInRubySentence('不幸話[ふこうばなし]を酒[さけ]のつまみにするな！', 'つまみ'),
    '不幸話[ふこうばなし]を酒[さけ]の【＿＿】にするな！'
  );

  const rubyHighlights = findRubyHighlightSegments(
    '今後[こんご]の動向[どうこう]を見極[みきわ]めた上[うえ]で判断[はんだん]する。',
    '見極める'
  );
  assert.equal(
    rubyHighlights.some((s) => s.type === 'ruby' && s.base === '見極' && s.highlight),
    true
  );

  const rubyQuiz = buildQuizQuestions(
    [
      {
        key: 'r1',
        word: '慎重',
        reading: 'しんちょう',
        meaningZh: '謹慎、慎重',
        exampleJa: 'この提案に対して慎重な姿勢を示す。',
        exampleRuby: 'この提案[ていあん]に対[たい]して慎重[しんちょう]な姿勢[しせい]を示[しめ]す。',
      },
    ],
    entries,
    { mode: 'cloze', maxCount: 1, rng: () => 0.1 }
  );
  assert.equal(
    rubyQuiz[0].promptRuby,
    'この提案[ていあん]に対[たい]して【＿＿】な姿勢[しせい]を示[しめ]す。'
  );

  const listening = buildQuizQuestions(entries, entries, { mode: 'listening', maxCount: 2, rng: () => 0.5 });
  assert.equal(listening[0].questionType, 'listening');
  assert.equal(listening[0].options.length, 4);
});

test('studyActivity computes consecutive daily streak and 7-day history', () => {
  let map = {};
  map = recordStudyAction(map, 'vocab', '2026-12-17');
  map = recordStudyAction(map, 'review', '2026-12-18');
  map = recordStudyAction(map, 'quiz', '2026-12-19');

  const summary = computeStreakSummary(map, '2026-12-19');
  assert.equal(summary.streak, 3);
  assert.equal(summary.todayActive, true);
  assert.equal(summary.last7Days.length, 7);
  assert.equal(summary.last7Days.filter((d) => d.active).length, 3);
});

test('prioritizeQuizTargets orders due -> weak -> steady and buildRetryQuestion marks retry with options', () => {
  const entries = [
    { word: 'steady', meaningZh: '穩固', srsLevel: 3, nextReviewAt: '2027-02-01' },
    { word: 'weak', meaningZh: '待加強', srsLevel: 0, nextReviewAt: '2027-01-10' },
    { word: 'due', meaningZh: '已到期', srsLevel: 2, nextReviewAt: '2027-01-01' },
  ];
  const ordered = prioritizeQuizTargets(entries, { todayStr: '2027-01-02', rng: () => 0.5 });
  assert.deepEqual(
    ordered.map((e) => e.word),
    ['due', 'weak', 'steady']
  );

  const retry = buildRetryQuestion(
    {
      id: 'q-0-due',
      word: 'due',
      isRetry: false,
      options: [
        { id: 'a', label: 'A', isCorrect: true },
        { id: 'b', label: 'B', isCorrect: false },
      ],
    },
    1,
    () => 0.1
  );
  assert.equal(retry.isRetry, true);
  assert.equal(retry.id, 'q-0-due-retry-1');
  assert.equal(retry.options.length, 2);
});

test('syncCodec compresses, embeds in URL hash, and decodes backup payloads losslessly', async () => {
  const payload = buildBackupPayload({
    memberWeights: { 'kaga-sumire': 10, 'tachibana-hinano': 7 },
    masteredVocab: {
      '懸念:けねん': { word: '懸念', reading: 'けねん', meaningZh: '憂慮', srsLevel: 1 },
    },
    studyPrefs: { darkMode: true, slowSpeech: false, volume: 85 },
  });

  const token = await encodeSyncPayload(payload);
  assert.ok(token.startsWith('v1z:') || token.startsWith('v1:'));

  const url = buildSyncUrl('https://example.com/vspo-jp-news-study/', token);
  const extracted = extractSyncTokenFromHash(new URL(url).hash);
  assert.equal(extracted, token);

  const restored = await decodeSyncPayload(url);
  assert.equal(restored.memberWeights['kaga-sumire'], 10);
  assert.equal(restored.masteredVocab['懸念:けねん'].meaningZh, '憂慮');
  assert.equal(restored.studyPrefs.darkMode, true);
  assert.equal(restored.studyPrefs.volume, 85);
});
