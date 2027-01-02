import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { DEFAULT_MEMBER_WEIGHTS, VSPO_MEMBERS } from './data/vspoMembers';
import { computeClipWeights, pickWeightedClip } from './utils/weightedPicker';
import { buildGoogleTranslateAudioLink } from './utils/tts';
import {
  MASTERED_STORAGE_KEY_V2,
  buildBackupPayload,
  getLocalDateString,
  isVocabDue,
  isVocabMastered,
  loadMasteredVocab,
  parseBackupPayload,
  reviewVocabEntry,
  toggleMasteredVocabEntry,
} from './utils/vocabStorage';
import {
  STUDY_ACTIVITY_KEY,
  computeStreakSummary,
  loadStudyActivity,
  recordStudyAction,
} from './utils/studyActivity';
import {
  buildSyncUrl,
  decodeSyncPayload,
  encodeSyncPayload,
  extractSyncTokenFromHash,
} from './utils/syncCodec';
import { Header } from './components/Header';
import { NewsSection } from './components/NewsSection';
import { VspoClipSection } from './components/VspoClipSection';
import { LoadingSkeleton } from './components/LoadingSkeleton';
import { SelectionLookup } from './components/SelectionLookup';

// 抽屜與測驗模組採按需動態拆包，縮減首屏 JS 載入與解析時間
const WeightDrawer = lazy(() =>
  import('./components/WeightDrawer').then((m) => ({ default: m.WeightDrawer }))
);
const VocabReviewModal = lazy(() =>
  import('./components/VocabReviewModal').then((m) => ({ default: m.VocabReviewModal }))
);

const STORAGE_KEYS = {
  WEIGHTS: 'vspo_member_weights_v1',
  DAILY_PICK: 'vspo_daily_pick_v1',
  STUDY_PREFS: 'jp_study_prefs_v1',
};

const DEFAULT_STUDY_PREFS = {
  showReadings: true,
  hideMeanings: false,
  slowSpeech: false,
  volume: 100,
  muted: false,
  darkMode: false,
  weightMode: 'max',
};

function loadJsonStorage(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function getInitialWeights() {
  const saved = loadJsonStorage(STORAGE_KEYS.WEIGHTS, null);
  return saved ? { ...DEFAULT_MEMBER_WEIGHTS, ...saved } : { ...DEFAULT_MEMBER_WEIGHTS };
}

function getInitialStudyPrefs() {
  const saved = loadJsonStorage(STORAGE_KEYS.STUDY_PREFS, null);
  if (!saved) return { ...DEFAULT_STUDY_PREFS };
  return {
    showReadings:
      typeof saved.showReadings === 'boolean' ? saved.showReadings : DEFAULT_STUDY_PREFS.showReadings,
    hideMeanings:
      typeof saved.hideMeanings === 'boolean' ? saved.hideMeanings : DEFAULT_STUDY_PREFS.hideMeanings,
    slowSpeech:
      typeof saved.slowSpeech === 'boolean' ? saved.slowSpeech : DEFAULT_STUDY_PREFS.slowSpeech,
    volume:
      typeof saved.volume === 'number' && !Number.isNaN(saved.volume)
        ? Math.max(0, Math.min(100, Math.round(saved.volume)))
        : DEFAULT_STUDY_PREFS.volume,
    muted: typeof saved.muted === 'boolean' ? saved.muted : DEFAULT_STUDY_PREFS.muted,
    darkMode:
      typeof saved.darkMode === 'boolean' ? saved.darkMode : DEFAULT_STUDY_PREFS.darkMode,
    weightMode:
      saved.weightMode === 'sum' || saved.weightMode === 'max'
        ? saved.weightMode
        : DEFAULT_STUDY_PREFS.weightMode,
  };
}

function resolveInitialPick(dailyData, weights, weightMode = 'max') {
  const savedPick = loadJsonStorage(STORAGE_KEYS.DAILY_PICK, null);
  if (
    savedPick &&
    savedPick.date === dailyData.meta.date &&
    dailyData.clipCandidates.some((c) => c.id === savedPick.clipId)
  ) {
    return {
      clipId: savedPick.clipId,
      isZeroWeightFallback: Boolean(savedPick.isZeroWeightFallback),
    };
  }
  const initial = pickWeightedClip(dailyData.clipCandidates, weights, null, { mode: weightMode });
  return {
    clipId: initial.selected?.clip.id || dailyData.clipCandidates[0]?.id,
    isZeroWeightFallback: initial.isZeroWeightFallback,
  };
}

export default function App() {
  const [dailyData, setDailyData] = useState(null);
  const [archiveDates, setArchiveDates] = useState([]);
  const [latestArchiveDate, setLatestArchiveDate] = useState(null);
  const [activeView, setActiveView] = useState('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reviewMounted, setReviewMounted] = useState(false);
  const [reviewLaunch, setReviewLaunch] = useState({
    open: false,
    initialTab: 'list',
    customQuizScope: null,
    nonce: 0,
  });
  const [ttsNoticeText, setTtsNoticeText] = useState(null);
  const [syncNoticeText, setSyncNoticeText] = useState(null);
  const archiveCacheRef = useRef(new Map());

  const [memberWeights, setMemberWeights] = useState(getInitialWeights);
  const weightsRef = useRef(memberWeights);
  weightsRef.current = memberWeights;

  const [masteredVocab, setMasteredVocab] = useState(() => loadMasteredVocab());
  const [studyPrefs, setStudyPrefs] = useState(getInitialStudyPrefs);
  const [studyActivity, setStudyActivity] = useState(() => loadStudyActivity());
  const [pickState, setPickState] = useState(null);
  const weightModeRef = useRef(studyPrefs.weightMode);
  weightModeRef.current = studyPrefs.weightMode;
  const mainContentRef = useRef(null);

  useEffect(() => {
    let cancelled = false;

    async function loadDailyContent() {
      try {
        const [res, archiveRes] = await Promise.all([
          fetch('./data/daily-content.json', { cache: 'no-cache' }),
          fetch('./data/archive/index.json', { cache: 'no-cache' }).catch(() => null),
        ]);
        const json = res.ok ? await res.json() : null;
        if (!cancelled && archiveRes?.ok) {
          try {
            const archiveIdx = await archiveRes.json();
            if (Array.isArray(archiveIdx?.dates) && archiveIdx.dates.length > 0) {
              setArchiveDates(archiveIdx.dates);
              setLatestArchiveDate(archiveIdx.latest || archiveIdx.dates[0]);
            }
          } catch {
            // 忽略無效存檔索引
          }
        }
        if (
          !cancelled &&
          json &&
          Array.isArray(json.news) &&
          Array.isArray(json.clipCandidates) &&
          json.news.length > 0 &&
          json.clipCandidates.length > 0
        ) {
          if (json.meta?.date) {
            archiveCacheRef.current.set(json.meta.date, json);
          }
          setDailyData(json);
          setPickState(resolveInitialPick(json, weightsRef.current, weightModeRef.current));
          return;
        }
      } catch {
        // 讀取失敗時動態載入內建 Mock Data，避免將假資料打進主 bundle
      }

      const { MOCK_DAILY_DATA } = await import('./data/mockDailyData');
      if (!cancelled) {
        setDailyData(MOCK_DAILY_DATA);
        setPickState(resolveInitialPick(MOCK_DAILY_DATA, weightsRef.current, weightModeRef.current));
      }
    }

    loadDailyContent();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.WEIGHTS, JSON.stringify(memberWeights));
    } catch {
      // Ignore storage quota errors
    }
  }, [memberWeights]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MASTERED_STORAGE_KEY_V2, JSON.stringify(masteredVocab));
    } catch {
      // Ignore storage quota errors
    }
  }, [masteredVocab]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.STUDY_PREFS, JSON.stringify(studyPrefs));
    } catch {
      // Ignore storage quota errors
    }
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = studyPrefs.darkMode ? 'dark' : 'light';
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', studyPrefs.darkMode ? '#121622' : '#f5f2eb');
      }
    }
  }, [studyPrefs]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STUDY_ACTIVITY_KEY, JSON.stringify(studyActivity));
    } catch {
      // Ignore storage quota errors
    }
  }, [studyActivity]);

  useEffect(() => {
    if (!dailyData || !pickState?.clipId) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.DAILY_PICK,
        JSON.stringify({
          date: dailyData.meta.date,
          clipId: pickState.clipId,
          isZeroWeightFallback: pickState.isZeroWeightFallback,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [dailyData, pickState]);

  const scoredPool = useMemo(
    () =>
      dailyData
        ? computeClipWeights(dailyData.clipCandidates, memberWeights, {
            mode: studyPrefs.weightMode,
          })
        : [],
    [dailyData, memberWeights, studyPrefs.weightMode]
  );

  const selectedScored = useMemo(
    () => scoredPool.find((item) => item.clip.id === pickState?.clipId) || scoredPool[0] || null,
    [scoredPool, pickState]
  );

  const candidateMemberIds = useMemo(() => {
    const ids = new Set();
    for (const clip of dailyData?.clipCandidates || []) {
      for (const id of clip.memberIds) {
        ids.add(id);
      }
    }
    return ids;
  }, [dailyData]);

  const totalVocabCount = useMemo(
    () => (dailyData?.news || []).reduce((sum, article) => sum + article.vocabulary.length, 0),
    [dailyData]
  );

  const masteredCount = useMemo(
    () =>
      (dailyData?.news || []).reduce(
        (sum, article) =>
          sum +
          article.vocabulary.filter((v) => isVocabMastered(masteredVocab, v)).length,
        0
      ),
    [dailyData, masteredVocab]
  );

  const totalSavedVocabCount = useMemo(
    () => Object.keys(masteredVocab).length,
    [masteredVocab]
  );

  const dueVocabCount = useMemo(() => {
    const today = getLocalDateString();
    return Object.values(masteredVocab).filter((entry) => isVocabDue(entry, today)).length;
  }, [masteredVocab]);

  const streakSummary = useMemo(
    () => computeStreakSummary(studyActivity, getLocalDateString()),
    [studyActivity]
  );

  const quizFallbackPool = useMemo(() => {
    const list = [];
    for (const article of dailyData?.news || []) {
      for (const v of article.vocabulary || []) {
        list.push({ ...v, sourceType: 'news' });
      }
    }
    for (const clip of dailyData?.clipCandidates || []) {
      for (const s of clip.slangVocab || []) {
        list.push({
          sourceType: 'slang',
          word: s.term,
          reading: s.reading || '',
          meaningZh: s.meaningZh || '',
          exampleJa: s.exampleJa || '',
          exampleRuby: s.exampleRuby || '',
          exampleZh: s.exampleZh || '',
        });
      }
    }
    return list;
  }, [dailyData]);

  const handleStudyActivity = useCallback((actionType) => {
    setStudyActivity((prev) => recordStudyAction(prev, actionType));
  }, []);

  const currentDateRef = useRef(dailyData?.meta?.date);
  currentDateRef.current = dailyData?.meta?.date;

  const activeMembersCount = useMemo(
    () => VSPO_MEMBERS.filter((m) => (memberWeights[m.id] ?? 0) > 0).length,
    [memberWeights]
  );

  // 偵測網址 #sync=... 跨裝置同步連結，自動解壓縮合併並清理網址列
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const token = extractSyncTokenFromHash(window.location.hash);
    if (!token) return undefined;
    let cancelled = false;

    decodeSyncPayload(token)
      .then((restored) => {
        if (cancelled) return;
        const importedParts = [];
        if (restored.masteredVocab) {
          const count = Object.keys(restored.masteredVocab).length;
          setMasteredVocab((prev) => ({ ...prev, ...restored.masteredVocab }));
          importedParts.push(`合併 ${count} 筆生詞`);
        }
        if (restored.memberWeights) {
          setMemberWeights((prev) => ({ ...prev, ...restored.memberWeights }));
          importedParts.push('還原成員權重');
        }
        if (restored.studyPrefs) {
          setStudyPrefs((prev) => ({ ...prev, ...restored.studyPrefs }));
          importedParts.push('還原顯示偏好');
        }
        setSyncNoticeText(`跨裝置同步完成：${importedParts.join('、') || '已更新設定'}。`);
      })
      .catch((err) => {
        if (!cancelled) {
          setSyncNoticeText(`同步連結無效或已損毀：${err?.message || '請重新產生連結'}`);
        }
      })
      .finally(() => {
        try {
          window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        } catch {
          // ignore
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectDate = async (targetDate) => {
    if (!targetDate || targetDate === dailyData?.meta?.date) return;
    const cached = archiveCacheRef.current.get(targetDate);
    if (cached) {
      setDailyData(cached);
      setPickState(resolveInitialPick(cached, weightsRef.current, weightModeRef.current));
      return;
    }
    const url =
      targetDate === latestArchiveDate
        ? './data/daily-content.json'
        : `./data/archive/${encodeURIComponent(targetDate)}.json`;
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return;
      const json = await res.json();
      if (json && Array.isArray(json.news) && Array.isArray(json.clipCandidates)) {
        archiveCacheRef.current.set(targetDate, json);
        setDailyData(json);
        setPickState(resolveInitialPick(json, weightsRef.current, weightModeRef.current));
      }
    } catch {
      // 忽略單次歷史切換失敗
    }
  };

  const handleToggleMastered = useCallback(
    (vocab) => {
      setMasteredVocab((prev) =>
        toggleMasteredVocabEntry(prev, vocab, currentDateRef.current)
      );
      handleStudyActivity('vocab');
    },
    [handleStudyActivity]
  );

  const handleAddCustomVocab = useCallback(
    (vocab) => {
      setMasteredVocab((prev) => {
        if (isVocabMastered(prev, vocab)) return prev;
        return toggleMasteredVocabEntry(prev, vocab, currentDateRef.current);
      });
      handleStudyActivity('vocab');
    },
    [handleStudyActivity]
  );

  const handleReviewVocab = useCallback(
    (vocabKey, rating) => {
      setMasteredVocab((prev) => reviewVocabEntry(prev, vocabKey, rating));
      handleStudyActivity('review');
    },
    [handleStudyActivity]
  );

  const handleRemoveVocab = useCallback((vocabKey) => {
    setMasteredVocab((prev) => {
      const next = { ...prev };
      delete next[vocabKey];
      return next;
    });
  }, []);

  const handleCopySyncLink = async () => {
    const payload = buildBackupPayload({ memberWeights, masteredVocab, studyPrefs });
    const token = await encodeSyncPayload(payload);
    const baseHref = `${window.location.origin}${window.location.pathname}${window.location.search}`;
    const syncUrl = buildSyncUrl(baseHref, token);
    if (syncUrl.length > 16000) {
      throw new Error('生詞量較大，同步網址過長，請改用 JSON 備份檔');
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(syncUrl);
      return `已複製跨裝置同步連結（約 ${Math.round(syncUrl.length / 100) / 10} KB），在手機開啟即可自動合併！`;
    }
    window.prompt('請複製以下跨裝置同步連結：', syncUrl);
    return '已產生跨裝置同步連結，貼到其他裝置瀏覽器開啟即可自動合併。';
  };

  const handleExportBackup = () => {
    const payload = buildBackupPayload({ memberWeights, masteredVocab, studyPrefs });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `vspo-jp-study-backup-${getLocalDateString()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (rawText) => {
    const restored = parseBackupPayload(rawText);
    const importedParts = [];
    if (restored.masteredVocab) {
      const count = Object.keys(restored.masteredVocab).length;
      setMasteredVocab((prev) => ({ ...prev, ...restored.masteredVocab }));
      importedParts.push(`合併 ${count} 筆生詞`);
    }
    if (restored.memberWeights) {
      setMemberWeights((prev) => ({ ...prev, ...restored.memberWeights }));
      importedParts.push('還原成員權重');
    }
    if (restored.studyPrefs) {
      setStudyPrefs((prev) => ({ ...prev, ...restored.studyPrefs }));
      importedParts.push('還原顯示偏好');
    }
    return `匯入完成：${importedParts.join('、') || '無變更'}。`;
  };

  const handleChangeWeight = (memberId, value) => {
    setMemberWeights((prev) => ({
      ...prev,
      [memberId]: Math.max(0, Math.min(10, value)),
    }));
  };

  const handleSetAllWeights = (value) => {
    const next = {};
    for (const member of VSPO_MEMBERS) {
      next[member.id] = value;
    }
    setMemberWeights(next);
  };

  const handleRandomizeWeights = () => {
    const next = {};
    for (const member of VSPO_MEMBERS) {
      next[member.id] = Math.floor(Math.random() * 11);
    }
    setMemberWeights(next);
  };

  const handleReroll = () => {
    if (!dailyData) return;
    const result = pickWeightedClip(
      dailyData.clipCandidates,
      memberWeights,
      pickState?.clipId,
      { mode: studyPrefs.weightMode }
    );
    if (result.selected) {
      setPickState({
        clipId: result.selected.clip.id,
        isZeroWeightFallback: result.isZeroWeightFallback,
      });
    }
  };

  const handleCloseDrawer = () => {
    setDrawerOpen(false);
    if (!dailyData || !selectedScored) return;
    const hasPositiveCandidate = scoredPool.some((item) => item.rawScore > 0);
    if (selectedScored.rawScore === 0 && hasPositiveCandidate) {
      handleReroll();
    }
  };

  const handleSelectPreview = (clipId) => {
    setPickState({
      clipId,
      isZeroWeightFallback: false,
    });
  };

  const handleApplyAndReroll = () => {
    handleReroll();
    setDrawerOpen(false);
  };

  const ttsRate = studyPrefs.slowSpeech ? 0.8 : 1.0;
  const effectiveVolume = studyPrefs.muted
    ? 0
    : Math.max(0, Math.min(1, Number(studyPrefs.volume ?? 100) / 100));

  const handleOpenWeights = useCallback(() => setDrawerOpen(true), []);

  const handleOpenReview = useCallback(() => {
    setReviewMounted(true);
    setReviewLaunch((prev) => ({
      open: true,
      initialTab: 'list',
      customQuizScope: null,
      nonce: prev.nonce + 1,
    }));
  }, []);

  const handleOpenQuiz = useCallback((customScope = null) => {
    setReviewMounted(true);
    setReviewLaunch((prev) => ({
      open: true,
      initialTab: 'quiz',
      customQuizScope: customScope,
      nonce: prev.nonce + 1,
    }));
  }, []);

  const handleCloseReview = useCallback(() => {
    setReviewLaunch((prev) => ({ ...prev, open: false }));
  }, []);

  const handleChangeVolume = useCallback((nextVal) => {
    const safe = Math.max(0, Math.min(100, Math.round(Number(nextVal) || 0)));
    setStudyPrefs((prev) => ({
      ...prev,
      volume: safe > 0 ? safe : prev.volume,
      muted: safe === 0,
    }));
  }, []);

  const handleToggleMuted = useCallback(() => {
    setStudyPrefs((prev) => ({
      ...prev,
      muted: !prev.muted,
      volume: prev.muted && prev.volume === 0 ? 80 : prev.volume,
    }));
  }, []);

  const toggleStudyPref = (key) => {
    setStudyPrefs((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="app-shell">
      <Header
        date={dailyData?.meta?.date || '載入中...'}
        archiveDates={archiveDates}
        onSelectDate={handleSelectDate}
        activeView={activeView}
        onChangeView={setActiveView}
        showReadings={studyPrefs.showReadings}
        hideMeanings={studyPrefs.hideMeanings}
        slowSpeech={studyPrefs.slowSpeech}
        volume={studyPrefs.volume}
        muted={studyPrefs.muted}
        darkMode={studyPrefs.darkMode}
        onToggleReadings={() => toggleStudyPref('showReadings')}
        onToggleHideMeanings={() => toggleStudyPref('hideMeanings')}
        onToggleSlowSpeech={() => toggleStudyPref('slowSpeech')}
        onChangeVolume={handleChangeVolume}
        onToggleMuted={handleToggleMuted}
        onToggleDarkMode={() => toggleStudyPref('darkMode')}
        streakSummary={streakSummary}
        masteredCount={masteredCount}
        totalVocabCount={totalVocabCount}
        totalSavedVocabCount={totalSavedVocabCount}
        dueVocabCount={dueVocabCount}
        activeMembersCount={activeMembersCount}
        totalMembersCount={VSPO_MEMBERS.length}
        onOpenWeights={handleOpenWeights}
        onOpenReview={handleOpenReview}
        onOpenQuiz={() => handleOpenQuiz(null)}
      />

      <main ref={mainContentRef} className="container main-content">
        {!dailyData ? (
          <LoadingSkeleton />
        ) : (
          <>
            {(activeView === 'all' || activeView === 'news') && (
              <NewsSection
                articles={dailyData.news}
                currentDate={dailyData.meta.date}
                showReadings={studyPrefs.showReadings}
                hideMeanings={studyPrefs.hideMeanings}
                ttsRate={ttsRate}
                ttsVolume={effectiveVolume}
                masteredVocab={masteredVocab}
                onToggleMastered={handleToggleMastered}
                onStartQuiz={handleOpenQuiz}
                onTtsUnavailable={setTtsNoticeText}
              />
            )}

            {(activeView === 'all' || activeView === 'vspo') && (
              <VspoClipSection
                selectedScored={selectedScored}
                scoredPool={scoredPool}
                isZeroWeightFallback={Boolean(pickState?.isZeroWeightFallback)}
                isLiveMode={dailyData.meta.mode === 'live'}
                memberWeights={memberWeights}
                masteredVocab={masteredVocab}
                showReadings={studyPrefs.showReadings}
                hideMeanings={studyPrefs.hideMeanings}
                ttsRate={ttsRate}
                volume={effectiveVolume}
                onReroll={handleReroll}
                onSelectPreview={handleSelectPreview}
                onOpenWeights={handleOpenWeights}
                onToggleMastered={handleToggleMastered}
                onStartQuiz={handleOpenQuiz}
                onStudyActivity={handleStudyActivity}
                onTtsUnavailable={setTtsNoticeText}
              />
            )}
          </>
        )}
      </main>

      <footer className="site-footer">
        <div
          className="container"
          style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}
        >
          <span>
            日語時事 × ぶいすぽっ！每日學習誌 —{' '}
            {dailyData?.meta?.mode === 'live' ? '每日自動更新資料版' : '示範資料模式'}
          </span>
          <span>自動排程架構：GitHub Actions + NHK RSS / YouTube &amp; Holodex API + Gemini API</span>
        </div>
      </footer>

      {drawerOpen && (
        <Suspense fallback={null}>
          <WeightDrawer
            isOpen={drawerOpen}
            onClose={handleCloseDrawer}
            memberWeights={memberWeights}
            weightMode={studyPrefs.weightMode}
            onChangeWeightMode={(mode) => setStudyPrefs((prev) => ({ ...prev, weightMode: mode }))}
            onChangeWeight={handleChangeWeight}
            onSetAllWeights={handleSetAllWeights}
            onRandomizeWeights={handleRandomizeWeights}
            onApplyAndReroll={handleApplyAndReroll}
            candidateMemberIds={candidateMemberIds}
          />
        </Suspense>
      )}

      {reviewMounted && (
        <Suspense fallback={null}>
          <VocabReviewModal
            isOpen={reviewLaunch.open}
            initialTab={reviewLaunch.initialTab}
            customQuizScope={reviewLaunch.customQuizScope}
            launchNonce={reviewLaunch.nonce}
            onClose={handleCloseReview}
            masteredMap={masteredVocab}
            quizFallbackPool={quizFallbackPool}
            showReadings={studyPrefs.showReadings}
            hideMeanings={studyPrefs.hideMeanings}
            slowSpeech={studyPrefs.slowSpeech}
            ttsVolume={effectiveVolume}
            onToggleSlowSpeech={() => toggleStudyPref('slowSpeech')}
            onReviewVocab={handleReviewVocab}
            onRemoveVocab={handleRemoveVocab}
            onAddCustomVocab={handleAddCustomVocab}
            onStudyActivity={handleStudyActivity}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onCopySyncLink={handleCopySyncLink}
            onTtsUnavailable={setTtsNoticeText}
          />
        </Suspense>
      )}

      <SelectionLookup
        containerRef={mainContentRef}
        ttsRate={ttsRate}
        ttsVolume={effectiveVolume}
        onAddCustomVocab={handleAddCustomVocab}
        onTtsUnavailable={setTtsNoticeText}
      />

      {syncNoticeText && (
        <div className="tts-toast is-sync-toast" role="status">
          <div className="tts-toast-body">
            <div className="tts-toast-title">跨裝置學習資料同步</div>
            <div>{syncNoticeText}</div>
          </div>
          <button
            type="button"
            className="tts-toast-close"
            onClick={() => setSyncNoticeText(null)}
            aria-label="關閉同步提示"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {ttsNoticeText && (
        <div className="tts-toast" role="alert">
          <div className="tts-toast-body">
            <div className="tts-toast-title">未偵測到日語語音引擎（ja-JP）</div>
            <div>
              已攔截朗讀以避免以中文發音念漢字。建議改用 Chrome／Edge 開啟（內建線上日語語音），或於
              Windows「設定 → 時間與語言 → 語音」新增日文語音包。
            </div>
            <div className="tts-toast-actions">
              <a
                href={buildGoogleTranslateAudioLink(ttsNoticeText)}
                target="_blank"
                rel="noopener noreferrer"
                className="tts-toast-link"
              >
                <span>於 Google 翻譯聽「{ttsNoticeText.slice(0, 14)}{ttsNoticeText.length > 14 ? '…' : ''}」</span>
                <ExternalLink size={12} />
              </a>
            </div>
          </div>
          <button
            type="button"
            className="tts-toast-close"
            onClick={() => setTtsNoticeText(null)}
            aria-label="關閉語音提示"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
