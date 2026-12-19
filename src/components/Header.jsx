import { useState } from 'react';
import {
  SlidersHorizontal,
  BookMarked,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Languages,
  Eye,
  EyeOff,
  Volume2,
  Volume1,
  VolumeX,
  Moon,
  Sun,
  Flame,
  Brain,
} from 'lucide-react';
import { isTtsSupported } from '../utils/tts';

export function Header({
  date,
  archiveDates = [],
  onSelectDate,
  activeView,
  onChangeView,
  showReadings,
  hideMeanings,
  slowSpeech,
  volume = 100,
  muted = false,
  darkMode = false,
  onToggleReadings,
  onToggleHideMeanings,
  onToggleSlowSpeech,
  onChangeVolume,
  onToggleMuted,
  onToggleDarkMode,
  streakSummary,
  masteredCount,
  totalVocabCount,
  totalSavedVocabCount,
  dueVocabCount = 0,
  activeMembersCount,
  totalMembersCount,
  onOpenWeights,
  onOpenReview,
  onOpenQuiz,
}) {
  const [controlsOpen, setControlsOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.innerWidth >= 768;
  });
  const ttsAvailable = isTtsSupported();

  const collapseOnMobile = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setControlsOpen(false);
    }
  };

  const handleSelectView = (view) => {
    onChangeView(view);
    collapseOnMobile();
    if (typeof window !== 'undefined' && window.scrollY > 120) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleOpenWeights = () => {
    collapseOnMobile();
    onOpenWeights();
  };

  return (
    <header className="site-header">
      <div className="container header-inner">
        <div className="header-top-row">
          <div className="brand-group">
            <h1 className="brand-title">日語時事 × ぶいすぽっ！每日學習誌</h1>
            <p className="brand-sub">
              {archiveDates.length > 1 && onSelectDate ? (
                <select
                  className="archive-date-select"
                  aria-label="切換近 7 日學習紀錄日期"
                  value={date}
                  onChange={(e) => onSelectDate(e.target.value)}
                >
                  {archiveDates.map((d, idx) => (
                    <option key={d} value={d}>
                      {d} {idx === 0 ? '最新' : '存檔'}
                    </option>
                  ))}
                </select>
              ) : (
                <span>{date} 更新</span>
              )}
              <span className="brand-sub-sep" aria-hidden="true">·</span>
              <span className="brand-sub-desc">
                新聞 N3–N1 生詞解析 × VTuber 24h 切り抜き聽力訓練
              </span>
            </p>
          </div>

          <div className="header-compact-bar">
            {streakSummary && streakSummary.streak > 0 && (
              <span
                className={`streak-chip ${streakSummary.todayActive ? 'is-today' : ''}`}
                title={`連續學習 ${streakSummary.streak} 天（近 7 日打卡：${streakSummary.last7Days
                  .filter((d) => d.active)
                  .length}/7 天）`}
              >
                <Flame size={13} />
                <span>{streakSummary.streak}天</span>
              </span>
            )}

            <div className="header-study-pair" role="group" aria-label="生詞本與單字測驗">
              <button
                type="button"
                className="progress-chip"
                onClick={onOpenReview}
                title="開啟跨日生詞複習本、SRS 間隔複習與 Anki CSV 匯出"
              >
                <BookMarked size={14} />
                <span>
                  生詞本 {masteredCount}/{totalVocabCount}
                </span>
                {dueVocabCount > 0 ? (
                  <span className="progress-due-badge" aria-label={`待複習 ${dueVocabCount} 詞`}>
                    <span className="due-label-desktop">待複習 </span>
                    {dueVocabCount}
                  </span>
                ) : (
                  totalSavedVocabCount > masteredCount && (
                    <span className="progress-total-badge">共 {totalSavedVocabCount}</span>
                  )
                )}
              </button>

              {onOpenQuiz && (
                <button
                  type="button"
                  className="btn-quick-quiz"
                  onClick={onOpenQuiz}
                  title="一鍵開始四選一克漏字／盲聽單字測驗"
                >
                  <Brain size={14} />
                  <span className="quiz-label-desktop">單字測驗</span>
                  <span className="quiz-label-mobile">測驗</span>
                </button>
              )}
            </div>

            <div className="header-utility-pair">
              {onToggleDarkMode && (
                <button
                  type="button"
                  className="btn-theme-icon"
                  aria-pressed={darkMode}
                  onClick={onToggleDarkMode}
                  aria-label={darkMode ? '切換淺色紙張模式' : '切換夜間深色模式'}
                  title={darkMode ? '切換淺色紙張模式' : '切換夜間深色模式'}
                >
                  {darkMode ? <Sun size={15} /> : <Moon size={15} />}
                </button>
              )}

              <button
                type="button"
                className={`btn-controls-toggle ${controlsOpen ? 'is-open' : ''}`}
                aria-expanded={controlsOpen}
                aria-controls="header-controls-panel"
                onClick={() => setControlsOpen((prev) => !prev)}
              >
                <span className="controls-label-desktop">顯示與設定</span>
                <span className="controls-label-mobile">設定</span>
                <ChevronDown size={15} className="toggle-chevron" />
              </button>
            </div>
          </div>
        </div>

        <div
          id="header-controls-panel"
          className={`header-collapsible ${controlsOpen ? 'is-open' : ''}`}
          aria-hidden={!controlsOpen}
        >
          <div className="header-collapsible-inner">
            <div className="header-actions">
              <div className="header-control-group">
                <span className="header-control-label">顯示模組</span>
                <nav className="nav-pills" aria-label="學習區切換">
                  <button
                    type="button"
                    className={`nav-pill ${activeView === 'all' ? 'active' : ''}`}
                    onClick={() => handleSelectView('all')}
                  >
                    全部模組
                  </button>
                  <button
                    type="button"
                    className={`nav-pill ${activeView === 'news' ? 'active' : ''}`}
                    onClick={() => handleSelectView('news')}
                  >
                    日本新聞
                  </button>
                  <button
                    type="button"
                    className={`nav-pill ${activeView === 'vspo' ? 'active' : ''}`}
                    onClick={() => handleSelectView('vspo')}
                  >
                    VSPO! 切り抜き
                  </button>
                </nav>
              </div>

              <div className="header-control-group">
                <span className="header-control-label">閱讀輔助</span>
                <div className="header-study-toggles" role="group" aria-label="全域閱讀顯示設定">
                  <button
                    type="button"
                    aria-pressed={showReadings}
                    className={`tray-toggle-btn ${showReadings ? 'active' : ''}`}
                    onClick={onToggleReadings}
                    title={showReadings ? '點擊隱藏全站假名讀音' : '點擊顯示全站假名讀音'}
                  >
                    <Languages size={14} />
                    <span className="toggle-label-desktop">
                      {showReadings ? '假名讀音' : '已藏讀音'}
                    </span>
                    <span className="toggle-label-mobile">假名讀音</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={hideMeanings}
                    className={`tray-toggle-btn ${hideMeanings ? 'active' : ''}`}
                    onClick={onToggleHideMeanings}
                    title="閱讀卡片時先遮蔽中文釋義與解析，點擊再逐一揭曉"
                  >
                    {hideMeanings ? <EyeOff size={14} /> : <Eye size={14} />}
                    <span className="toggle-label-desktop">遮蔽中譯</span>
                    <span className="toggle-label-mobile">遮蔽中譯</span>
                  </button>
                  {ttsAvailable && (
                    <button
                      type="button"
                      aria-pressed={slowSpeech}
                      className={`tray-toggle-btn ${slowSpeech ? 'active' : ''}`}
                      onClick={onToggleSlowSpeech}
                      title="切換全站日語朗讀語速（正常 1.0x / 慢速 0.8x）"
                    >
                      <Volume2 size={14} />
                      <span>{slowSpeech ? '語速 0.8x' : '語速 1.0x'}</span>
                    </button>
                  )}
                </div>
              </div>

              {onChangeVolume && (
                <div className="header-control-group">
                  <span className="header-control-label">全站音量</span>
                  <div
                    className={`header-volume-pill ${muted || volume === 0 ? 'is-muted' : ''}`}
                    title="同步調整全站日語朗讀、VSPO 影片與跟讀錄音音量"
                  >
                    <button
                      type="button"
                      className="btn-mute-toggle"
                      onClick={onToggleMuted}
                      aria-label={muted || volume === 0 ? '取消靜音' : '靜音'}
                      aria-pressed={muted || volume === 0}
                    >
                      {muted || volume === 0 ? (
                        <VolumeX size={14} />
                      ) : volume <= 50 ? (
                        <Volume1 size={14} />
                      ) : (
                        <Volume2 size={14} />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={muted ? 0 : volume}
                      onChange={(e) => onChangeVolume(Number(e.target.value))}
                      className="header-volume-slider"
                      aria-label="全站音量"
                    />
                    <span className="header-volume-pct mono-text">
                      {muted ? '0%' : `${volume}%`}
                    </span>
                  </div>
                </div>
              )}

              <div className="header-control-group header-weight-group">
                <span className="header-control-label">剪輯抽選</span>
                <button
                  type="button"
                  className="btn-weight-trigger"
                  onClick={handleOpenWeights}
                >
                  <span className="weight-trigger-left">
                    <span className="weight-trigger-icon" aria-hidden="true">
                      <SlidersHorizontal size={14} />
                    </span>
                    <span>成員權重設定</span>
                  </span>
                  <span className="weight-trigger-right">
                    <span className="weight-count-pill">
                      <Sparkles size={11} />
                      <span>
                        {activeMembersCount}/{totalMembersCount}
                      </span>
                    </span>
                    <ChevronRight size={15} className="weight-trigger-arrow" />
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
