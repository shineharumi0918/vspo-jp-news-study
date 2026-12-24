import { memo, useEffect, useState } from 'react';
import {
  ExternalLink,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Eye,
  Bookmark,
  BookmarkCheck,
  Volume2,
  ListMusic,
  Square,
  Brain,
} from 'lucide-react';
import { getVocabKey, isVocabMastered } from '../utils/vocabStorage';
import { useTtsPlayer } from '../hooks/useTtsPlayer';
import { HighlightedText } from './HighlightedText';
import { RubyText } from './RubyText';

const CATEGORY_CLASS = {
  politics: 'cat-politics',
  economy: 'cat-economy',
  society: 'cat-society',
};

export const NewsCard = memo(function NewsCard({
  article,
  currentDate,
  showReadings,
  hideMeanings,
  ttsRate = 1.0,
  ttsVolume = 1.0,
  masteredVocab,
  onToggleMastered,
  onStartQuiz,
  onTtsUnavailable,
}) {
  const [vocabExpanded, setVocabExpanded] = useState(true);
  const [revealedIds, setRevealedIds] = useState({});
  const queueId = `article:${article.id}`;
  const { speakingId, activeQueueId, ttsAvailable, toggleSpeak, toggleQueue } = useTtsPlayer({
    rate: ttsRate,
    volume: ttsVolume,
    scopeToken: article.id,
    queueScope: queueId,
    onNoVoice: onTtsUnavailable,
  });

  // 切換閃卡測驗模式或更換文章時自動清空已掀開項目
  useEffect(() => {
    setRevealedIds({});
  }, [hideMeanings, article.id]);

  const toggleReveal = (vocabKey) => {
    setRevealedIds((prev) => ({ ...prev, [vocabKey]: !prev[vocabKey] }));
  };

  const handleSpeak = (id, text) => toggleSpeak(id, text);

  const isQueueActive = activeQueueId === queueId;

  const handleTogglePlaylist = () => {
    const items = [];
    for (const vocab of article.vocabulary) {
      const vocabKey = getVocabKey(vocab);
      const revealKey = `${article.id}:${vocabKey}`;
      items.push({
        id: `word:${revealKey}`,
        text: vocab.reading || vocab.word,
        pauseAfterMs: 550,
      });
      if (vocab.exampleJa) {
        items.push({
          id: `ex:${revealKey}`,
          text: vocab.exampleJa,
          pauseAfterMs: 850,
        });
      }
    }
    toggleQueue(queueId, items);
  };

  const masteredInArticle = article.vocabulary.filter((v) =>
    isVocabMastered(masteredVocab, v)
  ).length;

  const hasTitleRuby = Boolean(article.titleRuby && article.titleRuby.includes('['));
  const keySentenceRevealKey = `keySentence:${article.id}`;
  const isKeySentenceMasked = hideMeanings && !revealedIds[keySentenceRevealKey];

  return (
    <article className="news-card">
      <div className="news-card-top">
        <div className="news-meta-row">
          <span className={`cat-badge ${CATEGORY_CLASS[article.categoryKey] || 'cat-society'}`}>
            {article.category}
          </span>
          <div className="news-meta-byline">
            <span className="source-name">{article.source}</span>
            <span className="meta-dot" aria-hidden="true">·</span>
            <span className="time-label">{article.publishedAt}</span>
          </div>
          <a
            href={article.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="source-link"
          >
            <span>查看原文</span>
            <ExternalLink size={13} />
          </a>
        </div>

        <div className="news-title-row">
          <h3 className={`news-title-ja jp-text ${hasTitleRuby && showReadings ? 'has-ruby' : ''}`}>
            {hasTitleRuby ? (
              <RubyText text={article.titleRuby} showReadings={showReadings} />
            ) : (
              article.titleJa
            )}
          </h3>
          {ttsAvailable && (
            <button
              type="button"
              className={`btn-tts ${speakingId === `title:${article.id}` ? 'is-speaking' : ''}`}
              onClick={() => handleSpeak(`title:${article.id}`, article.titleJa)}
              aria-label="朗讀新聞日文標題"
              title="朗讀新聞標題"
            >
              <Volume2 size={14} />
            </button>
          )}
        </div>
        {!hasTitleRuby && showReadings && (
          <p className="news-title-reading jp-text">{article.titleReading}</p>
        )}
        <p className="news-title-zh">{article.titleZh}</p>

        {article.keySentenceJa && (
          <div className="key-sentence-box">
            <div className="key-sentence-head">
              <span className="key-sentence-label">日文速讀重點句</span>
              {ttsAvailable && (
                <button
                  type="button"
                  className={`btn-tts ${speakingId === `key:${article.id}` ? 'is-speaking' : ''}`}
                  onClick={() => handleSpeak(`key:${article.id}`, article.keySentenceJa)}
                  aria-label="朗讀日文重點句"
                  title="朗讀日文重點句"
                >
                  <Volume2 size={13} />
                </button>
              )}
            </div>
            <p className="key-sentence-ja jp-text">
              {article.keySentenceRuby && article.keySentenceRuby.includes('[') ? (
                <RubyText text={article.keySentenceRuby} showReadings={showReadings} />
              ) : (
                article.keySentenceJa
              )}
            </p>
            {article.keySentenceZh &&
              (isKeySentenceMasked ? (
                <button
                  type="button"
                  className="meaning-masked"
                  onClick={() => toggleReveal(keySentenceRevealKey)}
                >
                  <Eye size={13} />
                  <span>點擊顯示重點句中譯</span>
                </button>
              ) : (
                <p className="key-sentence-zh">{article.keySentenceZh}</p>
              ))}
          </div>
        )}

        <div className="summary-box">
          <div className="summary-header">
            <span>AI 重點概要</span>
            <span>{article.summaryZh.length} 字</span>
          </div>
          <p className="summary-text">{article.summaryZh}</p>
        </div>
      </div>

      <div className="vocab-panel">
        <div className="vocab-panel-bar">
          <div className="vocab-panel-title">
            <BookOpen size={15} className="vocab-panel-icon" />
            <span className="vocab-title-desktop">N3–N1 核心生詞表</span>
            <span className="vocab-title-mobile">N3–N1 生詞</span>
            <span
              className={`vocab-progress-pill ${
                article.vocabulary.length > 0 && masteredInArticle === article.vocabulary.length
                  ? 'is-complete'
                  : ''
              }`}
            >
              已熟記 {masteredInArticle}/{article.vocabulary.length}
            </span>
          </div>

          <div className="vocab-panel-actions">
            {onStartQuiz && article.vocabulary.length > 0 && (
              <button
                type="button"
                className="btn-card-quiz"
                onClick={() =>
                  onStartQuiz({
                    label: `${article.category}本篇（${article.vocabulary.length} 詞）`,
                    entries: article.vocabulary.map((v) => ({ ...v, sourceType: 'news' })),
                  })
                }
                title="立刻用這篇文章的 6 個生詞做四選一測驗"
              >
                <Brain size={13} />
                <span>測驗</span>
              </button>
            )}
            {ttsAvailable && article.vocabulary.length > 0 && (
              <button
                type="button"
                className={`btn-playlist ${isQueueActive ? 'is-playing' : ''}`}
                onClick={handleTogglePlaylist}
                title="依序自動朗讀本篇全部生詞與例句（通勤聽力模式）"
              >
                {isQueueActive ? <Square size={12} /> : <ListMusic size={13} />}
                <span>{isQueueActive ? '停止連播' : '連播'}</span>
              </button>
            )}
            <button
              type="button"
              className="btn-collapse"
              onClick={() => setVocabExpanded((prev) => !prev)}
            >
              <span className="collapse-label-desktop">
                {vocabExpanded ? '收合單字表' : '展開單字表'}
              </span>
              <span className="collapse-label-mobile">
                {vocabExpanded ? '收合' : '展開'}
              </span>
              {vocabExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          </div>
        </div>

        {vocabExpanded && (
          <div className="vocab-grid">
            {article.vocabulary.map((vocab) => {
              const vocabKey = getVocabKey(vocab);
              const revealKey = `${article.id}:${vocabKey}`;
              const isMastered = isVocabMastered(masteredVocab, vocab);
              const masteredRecord = masteredVocab?.[vocabKey] || masteredVocab?.[vocab.word];
              const isFromPreviousDay =
                isMastered &&
                masteredRecord?.masteredAt &&
                currentDate &&
                masteredRecord.masteredAt !== currentDate;
              const isMasked = hideMeanings && !revealedIds[revealKey];

              return (
                <div
                  key={vocabKey}
                  className={`vocab-card ${isMastered ? 'mastered' : ''} ${
                    speakingId === `word:${revealKey}` || speakingId === `ex:${revealKey}`
                      ? 'is-playing-card'
                      : ''
                  }`}
                >
                  <div className="vocab-card-head">
                    <div className="vocab-head-main">
                      <div className="vocab-word-line">
                        <span className="vocab-kanji jp-text">{vocab.word}</span>
                        {showReadings && (
                          <span className="vocab-reading jp-text">({vocab.reading})</span>
                        )}
                      </div>
                      <div className="vocab-badges">
                        <span className={`jlpt-badge jlpt-${vocab.jlpt}`}>{vocab.jlpt}</span>
                        <span className="pos-badge">{vocab.pos}</span>
                      </div>
                    </div>
                    <div className="vocab-head-actions">
                      <button
                        type="button"
                        className={`btn-vocab-save ${isMastered ? 'is-saved' : ''}`}
                        onClick={() => onToggleMastered({ ...vocab, sourceType: 'news' })}
                        aria-label={isMastered ? `從生詞本移除 ${vocab.word}` : `收錄 ${vocab.word} 至生詞本`}
                        aria-pressed={isMastered}
                        title={isMastered ? '已收錄至生詞本（點擊移除）' : '收錄至跨日生詞本'}
                      >
                        {isMastered ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}
                      </button>
                      {ttsAvailable && (
                        <button
                          type="button"
                          className={`btn-tts ${speakingId === `word:${revealKey}` ? 'is-speaking' : ''}`}
                          onClick={() =>
                            handleSpeak(`word:${revealKey}`, vocab.reading || vocab.word)
                          }
                          aria-label={`朗讀單字 ${vocab.word}`}
                          title="朗讀單字發音"
                        >
                          <Volume2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {isMasked ? (
                    <button
                      type="button"
                      className="meaning-masked"
                      onClick={() => toggleReveal(revealKey)}
                    >
                      <Eye size={13} />
                      <span>點擊顯示中文釋義</span>
                    </button>
                  ) : (
                    <div className="vocab-meaning">{vocab.meaningZh}</div>
                  )}

                  <div className="vocab-example">
                    <div className="vocab-example-row">
                      <p
                        className={`vocab-example-ja jp-text ${
                          vocab.exampleRuby && showReadings ? 'has-ruby' : ''
                        }`}
                      >
                        <HighlightedText
                          sentence={vocab.exampleJa}
                          rubyText={vocab.exampleRuby}
                          word={vocab.word}
                          wordReading={vocab.reading}
                          showReadings={showReadings}
                        />
                      </p>
                      {ttsAvailable && (
                        <button
                          type="button"
                          className={`btn-tts ${speakingId === `ex:${revealKey}` ? 'is-speaking' : ''}`}
                          onClick={() => handleSpeak(`ex:${revealKey}`, vocab.exampleJa)}
                          aria-label="朗讀日文例句"
                          title="朗讀日文例句"
                        >
                          <Volume2 size={13} />
                        </button>
                      )}
                    </div>
                    {!isMasked && <p className="vocab-example-zh">{vocab.exampleZh}</p>}
                  </div>

                  {!isMasked && vocab.usageNote && <p className="vocab-usage">{vocab.usageNote}</p>}

                  {isFromPreviousDay && (
                    <div className="vocab-footer">
                      <span className="prior-mastered-tag">
                        已於 {masteredRecord.masteredAt} 收錄
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </article>
  );
});
