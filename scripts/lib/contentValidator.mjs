const INLINE_RUBY_BRACKET_RE = /\[[\u3040-\u309F\u30A0-\u30FFー・\u4E00-\u9FFF々]+\]/g;

export function stripInlineRuby(text = '') {
  return String(text || '').replace(INLINE_RUBY_BRACKET_RE, '');
}

/**
 * 落盤前資料品質把關：
 * 1. 確保所有純日文欄位（keySentenceJa、exampleJa、transcriptLines[].text）不含內嵌振假名括號，避免 TTS 重複朗讀。
 * 2. 統計欄位健康度與警告（例句未包含目標詞、空清單等），於排程 log 透明回報。
 */
export function sanitizeAndAuditDailyOutput(output) {
  const warnings = [];
  let strippedCount = 0;

  const cleanText = (val, fieldLabel) => {
    const raw = String(val || '');
    const cleaned = stripInlineRuby(raw).trim();
    if (cleaned !== raw.trim()) {
      strippedCount += 1;
      warnings.push(`已清除內嵌振假名括號：${fieldLabel}`);
    }
    return cleaned;
  };

  const news = (output?.news || []).map((article, idx) => {
    const keySentenceJa = cleanText(article.keySentenceJa, `news[${idx}].keySentenceJa`);
    const vocabulary = (article.vocabulary || []).map((v, vIdx) => {
      const exampleJa = cleanText(v.exampleJa, `news[${idx}].vocabulary[${vIdx}].exampleJa`);
      const word = String(v.word || '').trim();
      if (word && exampleJa && !exampleJa.includes(word) && !exampleJa.includes(word.slice(0, Math.max(1, word.length - 1)))) {
        warnings.push(`新聞例句未直接包含目標詞幹：${word}`);
      }
      return {
        ...v,
        word,
        exampleJa,
      };
    });
    return {
      ...article,
      keySentenceJa,
      vocabulary,
    };
  });

  const clipCandidates = (output?.clipCandidates || []).map((clip, idx) => {
    const transcriptLines = (clip.transcriptLines || []).map((line, lIdx) => ({
      ...line,
      text: cleanText(line.text, `clip[${idx}].transcriptLines[${lIdx}].text`),
      textRuby: String(line.textRuby || '').trim(),
      zh: String(line.zh || '').trim(),
    }));

    const slangVocab = (clip.slangVocab || []).map((sv, sIdx) => ({
      ...sv,
      exampleJa: cleanText(sv.exampleJa, `clip[${idx}].slangVocab[${sIdx}].exampleJa`),
      timestamp: clip.timestampSource === 'none' ? '' : String(sv.timestamp || '').trim(),
    }));

    const grammarPoints = (clip.grammarPoints || []).map((gp, gIdx) => ({
      ...gp,
      exampleJa: cleanText(gp.exampleJa, `clip[${idx}].grammarPoints[${gIdx}].exampleJa`),
    }));

    return {
      ...clip,
      transcriptLines,
      slangVocab,
      grammarPoints,
    };
  });

  return {
    output: {
      ...output,
      news,
      clipCandidates,
    },
    stats: {
      strippedCount,
      warningCount: warnings.length,
    },
    warnings,
  };
}
