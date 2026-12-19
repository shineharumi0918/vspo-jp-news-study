/**
 * 計算候選切り抜き影片的加權分數與命中機率。
 * mode:
 * - 'sum'（預設，相容既有測試）：取參與成員權重總和。
 * - 'max'（單推優先）：以同台最高權重成員為主，其餘正權重成員僅加計 15%，避免多人大合集稀釋單推機率。
 */
export function computeClipWeights(candidates, memberWeights, { mode = 'sum' } = {}) {
  const scored = candidates.map((clip) => {
    const memberBreakdown = clip.memberIds.map((id) => ({
      id,
      weight: Math.max(0, Number(memberWeights[id] ?? 0)),
    }));
    const sumWeights = memberBreakdown.reduce((sum, item) => sum + item.weight, 0);
    const maxWeight = memberBreakdown.reduce((max, item) => Math.max(max, item.weight), 0);

    let rawScore = sumWeights;
    if (mode === 'max') {
      rawScore =
        maxWeight > 0
          ? Number((maxWeight + 0.15 * (sumWeights - maxWeight)).toFixed(2))
          : 0;
    }

    return {
      clip,
      rawScore,
      memberBreakdown,
    };
  });

  const totalScore = scored.reduce((sum, item) => sum + item.rawScore, 0);

  return scored.map((item) => ({
    ...item,
    probability: totalScore > 0 ? (item.rawScore / totalScore) * 100 : 100 / candidates.length,
  }));
}

/**
 * 依據成員權重加權隨機抽選 1 部影片。
 */
export function pickWeightedClip(candidates, memberWeights, excludeId = null, { mode = 'sum' } = {}) {
  if (!candidates || candidates.length === 0) {
    return { selected: null, scoredPool: [], isZeroWeightFallback: false };
  }

  const scoredPool = computeClipWeights(candidates, memberWeights, { mode });
  const nonZeroPool = scoredPool.filter((item) => item.rawScore > 0);

  if (nonZeroPool.length === 0) {
    const fallbackPool =
      excludeId && candidates.length > 1
        ? scoredPool.filter((item) => item.clip.id !== excludeId)
        : scoredPool;
    const randomIndex = Math.floor(Math.random() * fallbackPool.length);
    return {
      selected: fallbackPool[randomIndex],
      scoredPool,
      isZeroWeightFallback: true,
    };
  }

  const candidatePool =
    excludeId && nonZeroPool.length > 1
      ? nonZeroPool.filter((item) => item.clip.id !== excludeId)
      : nonZeroPool;

  const poolTotal = candidatePool.reduce((sum, item) => sum + item.rawScore, 0);
  let threshold = Math.random() * poolTotal;

  for (const item of candidatePool) {
    threshold -= item.rawScore;
    if (threshold <= 0) {
      return {
        selected: item,
        scoredPool,
        isZeroWeightFallback: false,
      };
    }
  }

  return {
    selected: candidatePool[candidatePool.length - 1],
    scoredPool,
    isZeroWeightFallback: false,
  };
}
