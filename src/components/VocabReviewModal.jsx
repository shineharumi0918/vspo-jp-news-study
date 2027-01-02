import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Search,
  Volume2,
  Download,
  Upload,
  Trash2,
  Eye,
  ListMusic,
  Square,
  HardDriveDownload,
  Link2,
  Brain,
  BookOpen,
  Plus,
  RotateCcw,
  CheckCircle2,
  XCircle,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react';
import {
  SRS_INTERVALS_DAYS,
  buildAnkiCsv,
  getLocalDateString,
  getSrsNextReviewDate,
  isVocabDue,
} from '../utils/vocabStorage';
import { buildQuizQuestions, buildRetryQuestion } from '../utils/quizEngine';
import { useTtsPlayer } from '../hooks/useTtsPlayer';
import { useDrawerDialog } from '../hooks/useDrawerDialog';
import { HighlightedText } from './HighlightedText';
import { RubyText } from './RubyText';

const SOURCE_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'due', label: '待複習' },
  { key: 'news', label: '新聞' },
  { key: 'slang', label: 'VSPO 口語' },
  { key: 'grammar', label: '口語文法' },
  { key: 'custom', label: '自訂' },
];

const JLPT_LEVELS = ['N1', 'N2', 'N3'];

export function VocabReviewModal({
  isOpen,
  initialTab = 'list',
  customQuizScope = null,
  launchNonce = 0,
  onClose,
  masteredMap,
  quizFallbackPool = [],
  showReadings = true,
  hideMeanings = false,
  slowSpeech = false,
  ttsVolume = 1.0,
  onToggleSlowSpeech,
  onReviewVocab,
  onRemoveVocab,
  onAddCustomVocab,
  onStudyActivity,
  onExportBackup,
  onImportBackup,
  onCopySyncLink,
  onTtsUnavailable,
}) {
  const [drawerTab, setDrawerTab] = useState('list'); // 'list' | 'quiz'
  const [searchTerm, setSearchTerm] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [jlptFilter, setJlptFilter] = useState(null); // null | 'N1' | 'N2' | 'N3'
  const [revealedIds, setRevealedIds] = useState({});
  const [backupNotice, setBackupNotice] = useState(null);

  // 手動自訂加詞
  const [customFormOpen, setCustomFormOpen] = useState(false);
  const [customWord, setCustomWord] = useState('');
  const [customReading, setCustomReading] = useState('');
  const [customMeaning, setCustomMeaning] = useState('');

  // 主動回憶測驗狀態
  const [quizMode, setQuizMode] = useState('cloze'); // 'cloze' | 'listening'
  const [quizScopeKey, setQuizScopeKey] = useState('auto'); // 'custom' | 'due' | 'saved' | 'today'
  const [quizQuestions, setQuizQuestions] = useState([]);
  const [quizInitialCount, setQuizInitialCount] = useState(0);
  const [quizIndex, setQuizIndex] = useState(0);
  const [selectedOptionId, setSelectedOptionId] = useState(null);
  const [quizScore, setQuizScore] = useState(0);
  const [quizMissedList, setQuizMissedList] = useState([]);
  const [missedSavedCount, setMissedSavedCount] = useState(0);
  const [quizConfigOpen, setQuizConfigOpen] = useState(false);

  const closeBtnRef = useRef(null);
  const panelRef = useRef(null);
  const drawerBodyRef = useRef(null);
  const quizFeedbackRef = useRef(null);
  const fileInputRef = useRef(null);

  const toggleReveal = (key) => {
    setRevealedIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const { speakingId, activeQueueId, ttsAvailable, toggleSpeak, toggleQueue, stopSpeaking } =
    useTtsPlayer({
      rate: slowSpeech ? 0.8 : 1.0,
      volume: ttsVolume,
      queueScope: 'review-drawer',
      onNoVoice: onTtsUnavailable,
    });

  useDrawerDialog({
    isOpen,
    onClose,
    panelRef,
    initialFocusRef: closeBtnRef,
    onCleanup: stopSpeaking,
  });

  const todayStr = getLocalDateString();

  const allEntries = useMemo(() => {
    return Object.entries(masteredMap || {})
      .map(([key, item]) => ({
        key,
        sourceType: item.sourceType || 'news',
        ...item,
        isDue: isVocabDue(item, todayStr),
        nextReviewDate: getSrsNextReviewDate(item),
      }))
      .sort((a, b) => {
        if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
        return String(b.masteredAt || '').localeCompare(String(a.masteredAt || ''));
      });
  }, [masteredMap, todayStr]);

  const dueEntries = useMemo(() => allEntries.filter((e) => e.isDue), [allEntries]);
  const dueCount = dueEntries.length;
  const hasCustomEntries = useMemo(
    () => allEntries.some((e) => e.sourceType === 'custom'),
    [allEntries]
  );

  const filteredEntries = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return allEntries.filter((entry) => {
      if (sourceFilter === 'due' && !entry.isDue) return false;
      if (sourceFilter === 'news' && entry.sourceType !== 'news') return false;
      if (sourceFilter === 'slang' && entry.sourceType !== 'slang') return false;
      if (sourceFilter === 'grammar' && entry.sourceType !== 'grammar') return false;
      if (sourceFilter === 'custom' && entry.sourceType !== 'custom') return false;
      if (sourceFilter === 'news' && jlptFilter && entry.jlpt !== jlptFilter) return false;
      if (!query) return true;
      return (
        String(entry.word || '').toLowerCase().includes(query) ||
        String(entry.reading || '').includes(query) ||
        String(entry.meaningZh || '').toLowerCase().includes(query) ||
        String(entry.tag || '').toLowerCase().includes(query)
      );
    });
  }, [allEntries, sourceFilter, jlptFilter, searchTerm]);

  const todayNewsPool = useMemo(
    () => quizFallbackPool.filter((e) => (e.sourceType || 'news') === 'news'),
    [quizFallbackPool]
  );
  const todayVspoPool = useMemo(
    () => quizFallbackPool.filter((e) => e.sourceType === 'slang'),
    [quizFallbackPool]
  );

  const resolveScopeEntries = useCallback(
    (scopeKey) => {
      if (scopeKey === 'custom' && customQuizScope?.entries?.length > 0) {
        const firstType = customQuizScope.entries[0]?.sourceType;
        const allSameType = customQuizScope.entries.every((e) => e.sourceType === firstType);
        const distractors =
          allSameType && firstType === 'news'
            ? todayNewsPool
            : allSameType && firstType === 'slang'
              ? todayVspoPool
              : [...allEntries, ...quizFallbackPool];
        return { label: customQuizScope.label, entries: customQuizScope.entries, distractors };
      }
      if (scopeKey === 'due' && dueEntries.length > 0) {
        return {
          label: `今日待複習（${dueEntries.length} 詞）`,
          entries: dueEntries,
          distractors: [...allEntries, ...quizFallbackPool],
        };
      }
      if (scopeKey === 'saved' && allEntries.length > 0) {
        return {
          label: `我的生詞本（${allEntries.length} 詞）`,
          entries: allEntries,
          distractors: [...allEntries, ...quizFallbackPool],
        };
      }
      if (scopeKey === 'today-news' && todayNewsPool.length > 0) {
        return {
          label: `今日新聞生詞（${todayNewsPool.length} 詞）`,
          entries: todayNewsPool,
          distractors: todayNewsPool,
        };
      }
      if (scopeKey === 'today-vspo' && todayVspoPool.length > 0) {
        return {
          label: `今日 VSPO 口語（${todayVspoPool.length} 詞）`,
          entries: todayVspoPool,
          distractors: todayVspoPool,
        };
      }
      return {
        label: `今日全站生詞（${quizFallbackPool.length} 詞）`,
        entries: quizFallbackPool,
        distractors: quizFallbackPool,
      };
    },
    [customQuizScope, dueEntries, allEntries, quizFallbackPool, todayNewsPool, todayVspoPool]
  );

  const launchQuiz = useCallback(
    (nextMode = quizMode, requestedScope = null) => {
      let resolvedKey = requestedScope;
      if (!resolvedKey) {
        if (customQuizScope?.entries?.length > 0) resolvedKey = 'custom';
        else if (dueEntries.length > 0) resolvedKey = 'due';
        else if (allEntries.length >= 2) resolvedKey = 'saved';
        else if (todayNewsPool.length > 0) resolvedKey = 'today-news';
        else resolvedKey = 'today';
      }

      const { entries, distractors } = resolveScopeEntries(resolvedKey);
      const questions = buildQuizQuestions(entries, distractors, {
        mode: nextMode,
        maxCount: Math.min(8, Math.max(1, entries.length)),
      });
      setQuizScopeKey(resolvedKey);
      setQuizQuestions(questions);
      setQuizInitialCount(questions.length);
      setQuizIndex(0);
      setSelectedOptionId(null);
      setQuizScore(0);
      setQuizMissedList([]);
      setMissedSavedCount(0);
      setDrawerTab('quiz');
      if (nextMode === 'listening' && questions[0]?.speakText && ttsAvailable) {
        toggleSpeak(`quiz:${questions[0].id}`, questions[0].speakText);
      }
    },
    [
      quizMode,
      customQuizScope,
      dueEntries.length,
      allEntries.length,
      todayNewsPool.length,
      resolveScopeEntries,
      ttsAvailable,
      toggleSpeak,
    ]
  );

  // 記住上次出題範圍識別字，避免重複開啟或切換分頁時誤刷新作答進度
  const lastScopeSigRef = useRef('');

  // 開啟抽屜時依入口（生詞本 vs 一鍵測驗）切換分頁，並盡量保留進行中的測驗狀態
  useEffect(() => {
    setRevealedIds({});
    if (!isOpen) {
      setCustomFormOpen(false);
      setQuizConfigOpen(false);
      return;
    }
    setBackupNotice(null);
    setQuizConfigOpen(false);
    if (initialTab === 'quiz') {
      const hasCustom = Boolean(customQuizScope?.entries?.length > 0);
      const nextSig = hasCustom ? `custom:${customQuizScope.label}` : 'general';
      const hasActiveQuiz = quizQuestions.length > 0 && quizIndex < quizQuestions.length;

      if (hasActiveQuiz && lastScopeSigRef.current === nextSig) {
        setDrawerTab('quiz');
      } else {
        lastScopeSigRef.current = nextSig;
        launchQuiz(quizMode, hasCustom ? 'custom' : null);
      }
    } else {
      setDrawerTab('list');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, launchNonce]);

  const handleSwitchToQuizTab = () => {
    if (drawerTab === 'quiz') return;
    if (quizQuestions.length > 0 && quizIndex < quizQuestions.length) {
      setDrawerTab('quiz');
      return;
    }
    lastScopeSigRef.current = customQuizScope?.entries?.length > 0 ? `custom:${customQuizScope.label}` : 'general';
    launchQuiz(quizMode, quizScopeKey === 'auto' ? null : quizScopeKey);
  };

  useEffect(() => {
    setRevealedIds({});
  }, [hideMeanings]);

  const currentQuestion = quizQuestions[quizIndex] || null;
  const quizFinished =
    drawerTab === 'quiz' && quizQuestions.length > 0 && quizIndex >= quizQuestions.length;

  const handleSelectAnswer = useCallback(
    (opt) => {
      if (!currentQuestion || selectedOptionId !== null) return;
      setSelectedOptionId(opt.id);
      if (opt.isCorrect) {
        if (!currentQuestion.isRetry) {
          setQuizScore((prev) => prev + 1);
        }
      } else {
        setQuizMissedList((prev) =>
          prev.some((q) => q.word === currentQuestion.word && q.sourceType === currentQuestion.sourceType)
            ? prev
            : [...prev, currentQuestion]
        );
        // 首次答錯自動排回本輪尾端重考一次，強化主動回憶
        if (!currentQuestion.isRetry) {
          const retryQ = buildRetryQuestion(currentQuestion, 1);
          if (retryQ) {
            setQuizQuestions((prev) => [...prev, retryQ]);
          }
        }
      }
      if (currentQuestion.entryKey && onReviewVocab) {
        onReviewVocab(currentQuestion.entryKey, opt.isCorrect ? 'good' : 'again');
      }
      onStudyActivity?.('quiz');
    },
    [currentQuestion, selectedOptionId, onReviewVocab, onStudyActivity]
  );

  const unsavedMissedQuestions = useMemo(
    () =>
      quizMissedList.filter((q) => {
        const key = `${q.word}:${q.reading || ''}`;
        return !masteredMap?.[key] && !masteredMap?.[q.word] && !masteredMap?.[`${q.sourceType}:${key}`];
      }),
    [quizMissedList, masteredMap]
  );

  const handleSaveAllMissed = () => {
    if (!onAddCustomVocab || unsavedMissedQuestions.length === 0) return;
    let added = 0;
    for (const q of unsavedMissedQuestions) {
      onAddCustomVocab({
        sourceType: q.sourceType || 'news',
        word: q.word,
        reading: q.reading || '',
        jlpt: q.jlpt || '',
        pos: q.pos || '',
        tag: q.tag || (q.sourceType === 'slang' ? 'VSPO 口語' : ''),
        meaningZh: q.meaningZh || '',
        exampleJa: q.exampleJa || '',
        exampleRuby: q.exampleRuby || '',
        exampleZh: q.exampleZh || '',
        usageNote: q.usageNote || '測驗錯題自動收錄',
      });
      added += 1;
    }
    setMissedSavedCount((prev) => prev + added);
  };

  const handleNextQuestion = useCallback(() => {
    const nextIdx = quizIndex + 1;
    setQuizIndex(nextIdx);
    setSelectedOptionId(null);
    drawerBodyRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    const nextQ = quizQuestions[nextIdx];
    if (quizMode === 'listening' && nextQ?.speakText && ttsAvailable) {
      toggleSpeak(`quiz:${nextQ.id}`, nextQ.speakText);
    }
  }, [quizIndex, quizQuestions, quizMode, ttsAvailable, toggleSpeak]);

  useEffect(() => {
    if (drawerTab === 'quiz' && selectedOptionId !== null) {
      quizFeedbackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [drawerTab, selectedOptionId]);

  // 互動測驗鍵盤快捷鍵（1–4 作答、Space/Enter 下一題、R 重播語音）
  useEffect(() => {
    if (!isOpen || drawerTab !== 'quiz' || !currentQuestion) return undefined;
    const onKeyDown = (ev) => {
      const tag = ev.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;

      if (selectedOptionId === null && ['1', '2', '3', '4'].includes(ev.key)) {
        const opt = currentQuestion.options[Number(ev.key) - 1];
        if (opt) {
          ev.preventDefault();
          handleSelectAnswer(opt);
        }
      } else if (selectedOptionId !== null && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        handleNextQuestion();
      } else if ((ev.key === 'r' || ev.key === 'R') && ttsAvailable && currentQuestion.speakText) {
        ev.preventDefault();
        toggleSpeak(`quiz:${currentQuestion.id}`, currentQuestion.speakText);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isOpen,
    drawerTab,
    currentQuestion,
    selectedOptionId,
    handleSelectAnswer,
    handleNextQuestion,
    ttsAvailable,
    toggleSpeak,
  ]);

  const handleSpeak = (key, text) => toggleSpeak(key, text);

  const reviewQueueId = 'review-drawer';
  const isQueuePlaying = activeQueueId === reviewQueueId;

  const handleTogglePlaylist = () => {
    const items = [];
    for (const entry of filteredEntries) {
      if (entry.sourceType !== 'grammar') {
        items.push({
          id: `word:${entry.key}`,
          text: entry.reading || entry.word,
          pauseAfterMs: 550,
        });
      }
      if (entry.exampleJa) {
        items.push({
          id: `ex:${entry.key}`,
          text: entry.exampleJa,
          pauseAfterMs: 850,
        });
      }
    }
    toggleQueue(reviewQueueId, items);
  };

  const handleCreateCustomVocab = (ev) => {
    ev.preventDefault();
    const w = customWord.trim();
    if (!w || !onAddCustomVocab) return;
    onAddCustomVocab({
      sourceType: 'custom',
      word: w,
      reading: customReading.trim(),
      tag: '自訂收錄',
      pos: '自訂',
      meaningZh: customMeaning.trim() || '（待補釋義）',
      exampleJa: '',
      exampleZh: '',
      usageNote: '手動新增至複習本',
    });
    setCustomWord('');
    setCustomReading('');
    setCustomMeaning('');
    setCustomFormOpen(false);
  };

  const handleExportCsv = () => {
    if (allEntries.length === 0) return;
    const csv = buildAnkiCsv(allEntries);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `jp-study-vocab-${todayStr}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !onImportBackup) return;
    try {
      const text = await file.text();
      const summary = onImportBackup(text);
      setBackupNotice({ type: 'ok', text: summary || '已成功匯入備份資料。' });
    } catch (err) {
      setBackupNotice({ type: 'err', text: err?.message || '備份檔讀取失敗。' });
    }
  };

  if (!isOpen) return null;

  const activeScopeMeta = resolveScopeEntries(quizScopeKey);
  const shortQuizScopeLabel =
    quizScopeKey === 'custom' && customQuizScope?.label
      ? customQuizScope.label
      : quizScopeKey === 'due'
        ? `待複習 (${dueCount})`
        : quizScopeKey === 'saved'
          ? `生詞本 (${allEntries.length})`
          : quizScopeKey === 'today-news'
            ? `新聞 (${todayNewsPool.length})`
            : quizScopeKey === 'today-vspo'
              ? `VSPO (${todayVspoPool.length})`
              : `全部 (${quizFallbackPool.length})`;
  const quizProgressPct =
    quizQuestions.length > 0
      ? Math.min(100, Math.round(((quizIndex + (selectedOptionId !== null ? 1 : 0)) / quizQuestions.length) * 100))
      : 0;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-drawer-title"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className={`drawer-panel review-drawer-panel ${drawerTab === 'quiz' ? 'is-quiz-mode' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div className="drawer-title-group">
            <h2 id="review-drawer-title" className="drawer-title">
              生詞本與測驗
            </h2>
            <span className="drawer-count-pill">{allEntries.length} 詞</span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn-icon-close"
            onClick={onClose}
            aria-label="關閉生詞複習本"
          >
            <X size={18} />
          </button>
        </div>

        <div className="drawer-controls">
          <div className="drawer-mode-switch" role="tablist" aria-label="複習與測驗模式切換">
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'list'}
              className={`drawer-mode-btn ${drawerTab === 'list' ? 'active' : ''}`}
              onClick={() => setDrawerTab('list')}
            >
              <BookOpen size={14} />
              <span>生詞列表</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'quiz'}
              className={`drawer-mode-btn ${drawerTab === 'quiz' ? 'active' : ''}`}
              onClick={handleSwitchToQuizTab}
            >
              <Brain size={14} />
              <span>四選一測驗</span>
            </button>
          </div>

          {drawerTab === 'list' ? (
            <>
              <div className="drawer-toolbar-row">
                <div className="search-input-wrap">
                  <Search size={15} className="search-input-icon" />
                  <input
                    type="text"
                    className="search-input"
                    placeholder="搜尋單字、讀音或釋義"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
                {ttsAvailable && filteredEntries.length > 0 && (
                  <button
                    type="button"
                    className={`preset-btn drawer-today-btn ${isQueuePlaying ? 'active' : ''}`}
                    onClick={handleTogglePlaylist}
                    title="依序自動朗讀目前清單"
                  >
                    {isQueuePlaying ? <Square size={12} /> : <ListMusic size={13} />}
                    <span>{isQueuePlaying ? '停止' : '連播'}</span>
                  </button>
                )}
                {onAddCustomVocab && (
                  <button
                    type="button"
                    className={`preset-btn drawer-today-btn ${customFormOpen ? 'active' : ''}`}
                    onClick={() => setCustomFormOpen((prev) => !prev)}
                    title="手動新增自訂生詞"
                  >
                    <Plus size={13} />
                    <span>新增</span>
                  </button>
                )}
              </div>

              {customFormOpen && (
                <form className="custom-vocab-form" onSubmit={handleCreateCustomVocab}>
                  <input
                    type="text"
                    placeholder="日文詞彙（必填）"
                    value={customWord}
                    onChange={(e) => setCustomWord(e.target.value)}
                    required
                  />
                  <input
                    type="text"
                    placeholder="讀音（選填）"
                    value={customReading}
                    onChange={(e) => setCustomReading(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="中文釋義"
                    value={customMeaning}
                    onChange={(e) => setCustomMeaning(e.target.value)}
                  />
                  <button type="submit" className="preset-btn active">
                    加入
                  </button>
                </form>
              )}

              <div className="drawer-source-strip" role="tablist" aria-label="複習來源分類">
                {SOURCE_FILTERS.filter((t) => t.key !== 'custom' || hasCustomEntries).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={sourceFilter === tab.key}
                    className={`preset-btn ${sourceFilter === tab.key ? 'active' : ''} ${
                      tab.key === 'due' && dueCount > 0 ? 'has-due' : ''
                    }`}
                    onClick={() => {
                      setSourceFilter(tab.key);
                      if (tab.key !== 'news') setJlptFilter(null);
                    }}
                  >
                    {tab.label}
                    {tab.key === 'due' ? ` (${dueCount})` : ''}
                  </button>
                ))}
                {sourceFilter === 'news' &&
                  JLPT_LEVELS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      className={`preset-btn preset-jlpt-chip ${jlptFilter === level ? 'active' : ''}`}
                      onClick={() => setJlptFilter((prev) => (prev === level ? null : level))}
                    >
                      {level}
                    </button>
                  ))}
              </div>
            </>
          ) : (
            <>
              <div className="quiz-mobile-bar">
                <button
                  type="button"
                  className={`preset-btn quiz-config-toggle ${quizConfigOpen ? 'is-open' : ''}`}
                  aria-expanded={quizConfigOpen}
                  onClick={() => setQuizConfigOpen((prev) => !prev)}
                >
                  <SlidersHorizontal size={13} />
                  <span className="quiz-config-summary">
                    {quizMode === 'cloze' ? '克漏字' : '聽音'} · {shortQuizScopeLabel}
                  </span>
                  <ChevronDown size={13} className="quiz-config-chevron" />
                </button>
                {ttsAvailable && (
                  <button
                    type="button"
                    aria-pressed={slowSpeech}
                    className={`preset-btn quiz-compact-action ${slowSpeech ? 'active' : ''}`}
                    onClick={onToggleSlowSpeech}
                    title="切換語速"
                  >
                    <Volume2 size={13} />
                    <span>{slowSpeech ? '0.8x' : '1.0x'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="preset-btn quiz-compact-action"
                  onClick={() => launchQuiz(quizMode, quizScopeKey)}
                  title="重新隨機抽取一組新題目"
                >
                  <RotateCcw size={12} />
                  <span>重抽</span>
                </button>
              </div>

              <div className={`quiz-config-panel ${quizConfigOpen ? 'is-open' : ''}`}>
                <div className="drawer-toolbar-row">
                  <div className="quiz-mode-group" role="group" aria-label="測驗題型">
                    <button
                      type="button"
                      className={`preset-btn ${quizMode === 'cloze' ? 'active' : ''}`}
                      onClick={() => {
                        setQuizConfigOpen(false);
                        if (quizMode === 'cloze') return;
                        setQuizMode('cloze');
                        launchQuiz('cloze', quizScopeKey);
                      }}
                    >
                      例句克漏字
                    </button>
                    <button
                      type="button"
                      className={`preset-btn ${quizMode === 'listening' ? 'active' : ''}`}
                      onClick={() => {
                        setQuizConfigOpen(false);
                        if (quizMode === 'listening') return;
                        setQuizMode('listening');
                        launchQuiz('listening', quizScopeKey);
                      }}
                    >
                      聽音辨義
                    </button>
                  </div>
                  {ttsAvailable && (
                    <button
                      type="button"
                      aria-pressed={slowSpeech}
                      className={`preset-btn quiz-desktop-only-action ${slowSpeech ? 'active' : ''}`}
                      onClick={onToggleSlowSpeech}
                      title="切換語速"
                    >
                      <Volume2 size={13} />
                      <span>{slowSpeech ? '0.8x' : '1.0x'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="preset-btn drawer-today-btn quiz-desktop-only-action"
                    onClick={() => launchQuiz(quizMode, quizScopeKey)}
                    title="重新隨機抽取一組新題目"
                  >
                    <RotateCcw size={12} />
                    <span>重抽</span>
                  </button>
                </div>

                <div className="drawer-source-strip" aria-label="測驗出題範圍">
                  {customQuizScope?.entries?.length > 0 && (
                    <button
                      type="button"
                      className={`preset-btn ${quizScopeKey === 'custom' ? 'active' : ''}`}
                      onClick={() => {
                        setQuizConfigOpen(false);
                        if (quizScopeKey === 'custom') return;
                        lastScopeSigRef.current = `custom:${customQuizScope.label}`;
                        launchQuiz(quizMode, 'custom');
                      }}
                    >
                      {customQuizScope.label}
                    </button>
                  )}
                  {dueCount > 0 && (
                    <button
                      type="button"
                      className={`preset-btn ${quizScopeKey === 'due' ? 'active' : 'has-due'}`}
                      onClick={() => {
                        setQuizConfigOpen(false);
                        if (quizScopeKey === 'due') return;
                        lastScopeSigRef.current = 'general';
                        launchQuiz(quizMode, 'due');
                      }}
                    >
                      待複習 ({dueCount})
                    </button>
                  )}
                  {allEntries.length > 0 && (
                    <button
                      type="button"
                      className={`preset-btn ${quizScopeKey === 'saved' ? 'active' : ''}`}
                      onClick={() => {
                        setQuizConfigOpen(false);
                        if (quizScopeKey === 'saved') return;
                        lastScopeSigRef.current = 'general';
                        launchQuiz(quizMode, 'saved');
                      }}
                    >
                      生詞本 ({allEntries.length})
                    </button>
                  )}
                  {todayNewsPool.length > 0 && (
                    <button
                      type="button"
                      className={`preset-btn ${quizScopeKey === 'today-news' ? 'active' : ''}`}
                      onClick={() => {
                        setQuizConfigOpen(false);
                        if (quizScopeKey === 'today-news') return;
                        lastScopeSigRef.current = 'general';
                        launchQuiz(quizMode, 'today-news');
                      }}
                    >
                      新聞 ({todayNewsPool.length})
                    </button>
                  )}
                  {todayVspoPool.length > 0 && (
                    <button
                      type="button"
                      className={`preset-btn ${quizScopeKey === 'today-vspo' ? 'active' : ''}`}
                      onClick={() => {
                        setQuizConfigOpen(false);
                        if (quizScopeKey === 'today-vspo') return;
                        lastScopeSigRef.current = 'general';
                        launchQuiz(quizMode, 'today-vspo');
                      }}
                    >
                      VSPO ({todayVspoPool.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className={`preset-btn ${quizScopeKey === 'today' ? 'active' : ''}`}
                    onClick={() => {
                      setQuizConfigOpen(false);
                      if (quizScopeKey === 'today') return;
                      lastScopeSigRef.current = 'general';
                      launchQuiz(quizMode, 'today');
                    }}
                  >
                    全部 ({quizFallbackPool.length})
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <div ref={drawerBodyRef} className="drawer-body">
          <div key={drawerTab} className="drawer-tab-stage">
          {drawerTab === 'quiz' ? (
            quizQuestions.length === 0 ? (
              <p style={{ textAlign: 'center', color: 'var(--text-muted)', marginTop: 32 }}>
                目前無足夠生詞出題，請先載入每日新聞或收錄生詞。
              </p>
            ) : quizFinished ? (
              <div className="quiz-summary-card">
                <CheckCircle2 size={36} className="quiz-summary-icon" />
                <h3>本輪測驗完成！</h3>
                <p className="quiz-summary-score">
                  首次答對 <strong>{quizScore}</strong> / {quizInitialCount || quizQuestions.length} 題（
                  {Math.round((quizScore / (quizInitialCount || quizQuestions.length)) * 100)}%）
                </p>
                <p className="quiz-summary-note">
                  出題範圍：{activeScopeMeta.label}
                  {quizMissedList.length > 0
                    ? `；含 ${quizMissedList.length} 題錯題已自動排入尾端重考完成`
                    : '；全題一次答對'}
                  ，已收錄單字的 SRS 排程已同步更新。
                </p>
                {onAddCustomVocab && unsavedMissedQuestions.length > 0 && (
                  <button
                    type="button"
                    className="btn-save-missed-batch"
                    onClick={handleSaveAllMissed}
                  >
                    <Plus size={14} />
                    <span>一鍵收錄 {unsavedMissedQuestions.length} 個錯題進複習本</span>
                  </button>
                )}
                {missedSavedCount > 0 && unsavedMissedQuestions.length === 0 && (
                  <p className="quiz-missed-saved-pill">
                    已將 {missedSavedCount} 個錯題加入跨日 SRS 複習本
                  </p>
                )}
                <div className="quiz-summary-actions">
                  <button
                    type="button"
                    className="btn-apply-drawer"
                    onClick={() => launchQuiz(quizMode, quizScopeKey)}
                  >
                    <RotateCcw size={14} />
                    <span>再測一輪</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary-drawer"
                    onClick={() => setDrawerTab('list')}
                  >
                    查看生詞本
                  </button>
                </div>
              </div>
            ) : (
              <div className="quiz-card">
                <div className="quiz-progress-row">
                  <span className="mono-text">
                    第 {quizIndex + 1} / {quizQuestions.length} 題
                    {(quizIndex > 0 || selectedOptionId !== null) && ` · 答對 ${quizScore}`}
                  </span>
                  <div className="quiz-progress-track" aria-hidden="true">
                    <div className="quiz-progress-fill" style={{ width: `${quizProgressPct}%` }} />
                  </div>
                  <span className="quiz-shortcut-hint">1–4 作答 · R 重聽 · Enter 下一題</span>
                </div>

                <div className="quiz-prompt-box">
                  <div className="quiz-prompt-head">
                    <span className="quiz-type-pill">
                      {currentQuestion.isRetry && <span className="quiz-retry-badge">錯題重考</span>}
                      {currentQuestion.questionType === 'cloze'
                        ? '例句克漏字填空'
                        : currentQuestion.questionType === 'listening'
                          ? '盲聽日語選釋義'
                          : '詞彙辨義測驗'}
                    </span>
                    {ttsAvailable && currentQuestion.speakText && (
                      <button
                        type="button"
                        className={`btn-tts ${
                          speakingId === `quiz:${currentQuestion.id}` ? 'is-speaking' : ''
                        }`}
                        onClick={() =>
                          toggleSpeak(`quiz:${currentQuestion.id}`, currentQuestion.speakText)
                        }
                        title="播放日語語音（快捷鍵 R）"
                      >
                        <Volume2 size={14} />
                      </button>
                    )}
                  </div>

                  {currentQuestion.questionType === 'listening' && selectedOptionId === null ? (
                    <div className="quiz-listening-mask">
                      點擊右上角喇叭
                      <span className="quiz-kbd-hint">
                        或按 <kbd>R</kbd>{' '}
                      </span>
                      聽取日語並選出正確意思
                    </div>
                  ) : (
                    <p
                      className={`quiz-prompt-text jp-text ${
                        currentQuestion.promptRuby && showReadings ? 'has-ruby' : ''
                      }`}
                    >
                      {currentQuestion.promptRuby ? (
                        <RubyText text={currentQuestion.promptRuby} showReadings={showReadings} />
                      ) : (
                        currentQuestion.promptText
                      )}
                    </p>
                  )}

                  {currentQuestion.promptHint && (
                    <p className="quiz-prompt-hint">提示：{currentQuestion.promptHint}</p>
                  )}
                </div>

                <div className="quiz-options-list">
                  {currentQuestion.options.map((opt, idx) => {
                    const isPicked = selectedOptionId === opt.id;
                    const showResult = selectedOptionId !== null;
                    let stateClass = '';
                    if (showResult && opt.isCorrect) stateClass = 'is-correct';
                    else if (showResult && isPicked && !opt.isCorrect) stateClass = 'is-wrong';

                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`quiz-option-btn ${stateClass}`}
                        disabled={showResult}
                        onClick={() => handleSelectAnswer(opt)}
                      >
                        <span className="quiz-option-key mono-text">{idx + 1}</span>
                        <span className="quiz-option-label jp-text">{opt.label}</span>
                        {showResult && opt.isCorrect && <CheckCircle2 size={15} />}
                        {showResult && isPicked && !opt.isCorrect && <XCircle size={15} />}
                      </button>
                    );
                  })}
                </div>

                {selectedOptionId !== null && (
                  <div ref={quizFeedbackRef} className="quiz-feedback-box">
                    <div className="quiz-answer-line jp-text">
                      <strong>{currentQuestion.word}</strong>
                      {currentQuestion.reading && <span>（{currentQuestion.reading}）</span>}
                      <span> — {currentQuestion.meaningZh}</span>
                    </div>
                    {currentQuestion.exampleJa && (
                      <p
                        className={`quiz-feedback-example jp-text ${
                          currentQuestion.exampleRuby && showReadings ? 'has-ruby' : ''
                        }`}
                      >
                        <HighlightedText
                          sentence={currentQuestion.exampleJa}
                          rubyText={currentQuestion.exampleRuby}
                          word={currentQuestion.word}
                          wordReading={currentQuestion.reading}
                          showReadings={showReadings}
                        />
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          ) : filteredEntries.length === 0 ? (
            <p style={{ textAlign: 'center', color: 'var(--text-muted)', marginTop: 32 }}>
              {allEntries.length === 0
                ? '尚未收錄生詞。可點擊新聞或 VSPO 卡片右上角書籤按鈕，或反白頁面日文自動收錄。'
                : sourceFilter === 'due'
                  ? '今日待複習項目已全部完成！'
                  : '找不到符合條件的生詞。'}
            </p>
          ) : (
            filteredEntries.map((entry) => {
              const wordSpeakKey = `word:${entry.key}`;
              const exSpeakKey = `ex:${entry.key}`;
              const isMasked = hideMeanings && !revealedIds[entry.key];
              const srsLevel = Math.max(
                0,
                Math.min(SRS_INTERVALS_DAYS.length - 1, Number(entry.srsLevel) || 0)
              );
              const nextGoodDays =
                SRS_INTERVALS_DAYS[Math.min(SRS_INTERVALS_DAYS.length - 1, srsLevel + 1)];

              return (
                <div
                  key={entry.key}
                  className={`vocab-card review-vocab-card ${entry.isDue ? 'is-due-card' : ''} ${
                    speakingId === wordSpeakKey || speakingId === exSpeakKey ? 'is-playing-card' : ''
                  }`}
                >
                  <div className="vocab-card-head">
                    <div className="vocab-head-main">
                      <div className="vocab-word-line">
                        <span className="vocab-kanji jp-text">{entry.word}</span>
                        {showReadings && entry.reading && (
                          <span className="vocab-reading jp-text">({entry.reading})</span>
                        )}
                      </div>
                      <div className="vocab-badges">
                        {entry.sourceType === 'slang' && (
                          <span className="source-type-badge is-slang">VSPO 口語</span>
                        )}
                        {entry.sourceType === 'grammar' && (
                          <span className="source-type-badge is-grammar">口語文法</span>
                        )}
                        {entry.sourceType === 'custom' && (
                          <span className="source-type-badge is-custom">自訂</span>
                        )}
                        {entry.jlpt && (
                          <span className={`jlpt-badge jlpt-${entry.jlpt}`}>{entry.jlpt}</span>
                        )}
                        {(entry.pos || entry.tag) && (
                          <span className="pos-badge">{entry.pos || entry.tag}</span>
                        )}
                        <span className={`srs-status-pill ${entry.isDue ? 'is-due' : ''}`}>
                          {entry.isDue
                            ? '今日待複習'
                            : `Lv.${srsLevel + 1} · ${entry.nextReviewDate.slice(5)}`}
                        </span>
                      </div>
                    </div>
                    {ttsAvailable && entry.sourceType !== 'grammar' && (
                      <button
                        type="button"
                        className={`btn-tts ${speakingId === wordSpeakKey ? 'is-speaking' : ''}`}
                        onClick={() => handleSpeak(wordSpeakKey, entry.reading || entry.word)}
                        aria-label={`朗讀單字 ${entry.word}`}
                        title="朗讀單字發音"
                      >
                        <Volume2 size={13} />
                      </button>
                    )}
                  </div>

                  {isMasked ? (
                    <button
                      type="button"
                      className="meaning-masked"
                      onClick={() => toggleReveal(entry.key)}
                    >
                      <Eye size={13} />
                      <span>點擊顯示中文釋義</span>
                    </button>
                  ) : (
                    entry.meaningZh && <div className="vocab-meaning">{entry.meaningZh}</div>
                  )}

                  {entry.exampleJa && (
                    <div className="vocab-example">
                      <div className="vocab-example-row">
                        <p
                          className={`vocab-example-ja jp-text ${
                            entry.exampleRuby && showReadings ? 'has-ruby' : ''
                          }`}
                        >
                          <HighlightedText
                            sentence={entry.exampleJa}
                            rubyText={entry.exampleRuby}
                            word={entry.word}
                            wordReading={entry.reading}
                            showReadings={showReadings}
                          />
                        </p>
                        {ttsAvailable && (
                          <button
                            type="button"
                            className={`btn-tts ${speakingId === exSpeakKey ? 'is-speaking' : ''}`}
                            onClick={() => handleSpeak(exSpeakKey, entry.exampleJa)}
                            aria-label="朗讀日文例句"
                            title="朗讀日文例句"
                          >
                            <Volume2 size={13} />
                          </button>
                        )}
                      </div>
                      {!isMasked && entry.exampleZh && (
                        <p className="vocab-example-zh">{entry.exampleZh}</p>
                      )}
                    </div>
                  )}

                  {!isMasked && entry.usageNote && <p className="vocab-usage">{entry.usageNote}</p>}

                  {onReviewVocab && (
                    <div className="srs-action-row" role="group" aria-label="間隔重複複習評級">
                      <button
                        type="button"
                        className="btn-srs is-again"
                        onClick={() => onReviewVocab(entry.key, 'again')}
                      >
                        忘了（1天）
                      </button>
                      <button
                        type="button"
                        className="btn-srs is-hard"
                        onClick={() => onReviewVocab(entry.key, 'hard')}
                      >
                        模糊（{SRS_INTERVALS_DAYS[srsLevel]}天）
                      </button>
                      <button
                        type="button"
                        className="btn-srs is-good"
                        onClick={() => onReviewVocab(entry.key, 'good')}
                      >
                        記住了（{nextGoodDays}天）
                      </button>
                    </div>
                  )}

                  <div className="review-vocab-meta">
                    <span>
                      收錄：{entry.masteredAt || '—'}
                      {entry.reviewCount > 0 ? ` · 已複習 ${entry.reviewCount} 次` : ''}
                    </span>
                    <button
                      type="button"
                      className="btn-remove-vocab"
                      onClick={() => onRemoveVocab(entry.key)}
                    >
                      <Trash2 size={12} />
                      <span>移除</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
          </div>
        </div>

        {drawerTab === 'quiz' ? (
          currentQuestion && !quizFinished && selectedOptionId !== null ? (
            <div className="drawer-footer quiz-action-footer">
              <button
                type="button"
                className="btn-apply-drawer quiz-next-btn-sticky"
                onClick={handleNextQuestion}
              >
                {quizIndex + 1 >= quizQuestions.length ? '查看測驗成績' : '下一題 →'}
              </button>
            </div>
          ) : null
        ) : (
          <div className="drawer-footer">
            {backupNotice && (
              <div className={`backup-notice ${backupNotice.type === 'err' ? 'is-err' : 'is-ok'}`}>
                {backupNotice.text}
              </div>
            )}
            <div className="drawer-stats">
              顯示 <strong>{filteredEntries.length}</strong> / {allEntries.length} 詞
            </div>
            <div className="drawer-footer-actions">
              {onCopySyncLink && (
                <button
                  type="button"
                  className="btn-secondary-drawer"
                  onClick={async () => {
                    try {
                      const msg = await onCopySyncLink();
                      setBackupNotice({ type: 'ok', text: msg });
                    } catch (err) {
                      setBackupNotice({
                        type: 'err',
                        text: `產生同步連結失敗：${err?.message || '請改用 JSON 備份'}`,
                      });
                    }
                  }}
                  title="產生壓縮同步連結並複製，在手機或電腦開啟即可免登入合併複習本與權重"
                >
                  <Link2 size={14} />
                  <span>同步連結</span>
                </button>
              )}
              {onExportBackup && (
                <button
                  type="button"
                  className="btn-secondary-drawer"
                  onClick={() => {
                    onExportBackup();
                    setBackupNotice({ type: 'ok', text: '已下載完整學習設定與生詞 JSON 備份。' });
                  }}
                  title="匯出成員權重、偏好設定與全部生詞 JSON（跨裝置備份）"
                >
                  <HardDriveDownload size={14} />
                  <span>備份</span>
                </button>
              )}
              {onImportBackup && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    style={{ display: 'none' }}
                    onChange={handleFileChange}
                  />
                  <button
                    type="button"
                    className="btn-secondary-drawer"
                    onClick={() => fileInputRef.current?.click()}
                    title="匯入先前的 JSON 備份（合併生詞並還原權重）"
                  >
                    <Upload size={14} />
                    <span>匯入</span>
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn-apply-drawer"
                onClick={handleExportCsv}
                disabled={allEntries.length === 0}
              >
                <Download size={15} />
                <span>Anki CSV</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
