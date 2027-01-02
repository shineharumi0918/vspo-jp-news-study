const DEFAULT_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite-preview',
];
const DEFAULT_VIDEO_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
];
const REQUEST_TIMEOUT_MS = 25000;
const VIDEO_REQUEST_TIMEOUT_MS = 45000;
const MAX_ROUNDS = 5;
const MAX_VIDEO_ROUNDS = 2;
export const DEFAULT_MAX_VIDEO_SECONDS = 480;
let stickyWorkingModel = null;
let stickyVideoModel = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getModelCandidates() {
  const configured = process.env.GEMINI_MODEL?.trim();
  const base = configured ? [configured, ...DEFAULT_MODELS] : DEFAULT_MODELS;
  const list = stickyWorkingModel ? [stickyWorkingModel, ...base] : base;
  return [...new Set(list)];
}

function getVideoModelCandidates() {
  const configured = process.env.GEMINI_VIDEO_MODEL?.trim() || process.env.GEMINI_MODEL?.trim();
  const base = configured ? [configured, ...DEFAULT_VIDEO_MODELS] : DEFAULT_VIDEO_MODELS;
  const list = stickyVideoModel ? [stickyVideoModel, ...base] : base;
  return [...new Set(list)];
}

/**
 * 將 generateContent 大寫型別 schema 轉為標準 JSON Schema（供 Interactions API response_format 使用）。
 */
export function toJsonSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(toJsonSchema);

  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type' && typeof value === 'string') {
      out.type = value.toLowerCase();
    } else {
      out[key] = toJsonSchema(value);
    }
  }
  return out;
}

/**
 * 從 Interactions API REST 回應擷取文字輸出（同時相容新版 steps 與舊版 outputs）。
 */
export function extractInteractionText(payload) {
  if (!payload || typeof payload !== 'object') return '';

  if (Array.isArray(payload.steps)) {
    for (let i = payload.steps.length - 1; i >= 0; i -= 1) {
      const step = payload.steps[i];
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (let j = step.content.length - 1; j >= 0; j -= 1) {
        const part = step.content[j];
        if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          return part.text;
        }
      }
    }
  }

  if (Array.isArray(payload.outputs)) {
    for (let i = payload.outputs.length - 1; i >= 0; i -= 1) {
      const out = payload.outputs[i];
      if (out?.type === 'text' && typeof out.text === 'string' && out.text.trim()) {
        return out.text;
      }
    }
  }

  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }

  return '';
}

export async function generateStructuredJson({ apiKey, prompt, responseSchema }) {
  if (!apiKey) {
    throw new Error('缺少 GEMINI_API_KEY 環境變數');
  }

  const unavailableModels = new Set();
  let lastError = null;

  // 最多進行 MAX_ROUNDS 輪備援與指數退避，應對尖峰期暫時性 503 / 429 / 逾時
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const models = getModelCandidates().filter((m) => !unavailableModels.has(m));
    if (models.length === 0) break;

    for (const model of models) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.3,
              responseMimeType: 'application/json',
              responseSchema,
            },
          }),
        });

        if (res.ok) {
          const payload = await res.json();
          const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text) {
            throw new Error(`Gemini (${model}) 回傳空內容`);
          }
          const parsed = JSON.parse(text);
          stickyWorkingModel = model;
          return { data: parsed, model };
        }

        const errBody = await res.text();
        lastError = new Error(`Gemini API (${model}) HTTP ${res.status}: ${errBody.slice(0, 240)}`);

        if (res.status === 404) {
          unavailableModels.add(model);
          continue;
        }
        if (res.status === 429 || res.status >= 500) {
          console.warn(
            `  [Gemini 備援] ${model} 回應 HTTP ${res.status}（第 ${round + 1} 輪），切換下一個模型...`
          );
          await sleep(1000 * (round + 1));
          continue;
        }
        throw lastError;
      } catch (err) {
        if (err.name === 'AbortError' || err.name === 'SyntaxError' || err instanceof TypeError) {
          const reason = err.name === 'AbortError' ? `超過 ${REQUEST_TIMEOUT_MS / 1000}s 逾時` : err.message;
          lastError = new Error(`Gemini (${model}) 請求異常: ${reason}`);
          console.warn(`  [Gemini 備援] ${model} 異常（${reason}），切換下一個模型...`);
          await sleep(1000);
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }

    if (round < MAX_ROUNDS - 1) {
      await sleep(2000 * (round + 1));
    }
  }

  throw lastError || new Error('所有 Gemini 模型嘗試皆失敗');
}

const NEWS_ITEM_SCHEMA = {
  type: 'OBJECT',
  properties: {
    index: { type: 'INTEGER' },
    titleReading: { type: 'STRING' },
    titleRuby: { type: 'STRING' },
    titleZh: { type: 'STRING' },
    keySentenceJa: { type: 'STRING' },
    keySentenceRuby: { type: 'STRING' },
    keySentenceZh: { type: 'STRING' },
    summaryZh: { type: 'STRING' },
    vocabulary: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          word: { type: 'STRING' },
          reading: { type: 'STRING' },
          jlpt: { type: 'STRING', enum: ['N1', 'N2', 'N3'] },
          pos: { type: 'STRING' },
          meaningZh: { type: 'STRING' },
          exampleJa: { type: 'STRING' },
          exampleRuby: { type: 'STRING' },
          exampleZh: { type: 'STRING' },
          usageNote: { type: 'STRING' },
        },
        required: [
          'word',
          'reading',
          'jlpt',
          'pos',
          'meaningZh',
          'exampleJa',
          'exampleRuby',
          'exampleZh',
          'usageNote',
        ],
      },
    },
  },
  required: [
    'index',
    'titleReading',
    'titleRuby',
    'titleZh',
    'keySentenceJa',
    'keySentenceRuby',
    'keySentenceZh',
    'summaryZh',
    'vocabulary',
  ],
};

const NEWS_BATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: NEWS_ITEM_SCHEMA,
    },
  },
  required: ['items'],
};

const CLIP_ITEM_SCHEMA = {
  type: 'OBJECT',
  properties: {
    index: { type: 'INTEGER' },
    titleZh: { type: 'STRING' },
    gameOrTopic: { type: 'STRING' },
    contextSummaryZh: { type: 'STRING' },
    slangVocab: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          term: { type: 'STRING' },
          reading: { type: 'STRING' },
          tag: { type: 'STRING' },
          meaningZh: { type: 'STRING' },
          timestamp: { type: 'STRING' },
          exampleJa: { type: 'STRING' },
          exampleRuby: { type: 'STRING' },
          exampleZh: { type: 'STRING' },
        },
        required: ['term', 'reading', 'tag', 'meaningZh', 'timestamp', 'exampleJa', 'exampleRuby', 'exampleZh'],
      },
    },
    grammarPoints: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          pattern: { type: 'STRING' },
          connection: { type: 'STRING' },
          nuance: { type: 'STRING' },
          explanationZh: { type: 'STRING' },
          exampleJa: { type: 'STRING' },
          exampleRuby: { type: 'STRING' },
          exampleZh: { type: 'STRING' },
        },
        required: [
          'pattern',
          'connection',
          'nuance',
          'explanationZh',
          'exampleJa',
          'exampleRuby',
          'exampleZh',
        ],
      },
    },
  },
  required: ['index', 'titleZh', 'gameOrTopic', 'contextSummaryZh', 'slangVocab', 'grammarPoints'],
};

const CLIP_BATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: CLIP_ITEM_SCHEMA,
    },
  },
  required: ['items'],
};

export async function analyzeNewsBatch(apiKey, articles) {
  const listText = articles
    .map(
      (a, idx) =>
        `[新聞 index=${idx}]
- 領域分類：${a.category}
- 新聞來源：${a.source}
- 日文標題：${a.titleJa}
- 摘要／內文摘錄：${a.bodyExcerpt || a.description || a.titleJa}`
    )
    .join('\n\n');

  const prompt = `你是一位專業的台灣日語教學老師。請針對以下 ${articles.length} 篇日本新聞，分別產生繁體中文（台灣慣用語）的日語學習輔助資料，並依照對應 index 放入 items 陣列。

${listText}

【每篇新聞嚴格輸出要求】
1. index：對應上方輸入的 index 整數。
2. titleReading：將日文標題轉為完整平假名讀音（含空格斷詞）。
3. titleRuby：日文標題的振假名標記版，句中**每一個漢字都必須標上 [平假名]**（含單字漢字、量詞與複合詞交界，絕不可漏標，例如寫 東京[とうきょう]23区[く]、1か月[げつ]前倒[まえだお]し、漏[ろう]えい、取[と]り組[く]み、3社[しゃ]；不要漏標成 1か月前倒[まえだお]し，也不要寫 漏えい[ろうえい]、取り組み[とりくみ]、3社[さんしゃ]）。
4. titleZh：自然流暢的繁體中文新聞標題翻譯。
5. keySentenceJa：撰寫 1～2 句精簡自然的純日文新聞重點短句（約 45～85 字，**不可包含 [...] 讀音括號**，以原創改寫摘要方式呈現重點，並自然融入下方挑選的 1～2 個核心生詞）。
6. keySentenceRuby：keySentenceJa 的 漢字[かな] 振假名標記版。
7. keySentenceZh：keySentenceJa 的自然繁體中文翻譯。
8. summaryZh：撰寫約 110～140 個繁體中文字的新聞重點概要，條理清晰、忠於原文。
9. vocabulary：挑選 6 個出現在該篇新聞領域中的「JLPT N3～N1 核心生詞」。
   - **絕對過濾掉 JLPT N5～N4 基礎單字**（特別排除 食べる、高い、人、日本、会社、時間、今日、出席、説明、会議、確認、必要、理由、準備、利用 等 N4 以下常見詞）。
   - 優先挑選 N1、N2 程度以及新聞高頻複合詞（如 補正予算、与野党、深刻化、懸念、見極める 等）。
   - jlpt 欄位只能填 "N1"、"N2" 或 "N3"。
   - pos 請用繁體中文標註詞性（如 名詞、名詞・サ変、他動詞、自動詞、形容動詞）。
   - exampleJa 請撰寫包含該單詞的自然純日文新聞例句（**不可包含 [...] 讀音括號**），並附上 exampleRuby（句中**每一個漢字含「1か月[げつ]」「私[わたし]」等量詞與常見漢字皆須標記**，僅在純漢字後方加 [平假名]，交ぜ書き或送假名拆開寫如 1か月[げつ]前倒[まえだお]し、漏[ろう]えい、切[き]り抜[ぬ]き）與 exampleZh 繁中翻譯。
   - usageNote 請用繁體中文精簡說明該詞在新聞中的搭配詞（collocation）或語境差異。`;

  return generateStructuredJson({ apiKey, prompt, responseSchema: NEWS_BATCH_SCHEMA });
}

const CLIP_VIDEO_ITEM_SCHEMA = {
  type: 'OBJECT',
  properties: {
    hasGroundedTranscript: { type: 'BOOLEAN' },
    titleZh: { type: 'STRING' },
    gameOrTopic: { type: 'STRING' },
    contextSummaryZh: { type: 'STRING' },
    transcriptLines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          time: { type: 'STRING' },
          text: { type: 'STRING' },
          textRuby: { type: 'STRING' },
          zh: { type: 'STRING' },
        },
        required: ['time', 'text', 'textRuby', 'zh'],
      },
    },
    slangVocab: CLIP_ITEM_SCHEMA.properties.slangVocab,
    grammarPoints: CLIP_ITEM_SCHEMA.properties.grammarPoints,
  },
  required: [
    'hasGroundedTranscript',
    'titleZh',
    'gameOrTopic',
    'contextSummaryZh',
    'transcriptLines',
    'slangVocab',
    'grammarPoints',
  ],
};

function formatOffsetLabel(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function buildVideoClipAnalysisPayload(clip, { model, maxSeconds = DEFAULT_MAX_VIDEO_SECONDS } = {}) {
  const safeMax = Math.max(30, Math.floor(Number(maxSeconds) || DEFAULT_MAX_VIDEO_SECONDS));
  const clipDuration = Math.floor(Number(clip.durationSeconds) || 0);
  const endSeconds = clipDuration > 0 ? Math.min(clipDuration, safeMax) : safeMax;
  const endLabel = formatOffsetLabel(endSeconds);
  const youtubeUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(clip.youtubeId)}`;

  const prompt = `你是一位熟悉日本 VTuber 實況圈（特別是 ぶいすぽっ！ VSPO!）與日語口語教學的台灣老師。請根據這支 YouTube 切り抜き影片在 00:00～${endLabel} 區間內的「實際日語逐字稿（transcript）」，製作聽力輔助筆記。

- 影片標題：${clip.titleJa}
- 剪輯頻道：${clip.channelName}
- 影片總長度：${clip.duration}${clipDuration ? `（本次僅分析前 ${endLabel}，共 ${endSeconds} 秒）` : ''}
- 登場成員：${(clip.memberNames || []).join('、') || 'ぶいすぽっ！成員'}
- 影片說明摘錄：${clip.description?.slice(0, 300) || '無'}

【嚴格輸出要求】
1. hasGroundedTranscript：若你能清楚讀到本片 00:00～${endLabel} 的實際日文語音逐字稿，填 true；若讀不到逐字稿或無法確認對話內容與時間點，務必填 false（絕不可編造時間點）。
2. titleZh：將影片日文標題自然翻譯為台灣實況觀眾看得懂的繁體中文標題。
3. gameOrTopic：辨識影片主題（如 VALORANT、Apex Legends、Street Fighter 6、LoL、Overwatch 2、雑談・コラボ 等）。
4. contextSummaryZh：用 70～110 字繁體中文介紹該剪輯的情境看點與對話氛圍（語氣生動自然，忠於實際對話內容）。
5. transcriptLines：若 hasGroundedTranscript 為 true，從逐字稿中直接擷取 6～10 句實際聽到的日文台詞，依時間排序，每句填真實 "MM:SS"、純日文 text（**不可包含 [...] 讀音括號**，單句不超過 60 字；僅可微調明顯的語音辨識錯字如成員人名，**嚴禁依標題自行腦補未說過的話**）、振假名標記版 textRuby（漢字[平假名]）與自然簡潔的繁體中文翻譯 zh（約 15～35 字）；若為 false 則回傳空陣列 []。
6. slangVocab：列出 **剛好 5 個** 出現在本片逐字稿對話中的「口語單字 / VTuber 常用語」（優先挑選逐字稿裡真實說出口的詞彙，例如 マジ、やばい、ごめん 等實際發言）。
   - tag 可選：FPS術語、格鬥遊戲術語、MOBA術語、遊戲用語、VTuber常用語、日常口語、網路略語、擬態詞。
   - timestamp：僅在 hasGroundedTranscript 為 true 且該詞（或其語境句）確實出現在逐字稿該秒數時，填入真實 "MM:SS"（必須嚴格小於 ${endLabel}，不可填無關秒數）；若該詞未直接出現在逐字稿中，請填空字串 ""，嚴禁猜測。
   - exampleJa（純日文例句，**不可包含 [...] 讀音括號**）與 exampleZh 須貼合該成員說話口吻與主題，並於 exampleRuby 附上振假名標記（句中**每一個漢字含「私[わたし]」「間違[まちが]い」「1か月[げつ]」等皆須標記**，僅在純漢字後方加 [平假名]，交ぜ書き或送假名拆開寫，例如：不幸話[ふこうばなし]を酒[さけ]のつまみにするな！、切[き]り抜[ぬ]き動画[どうが]；**嚴禁在 [...] 內寫漢字註解如 マジ[真剣]、やばい[危]，也不可漏寫漢字只留 [み] 或重複標音如 知[し]った[しった]**）。
7. grammarPoints：列出 **3 個** 在該片段高頻出現的「實用日文口語文法 / 語氣助詞解析」（如 〜じゃん、〜ってば、〜ちゃう、〜んだけど、〜てか、〜かなって 等）。
   - connection 說明接續方式，nuance 簡述語氣色彩，explanationZh 以繁體中文說明聽力辨識重點與語感，並為 exampleJa 同步附上 exampleRuby（漢字[平假名] 振假名標記版）。`;

  return {
    endSeconds,
    body: {
      model,
      input: [
        {
          type: 'video',
          uri: youtubeUrl,
          processing: {
            type: 'static',
            start_offset: '0s',
            end_offset: `${endSeconds}s`,
            content_layers: ['transcript'],
          },
        },
        { type: 'text', text: prompt },
      ],
      generation_config: {
        temperature: 0.3,
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: toJsonSchema(CLIP_VIDEO_ITEM_SCHEMA),
      },
    },
  };
}

/**
 * 極省模式：透過 Interactions API 只讀取 YouTube URL 前 8 分鐘的 `transcript` 文字層（不送影像畫面），
 * 降低 token 消耗並保留精準時間軸；遇到 429 或不支援時會附帶 `isRateLimited` 旗標快速退回純文字流程。
 */
export async function analyzeVspoClipFromYouTube(
  apiKey,
  clip,
  { maxSeconds = DEFAULT_MAX_VIDEO_SECONDS } = {}
) {
  if (!apiKey) {
    throw new Error('缺少 GEMINI_API_KEY 環境變數');
  }

  const unavailableModels = new Set();
  let lastError = null;
  let rateLimited = false;

  for (let round = 0; round < MAX_VIDEO_ROUNDS; round += 1) {
    const models = getVideoModelCandidates().filter((m) => !unavailableModels.has(m));
    if (models.length === 0) break;

    for (const model of models) {
      const { endSeconds, body } = buildVideoClipAnalysisPayload(clip, { model, maxSeconds });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VIDEO_REQUEST_TIMEOUT_MS);

      try {
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify(body),
        });

        if (res.ok) {
          const payload = await res.json();
          const text = extractInteractionText(payload);
          if (!text) {
            throw new Error(`Gemini Interactions (${model}) 回傳空內容`);
          }
          const parsed = JSON.parse(text);
          stickyVideoModel = model;
          return { data: parsed, model, endSeconds };
        }

        const errBody = await res.text();
        lastError = new Error(
          `Gemini Interactions (${model}) HTTP ${res.status}: ${errBody.slice(0, 240)}`
        );

        if (res.status === 404) {
          unavailableModels.add(model);
          continue;
        }
        if (res.status === 400) {
          // 若是模型不支援某設定，嘗試下一個模型；若是該 YouTube 影片無法讀取或無逐字稿則立即放棄避免浪費額度
          if (/model|not supported|unsupported/i.test(errBody)) {
            unavailableModels.add(model);
            continue;
          }
          throw lastError;
        }
        if (res.status === 429) {
          rateLimited = true;
          lastError.isRateLimited = true;
          throw lastError;
        }
        if (res.status >= 500) {
          await sleep(1200 * (round + 1));
          continue;
        }
        throw lastError;
      } catch (err) {
        if (err?.isRateLimited || rateLimited) {
          err.isRateLimited = true;
          throw err;
        }
        if (err.name === 'AbortError' || err.name === 'SyntaxError' || err instanceof TypeError) {
          lastError = new Error(
            `Gemini Interactions (${model}) 異常: ${
              err.name === 'AbortError' ? `超過 ${VIDEO_REQUEST_TIMEOUT_MS / 1000}s 逾時` : err.message
            }`
          );
          await sleep(1000);
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const finalErr = lastError || new Error('Gemini Interactions 影片逐字稿解析皆失敗');
  if (rateLimited) finalErr.isRateLimited = true;
  throw finalErr;
}

export async function analyzeVspoClipsBatch(apiKey, clips) {
  const listText = clips
    .map((c, idx) => {
      const timelineBlock = c.transcriptExcerpt
        ? `\n- 日文字幕摘錄（含真實時間軸）：\n${c.transcriptExcerpt}`
        : c.chapterExcerpt
          ? `\n- 影片說明欄章節時間軸：\n${c.chapterExcerpt}`
          : '\n- 真實時間軸來源：無（請將 timestamp 留空字串 ""，嚴禁猜測）';
      return `[影片 index=${idx}]
- 影片標題：${c.titleJa}
- 剪輯頻道：${c.channelName}
- 影片長度：${c.duration}${c.durationSeconds ? `（共 ${c.durationSeconds} 秒）` : ''}
- 登場成員：${c.memberNames.join('、') || 'ぶいすぽっ！成員'}
- 影片說明摘錄：${c.description?.slice(0, 400) || '無'}${timelineBlock}`;
    })
    .join('\n\n');

  const prompt = `你是一位熟悉日本 VTuber 實況圈（特別是 ぶいすぽっ！ VSPO!）與日語口語教學的台灣老師。請針對以下 ${clips.length} 支 YouTube 切り抜き（精華剪輯），分別製作聽力輔助筆記，並依照對應 index 放入 items 陣列。

${listText}

【每支影片嚴格輸出要求】
1. index：對應上方輸入的 index 整數。
2. titleZh：將影片日文標題自然翻譯為台灣實況觀眾看得懂的繁體中文標題。
3. gameOrTopic：辨識影片主題（如 VALORANT、Apex Legends、Street Fighter 6、LoL、Overwatch 2、雑談・コラボ 等）。
4. contextSummaryZh：用 70～110 字繁體中文介紹該剪輯的情境看點與對話氛圍（語氣生動自然，不捏造具體未提及的勝負結果）。
5. slangVocab：列出 **剛好 5 個** 聽懂該遊戲／雜談題材必備的「口語單字 / VTuber 常用語」。
   - 若上方有提供「日文字幕摘錄」或「影片說明欄章節時間軸」，請優先從中取材並填入對應的真實 "MM:SS" 時間標記（必須嚴格小於該影片長度）。
   - 若上方標示「真實時間軸來源：無」，timestamp 請直接輸出空字串 ""，**嚴禁自行猜測或編造時間點**。
   - tag 可選：FPS術語、格鬥遊戲術語、MOBA術語、遊戲用語、VTuber常用語、日常口語、網路略語、擬態詞。
   - exampleJa（純日文例句，**不可包含 [...] 讀音括號**）與 exampleZh 須貼合該成員說話口吻與主題，並於 exampleRuby 附上振假名標記（句中**每一個漢字含「私[わたし]」「間違[まちが]い」「1か月[げつ]」等皆須標記**，僅在純漢字後方加 [平假名]，交ぜ書き或送假名拆開寫，例如：不幸話[ふこうばなし]を酒[さけ]のつまみにするな！、切[き]り抜[ぬ]き動画[どうが]；**嚴禁在 [...] 內寫漢字註解如 マジ[真剣]、やばい[危]，也不可漏寫漢字只留 [み] 或重複標音如 知[し]った[しった]**）。
6. grammarPoints：列出 **3 個** 在該類型實況對話高頻出現的「實用日文口語文法 / 語氣助詞解析」（如 〜じゃん、〜ってば、〜ちゃう、〜んだけど、〜てか、〜かなって 等）。
   - connection 說明接續方式，nuance 簡述語氣色彩，explanationZh 以繁體中文說明聽力辨識重點與語感，並為 exampleJa 同步附上 exampleRuby（漢字[平假名] 振假名標記版）。`;

  return generateStructuredJson({ apiKey, prompt, responseSchema: CLIP_BATCH_SCHEMA });
}
