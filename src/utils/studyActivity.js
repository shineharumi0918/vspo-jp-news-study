import { addDaysToDate, getLocalDateString } from './vocabStorage.js';

export const STUDY_ACTIVITY_KEY = 'jp_study_activity_v1';

export function loadStudyActivity(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STUDY_ACTIVITY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function recordStudyAction(activityMap, actionType = 'vocab', dateStr = getLocalDateString()) {
  const prevDay = activityMap?.[dateStr] || { vocab: 0, review: 0, quiz: 0, vspo: 0 };
  const next = {
    ...(activityMap || {}),
    [dateStr]: {
      ...prevDay,
      [actionType]: (Number(prevDay[actionType]) || 0) + 1,
    },
  };

  // 僅保留近 60 天打卡紀錄，避免 localStorage 膨脹
  const cutoff = addDaysToDate(dateStr, -60);
  for (const key of Object.keys(next)) {
    if (key < cutoff) {
      delete next[key];
    }
  }
  return next;
}

export function isDayActive(dayRecord) {
  if (!dayRecord || typeof dayRecord !== 'object') return false;
  return (
    (Number(dayRecord.vocab) || 0) +
      (Number(dayRecord.review) || 0) +
      (Number(dayRecord.quiz) || 0) +
      (Number(dayRecord.vspo) || 0) >
    0
  );
}

/**
 * 計算截至今日（或昨日，避免隔天清晨歸零焦慮）的連續學習天數，以及近 7 日打卡紀錄。
 */
export function computeStreakSummary(activityMap = {}, todayStr = getLocalDateString()) {
  const last7Days = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = addDaysToDate(todayStr, -offset);
    last7Days.push({
      date,
      active: isDayActive(activityMap[date]),
    });
  }

  let streak = 0;
  let cursor = isDayActive(activityMap[todayStr]) ? todayStr : addDaysToDate(todayStr, -1);
  while (isDayActive(activityMap[cursor])) {
    streak += 1;
    cursor = addDaysToDate(cursor, -1);
    if (streak >= 365) break;
  }

  return {
    streak,
    todayActive: isDayActive(activityMap[todayStr]),
    last7Days,
  };
}
