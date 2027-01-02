import { memo, useEffect, useRef, useState } from 'react';
import {
  Tv,
  Shuffle,
  SlidersHorizontal,
  MessageSquareQuote,
  Sparkles,
  Clock,
  Gamepad2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  ExternalLink,
  Volume2,
  Play,
  Eye,
  RotateCcw,
  RotateCw,
  Repeat,
  X,
  Bookmark,
  BookmarkCheck,
  Mic,
  Square,
  FileText,
  Brain,
} from 'lucide-react';
import { VSPO_MEMBER_MAP } from '../data/vspoMembers';
import { parseTimestampToSeconds } from '../utils/tts';
import { formatRelativeHours } from '../utils/jpText';
import { isVocabMastered } from '../utils/vocabStorage';
import { useTtsPlayer } from '../hooks/useTtsPlayer';
import { useYouTubePlayer } from '../hooks/useYouTubePlayer';
import { useShadowRecorder } from '../hooks/useShadowRecorder';
import { RubyText } from './RubyText';

const PLAYBACK_RATES = [0.75, 0.85, 1.0];

function formatLoopClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const VspoClipSection = memo(function VspoClipSection({
  selectedScored,
  scoredPool,
  isZeroWeightFallback,
  isLiveMode,
  memberWeights,
  masteredVocab,
  showReadings = true,
  hideMeanings = false,
  ttsRate = 1.0,
  volume = 1.0,
  onReroll,
  onSelectPreview,
  onOpenWeights,
  onToggleMastered,
  onStartQuiz,
  onStudyActivity,
  onTtsUnavailable,
}) {
  const [poolExpanded, setPoolExpanded] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [blindTranscript, setBlindTranscript] = useState(false);
  const [revealedIds, setRevealedIds] = useState({});
  const [playerActivated, setPlayerActivated] = useState(false);
  const playerWrapRef = useRef(null);

  const currentClipId = selectedScored?.clip?.id || null;
  const videoId = selectedScored?.clip?.youtubeId || '';
  const preferredVideoRate = ttsRate < 1 ? 0.75 : 1.0;

  const { speakingId, ttsAvailable, toggleSpeak } = useTtsPlayer({
    rate: ttsRate,
    volume,
    scopeToken: currentClipId,
    onNoVoice: onTtsUnavailable,
  });

  const player = useYouTubePlayer({
    videoId,
    preferredRate: preferredVideoRate,
    volume,
    enabled: playerActivated,
    trackTime: transcriptOpen,
  });
  const recorder = useShadowRecorder(currentClipId, volume);

  useEffect(() => {
    setRevealedIds({});
  }, [hideMeanings, currentClipId]);

  if (!selectedScored) {
    return null;
  }

  const { clip, probability, rawScore } = selectedScored;
  const currentClipIndex = Math.max(
    0,
    scoredPool.findIndex((item) => item.clip.id === clip.id)
  );
  const maxDurationSec = clip.durationSeconds || parseTimestampToSeconds(clip.duration) || 0;
  const timestampSource =
    clip.timestampSource || (clip.hasTranscript ? 'transcript' : isLiveMode ? 'none' : 'mock');
  const hasVerifiedTimestamps = timestampSource !== 'none';

  const scrollPlayerIntoViewIfNeeded = () => {
    const el = playerWrapRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    if (rect.top < 72 || rect.bottom > window.innerHeight) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const activeTranscriptIdx = (() => {
    if (!transcriptOpen || !playerActivated || !player.ready) return -1;
    const lines = clip.transcriptLines;
    if (!Array.isArray(lines) || lines.length === 0) return -1;
    let found = -1;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].sec <= player.currentTimeSec) found = i;
      else break;
    }
    return found;
  })();

  const getLineLoopEnd = (lines, idx) => {
    const startSec = lines[idx]?.sec ?? 0;
    const nextLineSec = lines[idx + 1]?.sec;
    if (typeof nextLineSec === 'number' && nextLineSec > startSec + 1) {
      return Math.min(nextLineSec, startSec + 14);
    }
    const fallbackEnd = startSec + 8;
    return maxDurationSec > startSec + 2 ? Math.min(maxDurationSec, fallbackEnd) : fallbackEnd;
  };

  const handleToggleLineLoop = (lines, idx) => {
    const startSec = lines[idx]?.sec ?? 0;
    const endSec = getLineLoopEnd(lines, idx);
    if (player.loopA === startSec && player.loopB === endSec) {
      player.clearLoop();
      return;
    }
    setPlayerActivated(true);
    scrollPlayerIntoViewIfNeeded();
    player.setLoopRange(startSec, endSec);
    onStudyActivity?.('vspo');
  };

  const handleSpeak = (id, text) => toggleSpeak(id, text);
  const toggleReveal = (key) => {
    setRevealedIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleJumpTimestamp = (timestamp) => {
    const seconds = parseTimestampToSeconds(timestamp);
    if (seconds === null) return;
    if (maxDurationSec > 0 && seconds >= maxDurationSec) return;
    setPlayerActivated(true);
    scrollPlayerIntoViewIfNeeded();
    player.seekTo(seconds, true);
    onStudyActivity?.('vspo');
  };

  const fallbackEmbedUrl =
    player.fallbackSeek !== null
      ? `https://www.youtube.com/embed/${clip.youtubeId}?rel=0&start=${player.fallbackSeek.seconds}&autoplay=1`
      : `https://www.youtube.com/embed/${clip.youtubeId}?rel=0`;

  const youtubeActionUrl = isLiveMode
    ? `https://www.youtube.com/watch?v=${clip.youtubeId}`
    : `https://www.youtube.com/results?search_query=${encodeURIComponent(
        `${clip.memberIds.map((id) => VSPO_MEMBER_MAP[id]?.name || '').join(' ')} ぶいすぽ 切り抜き`
      )}`;

  const loopLabel =
    player.loopA === null
      ? '設 A 點'
      : player.loopB === null
        ? `A ${formatLoopClock(player.loopA)} → 設 B 點`
        : `循環 ${formatLoopClock(player.loopA)}–${formatLoopClock(player.loopB)}`;

  return (
    <section id="vspo-section" className="vspo-section" aria-labelledby="vspo-heading">
      <div className="section-header">
        <div>
          <div className="section-eyebrow">
            <Tv size={14} />
            <span>VSPO! 24h Clip Listening Lab</span>
          </div>
          <h2 id="vspo-heading" className="section-title">
            ぶいすぽっ！每日切り抜き聽力學習區
          </h2>
          <p className="section-desc">
            從過去 24 小時內發布的日文切り抜き候選池中，依據你的成員偏好權重加權抽選每日精選 1 部。
          </p>
        </div>

        <div className="vspo-header-actions">
          <button type="button" className="btn-dark-ghost" onClick={onOpenWeights}>
            <SlidersHorizontal size={15} />
            <span>調整成員權重</span>
          </button>
          <button type="button" className="btn-reroll" onClick={onReroll}>
            <Shuffle size={15} />
            <span>換一部（{currentClipIndex + 1}/{scoredPool.length}）</span>
          </button>
        </div>
      </div>

      {isZeroWeightFallback && (
        <div className="zero-weight-alert" role="status">
          <div>
            <AlertTriangle size={16} style={{ display: 'inline', verticalAlign: '-3px', marginRight: 6 }} />
            目前今日 24h 候選池內的成員權重總和為 0，已暫時採「全體均等機率」隨機挑選示範影片。
          </div>
          <button type="button" className="btn-dark-ghost" onClick={onOpenWeights}>
            前往調高成員權重
          </button>
        </div>
      )}

      <div className="vspo-theater-grid">
        {/* Left: Player + Shadowing Bar + Metadata */}
        <div className="player-card">
          <div ref={playerWrapRef} className="video-frame-wrap">
            {!playerActivated ? (
              <button
                type="button"
                className="yt-facade-btn"
                onClick={() => {
                  setPlayerActivated(true);
                  onStudyActivity?.('vspo');
                }}
                aria-label={`載入並播放影片：${clip.titleJa}`}
              >
                <img
                  src={`https://i.ytimg.com/vi/${clip.youtubeId}/hqdefault.jpg`}
                  alt={clip.titleJa}
                  className="yt-facade-thumb"
                  loading="lazy"
                  decoding="async"
                />
                <span className="yt-facade-scrim" aria-hidden="true" />
                <span className="yt-facade-play" aria-hidden="true">
                  <Play size={26} fill="currentColor" />
                </span>
                <span className="yt-facade-caption">點擊載入並播放影片</span>
                {clip.duration && (
                  <span className="yt-facade-duration mono-text">{clip.duration}</span>
                )}
              </button>
            ) : player.useFallbackIframe ? (
              <iframe
                key={`${clip.youtubeId}-${player.fallbackSeek?.nonce || 'init'}`}
                src={fallbackEmbedUrl}
                title={clip.titleJa}
                loading="lazy"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <div ref={player.containerRef} className="yt-player-host" />
            )}
          </div>

          <div className="shadowing-bar" role="toolbar" aria-label="精聽跟讀播放控制">
            <div className="shadowing-group">
              <button
                type="button"
                className="btn-shadow"
                onClick={() => player.seekRelative(-5)}
                disabled={!player.ready}
                title="倒退 5 秒重聽"
              >
                <RotateCcw size={13} />
                <span>-5秒</span>
              </button>
              <button
                type="button"
                className="btn-shadow"
                onClick={() => player.seekRelative(5)}
                disabled={!player.ready}
                title="快轉 5 秒"
              >
                <RotateCw size={13} />
                <span>+5秒</span>
              </button>
              <button
                type="button"
                className={`btn-shadow ${player.loopA !== null ? 'is-active' : ''}`}
                onClick={player.markLoopPoint}
                disabled={!player.ready}
                title="依序點擊設定 A 點與 B 點，自動區間循環精聽"
              >
                <Repeat size={13} />
                <span className="mono-text">{loopLabel}</span>
              </button>
              {player.loopA !== null && (
                <button
                  type="button"
                  className="btn-shadow btn-shadow-clear"
                  onClick={player.clearLoop}
                  aria-label="清除 A-B 循環"
                  title="清除 A-B 循環"
                >
                  <X size={13} />
                </button>
              )}
              {recorder.supported && (
                <button
                  type="button"
                  className={`btn-shadow ${recorder.isRecording ? 'is-recording' : ''}`}
                  onClick={() => {
                    recorder.toggleRecord();
                    onStudyActivity?.('vspo');
                  }}
                  title="本機跟讀錄音（最長 20 秒，不上傳雲端）"
                >
                  {recorder.isRecording ? <Square size={12} /> : <Mic size={13} />}
                  <span>{recorder.isRecording ? '停止錄音' : '跟讀錄音'}</span>
                </button>
              )}
              {recorder.hasRecording && (
                <button
                  type="button"
                  className={`btn-shadow ${recorder.isPlayingBack ? 'is-active' : ''}`}
                  onClick={recorder.togglePlayback}
                  title="播放剛剛錄下的跟讀發音"
                >
                  <Play size={12} />
                  <span>{recorder.isPlayingBack ? '播放中' : '回放錄音'}</span>
                </button>
              )}
            </div>

            <div className="shadowing-speeds" role="group" aria-label="影片播放速度">
              {PLAYBACK_RATES.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  className={`btn-shadow-rate mono-text ${player.playbackRate === rate ? 'is-active' : ''}`}
                  onClick={() => player.setRate(rate)}
                  disabled={!player.ready}
                >
                  {rate === 1 ? '1.0' : rate}x
                </button>
              ))}
            </div>
          </div>
          {recorder.error && <div className="recorder-error-note">{recorder.error}</div>}

          <div className="clip-info-body">
            <div className="clip-tags-row">
              <div className="member-pills">
                {clip.memberIds.map((memberId) => {
                  const member = VSPO_MEMBER_MAP[memberId];
                  if (!member) return null;
                  const weight = memberWeights[memberId] ?? 0;
                  return (
                    <span key={memberId} className="member-pill">
                      <span
                        className="member-dot"
                        style={{ backgroundColor: member.color }}
                      />
                      <span className="jp-text">{member.name}</span>
                      <span style={{ opacity: 0.72, fontSize: '0.72rem' }}>
                        權重 {weight}
                      </span>
                    </span>
                  );
                })}
              </div>

              <span className="prob-badge" title={`總分 ${rawScore} · 依目前權重計算`}>
                本次中選機率 {probability.toFixed(1)}%
              </span>
            </div>

            <h3 className="clip-title-ja jp-text">{clip.titleJa}</h3>
            <p className="clip-title-zh">{clip.titleZh}</p>

            <div className="clip-meta-sub">
              <span>頻道：{clip.channelName}</span>
              <span>
                <Clock size={12} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
                {formatRelativeHours(clip.publishedAt, clip.publishedHoursAgo)} · 時長 {clip.duration}
              </span>
              <span>
                <Gamepad2 size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
                {clip.gameOrTopic}
              </span>
            </div>

            <div className="clip-context-box">{clip.contextSummaryZh}</div>

            {Array.isArray(clip.transcriptLines) && clip.transcriptLines.length > 0 && (
              <div className="transcript-drawer">
                <div className="transcript-drawer-head">
                  <button
                    type="button"
                    className="transcript-toggle-btn"
                    onClick={() => setTranscriptOpen((prev) => !prev)}
                  >
                    <FileText size={13} />
                    <span>
                      {timestampSource === 'chapters'
                        ? `影片章節時間軸（${clip.transcriptLines.length} 段）`
                        : `互動日文字幕（${clip.transcriptLines.length} 句）`}
                    </span>
                    {transcriptOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                  {transcriptOpen && (
                    <button
                      type="button"
                      className={`btn-shadow ${blindTranscript ? 'is-active' : ''}`}
                      onClick={() => setBlindTranscript((prev) => !prev)}
                    >
                      <Eye size={12} />
                      <span>{blindTranscript ? '盲聽遮罩中' : '盲聽遮罩'}</span>
                    </button>
                  )}
                </div>
                {transcriptOpen && (
                  <div className="transcript-list">
                    {clip.transcriptLines.map((line, idx) => {
                      const loopEnd = getLineLoopEnd(clip.transcriptLines, idx);
                      const isLineLooping = player.loopA === line.sec && player.loopB === loopEnd;
                      const isActive = idx === activeTranscriptIdx;
                      return (
                        <div
                          key={`${line.sec}-${idx}`}
                          className={`transcript-line-row ${isActive ? 'is-active' : ''} ${
                            isLineLooping ? 'is-looping' : ''
                          }`}
                        >
                          <button
                            type="button"
                            className={`transcript-line ${blindTranscript ? 'is-blind' : ''}`}
                            onClick={() => {
                              setPlayerActivated(true);
                              scrollPlayerIntoViewIfNeeded();
                              player.seekTo(line.sec, true);
                              onStudyActivity?.('vspo');
                            }}
                          >
                            <span className="transcript-time mono-text">{line.time}</span>
                            <span className="transcript-content">
                              <span
                                className={`transcript-text jp-text ${
                                  line.textRuby && showReadings ? 'has-ruby' : ''
                                }`}
                              >
                                {line.textRuby && line.textRuby.includes('[') ? (
                                  <RubyText text={line.textRuby} showReadings={showReadings} />
                                ) : (
                                  line.text
                                )}
                              </span>
                              {line.zh && !hideMeanings && (
                                <span className="transcript-zh">{line.zh}</span>
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            className={`transcript-loop-btn ${isLineLooping ? 'is-active' : ''}`}
                            onClick={() => handleToggleLineLoop(clip.transcriptLines, idx)}
                            aria-label={
                              isLineLooping
                                ? `停止單句循環 ${line.time}`
                                : `單句循環跟讀 ${line.time} 至 ${formatLoopClock(loopEnd)}`
                            }
                            aria-pressed={isLineLooping}
                            title={
                              isLineLooping
                                ? '停止單句循環'
                                : `單句循環跟讀（${line.time}–${formatLoopClock(loopEnd)}）`
                            }
                          >
                            <Repeat size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="mock-video-footnote">
              <span>
                {isLiveMode
                  ? timestampSource === 'video-transcript'
                    ? `資料來源：24h 日文切り抜き（已透過 Gemini 讀取前 ${Math.max(
                        1,
                        Math.round((clip.analyzedWindowSeconds || 480) / 60)
                      )} 分鐘逐字稿對齊時間軸）`
                    : timestampSource === 'transcript'
                      ? '資料來源：24h 日文切り抜き（已結合真實日文字幕時間軸解析）'
                      : timestampSource === 'chapters'
                        ? '資料來源：24h 日文切り抜き（已結合原片說明欄章節時間軸解析）'
                        : '資料來源：過去 24 小時 ぶいすぽっ！日文切り抜き（本片無可用字幕時間軸，已隱藏時間跳轉）'
                  : '示範資料模式：目前內嵌官方公開示範影片，執行排程更新後將載入即時剪輯。'}
              </span>
              <a href={youtubeActionUrl} target="_blank" rel="noopener noreferrer">
                {isLiveMode ? '在 YouTube 開啟原片' : '在 YouTube 搜尋相關切り抜き'}{' '}
                <ExternalLink size={11} style={{ display: 'inline', verticalAlign: '-1px' }} />
              </a>
            </div>
          </div>
        </div>

        {/* Right: 5 Slang Vocab + 3 Grammar Notes */}
        <div className="listening-aid-stack">
          <div className="aid-panel">
            <div className="aid-panel-header">
              <h3 className="aid-panel-title">
                <MessageSquareQuote size={17} color="#9be7c4" />
                <span>聽懂這段必備：口語單字 / VTuber 常用語（{clip.slangVocab.length}）</span>
              </h3>
              {onStartQuiz && clip.slangVocab.length > 0 && (
                <button
                  type="button"
                  className="btn-shadow btn-vspo-quiz"
                  onClick={() =>
                    onStartQuiz({
                      label: `本片 VSPO 口語（${clip.slangVocab.length} 詞）`,
                      entries: clip.slangVocab.map((item) => ({
                        sourceType: 'slang',
                        word: item.term,
                        reading: item.reading || '',
                        meaningZh: item.meaningZh || '',
                        exampleJa: item.exampleJa || '',
                        exampleRuby: item.exampleRuby || '',
                        exampleZh: item.exampleZh || '',
                      })),
                    })
                  }
                  title="用這部影片的口語單字進行四選一測驗"
                >
                  <Brain size={13} />
                  <span>測驗本片</span>
                </button>
              )}
            </div>
            <div className="slang-list">
              {clip.slangVocab.map((item) => {
                const seekSeconds = hasVerifiedTimestamps
                  ? parseTimestampToSeconds(item.timestamp)
                  : null;
                const isWithinDuration =
                  hasVerifiedTimestamps &&
                  seekSeconds !== null &&
                  seekSeconds >= 0 &&
                  (maxDurationSec <= 0 || seekSeconds < maxDurationSec);
                const canJump = isWithinDuration && seekSeconds > 0;
                const termSpeakId = `slang:${clip.id}:${item.term}`;
                const exSpeakId = `slang-ex:${clip.id}:${item.term}`;
                const revealKey = `slang:${clip.id}:${item.term}`;
                const isMasked = hideMeanings && !revealedIds[revealKey];

                const vocabPayload = {
                  sourceType: 'slang',
                  word: item.term,
                  reading: item.reading || '',
                  tag: item.tag || 'VSPO 口語',
                  pos: item.tag || '口語',
                  meaningZh: item.meaningZh || '',
                  exampleJa: item.exampleJa || '',
                  exampleRuby: item.exampleRuby || '',
                  exampleZh: item.exampleZh || '',
                  usageNote: `出自 ${clip.gameOrTopic || 'VSPO 剪輯'}`,
                };
                const isSaved = isVocabMastered(masteredVocab, vocabPayload);

                return (
                  <div key={item.term} className="slang-item">
                    <div className="slang-top">
                      <div className="slang-head-main">
                        <div className="slang-term-group">
                          <span className="slang-term jp-text">{item.term}</span>
                          {showReadings && item.reading && (
                            <span className="slang-reading jp-text">({item.reading})</span>
                          )}
                        </div>
                        <div className="slang-tags">
                          <span className="slang-tag">{item.tag}</span>
                          {canJump ? (
                            <button
                              type="button"
                              className="timestamp-chip is-clickable mono-text"
                              onClick={() => handleJumpTimestamp(item.timestamp)}
                              title={`無縫跳轉播放器至 ${item.timestamp}`}
                            >
                              <Play size={10} />
                              <span>{item.timestamp}</span>
                            </button>
                          ) : isWithinDuration ? (
                            <span className="timestamp-chip mono-text">{item.timestamp}</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="dark-card-actions">
                        {onToggleMastered && (
                          <button
                            type="button"
                            className={`btn-dark-save ${isSaved ? 'is-saved' : ''}`}
                            onClick={() => onToggleMastered(vocabPayload)}
                            aria-label={isSaved ? `從複習本移除 ${item.term}` : `收錄 ${item.term} 至複習本`}
                            title={isSaved ? '已收錄至複習本（點擊移除）' : '收錄至跨日複習本'}
                          >
                            {isSaved ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}
                          </button>
                        )}
                        {ttsAvailable && (
                          <button
                            type="button"
                            className={`btn-tts is-dark ${speakingId === termSpeakId ? 'is-speaking' : ''}`}
                            onClick={() => handleSpeak(termSpeakId, item.reading || item.term)}
                            aria-label={`朗讀口語 ${item.term}`}
                            title="朗讀發音"
                          >
                            <Volume2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                    {isMasked ? (
                      <button
                        type="button"
                        className="meaning-masked is-dark"
                        onClick={() => toggleReveal(revealKey)}
                      >
                        <Eye size={13} />
                        <span>點擊顯示中文釋義</span>
                      </button>
                    ) : (
                      <p className="slang-meaning">{item.meaningZh}</p>
                    )}
                    <div className="dark-example">
                      <div className="dark-example-row">
                        <p
                          className={`dark-example-ja jp-text ${
                            item.exampleRuby && showReadings ? 'has-ruby' : ''
                          }`}
                        >
                          {item.exampleRuby && item.exampleRuby.includes('[') ? (
                            <RubyText text={item.exampleRuby} showReadings={showReadings} />
                          ) : (
                            item.exampleJa
                          )}
                        </p>
                        {ttsAvailable && (
                          <button
                            type="button"
                            className={`btn-tts is-dark ${speakingId === exSpeakId ? 'is-speaking' : ''}`}
                            onClick={() => handleSpeak(exSpeakId, item.exampleJa)}
                            aria-label="朗讀口語例句"
                            title="朗讀例句"
                          >
                            <Volume2 size={13} />
                          </button>
                        )}
                      </div>
                      {!isMasked && <p className="dark-example-zh">{item.exampleZh}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="aid-panel">
            <h3 className="aid-panel-title">
              <Sparkles size={17} color="#ffd480" />
              <span>實用口語文法 / 語氣助詞解析（{clip.grammarPoints.length}）</span>
            </h3>
            <div className="grammar-list">
              {clip.grammarPoints.map((gp) => {
                const gpSpeakId = `grammar-ex:${clip.id}:${gp.pattern}`;
                const revealKey = `grammar:${clip.id}:${gp.pattern}`;
                const isMasked = hideMeanings && !revealedIds[revealKey];

                const grammarPayload = {
                  sourceType: 'grammar',
                  word: gp.pattern,
                  reading: '',
                  tag: '口語文法',
                  pos: gp.connection || '口語文法',
                  meaningZh: gp.explanationZh || '',
                  exampleJa: gp.exampleJa || '',
                  exampleRuby: gp.exampleRuby || '',
                  exampleZh: gp.exampleZh || '',
                  usageNote: gp.nuance ? `語氣：${gp.nuance}` : '',
                };
                const isSaved = isVocabMastered(masteredVocab, grammarPayload);

                return (
                  <div key={gp.pattern} className="grammar-item">
                    <div className="grammar-head-row">
                      <div className="grammar-pattern jp-text">{gp.pattern}</div>
                      {onToggleMastered && (
                        <button
                          type="button"
                          className={`btn-dark-save ${isSaved ? 'is-saved' : ''}`}
                          onClick={() => onToggleMastered(grammarPayload)}
                          aria-label={isSaved ? `從複習本移除 ${gp.pattern}` : `收錄 ${gp.pattern} 至複習本`}
                          title={isSaved ? '已收錄至複習本（點擊移除）' : '收錄至跨日複習本'}
                        >
                          {isSaved ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}
                        </button>
                      )}
                    </div>
                    <div className="grammar-meta">
                      <span>接續：{gp.connection}</span>
                      {!isMasked && <span className="grammar-nuance">語氣：{gp.nuance}</span>}
                    </div>
                    {isMasked ? (
                      <button
                        type="button"
                        className="meaning-masked is-dark"
                        onClick={() => toggleReveal(revealKey)}
                      >
                        <Eye size={13} />
                        <span>點擊顯示文法解析與中譯</span>
                      </button>
                    ) : (
                      <p className="grammar-explain">{gp.explanationZh}</p>
                    )}
                    <div className="dark-example">
                      <div className="dark-example-row">
                        <p
                          className={`dark-example-ja jp-text ${
                            gp.exampleRuby && showReadings ? 'has-ruby' : ''
                          }`}
                        >
                          {gp.exampleRuby && gp.exampleRuby.includes('[') ? (
                            <RubyText text={gp.exampleRuby} showReadings={showReadings} />
                          ) : (
                            gp.exampleJa
                          )}
                        </p>
                        {ttsAvailable && (
                          <button
                            type="button"
                            className={`btn-tts is-dark ${speakingId === gpSpeakId ? 'is-speaking' : ''}`}
                            onClick={() => handleSpeak(gpSpeakId, gp.exampleJa)}
                            aria-label="朗讀文法例句"
                            title="朗讀例句"
                          >
                            <Volume2 size={13} />
                          </button>
                        )}
                      </div>
                      {!isMasked && <p className="dark-example-zh">{gp.exampleZh}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Probability Transparency Table */}
      <div className="pool-inspector">
        <button
          type="button"
          className="pool-inspector-toggle"
          onClick={() => setPoolExpanded((prev) => !prev)}
        >
          <span>
            檢視今日 24h 切り抜き候選池（共 {scoredPool.length} 部）與即時權重機率分佈
          </span>
          {poolExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {poolExpanded && (
          <div className="pool-list">
            {scoredPool.map((entry) => {
              const isSelected = entry.clip.id === clip.id;
              return (
                <div
                  key={entry.clip.id}
                  className={`pool-row ${isSelected ? 'is-selected' : ''}`}
                >
                  <div>
                    <div className="pool-row-title jp-text">
                      {isSelected && '▶ '}
                      {entry.clip.titleJa}
                    </div>
                    <div className="pool-row-members">
                      <span>{formatRelativeHours(entry.clip.publishedAt, entry.clip.publishedHoursAgo)}</span>
                      <span>•</span>
                      {entry.memberBreakdown.map(({ id, weight }) => {
                        const member = VSPO_MEMBER_MAP[id];
                        return (
                          <span
                            key={id}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          >
                            <span
                              className="member-dot"
                              style={{ backgroundColor: member?.color || '#888' }}
                            />
                            <span className="jp-text">{member?.name || id}</span>
                            <span>({weight})</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="prob-bar-wrap">
                    <div className="prob-bar-track">
                      <div
                        className="prob-bar-fill"
                        style={{
                          transform: `scaleX(${Math.max(0, Math.min(1, entry.probability / 100))})`,
                        }}
                      />
                    </div>
                    <div className="prob-bar-label mono-text">
                      權重分 {entry.rawScore} · {entry.probability.toFixed(1)}%
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn-preview-clip"
                    onClick={() => onSelectPreview(entry.clip.id)}
                  >
                    {isSelected ? '目前顯示' : '切換試看'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
});
