import { useMemo, useState } from 'react';
import { Newspaper, Brain, Headphones, Square } from 'lucide-react';
import { NewsCard } from './NewsCard';
import { useTtsPlayer } from '../hooks/useTtsPlayer';

const CATEGORY_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'politics', label: '政治' },
  { key: 'economy', label: '經濟' },
  { key: 'society', label: '民生・社會' },
];

export function NewsSection({
  articles,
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
  const [selectedCategory, setSelectedCategory] = useState('all');
  const { activeQueueId, ttsAvailable, toggleQueue } = useTtsPlayer({
    rate: ttsRate,
    volume: ttsVolume,
    scopeToken: `${currentDate}:${selectedCategory}`,
    onNoVoice: onTtsUnavailable,
  });

  const commuteQueueId = `news-commute:${currentDate}:${selectedCategory}`;
  const isCommutePlaying = activeQueueId === commuteQueueId;

  const counts = useMemo(() => {
    const map = { all: articles.length, politics: 0, economy: 0, society: 0 };
    for (const item of articles) {
      if (map[item.categoryKey] !== undefined) {
        map[item.categoryKey] += 1;
      }
    }
    return map;
  }, [articles]);

  const filteredArticles = useMemo(() => {
    if (selectedCategory === 'all') return articles;
    return articles.filter((item) => item.categoryKey === selectedCategory);
  }, [articles, selectedCategory]);

  const filteredVocab = useMemo(() => {
    const list = [];
    for (const article of filteredArticles) {
      for (const vocab of article.vocabulary || []) {
        list.push({ ...vocab, sourceType: 'news' });
      }
    }
    return list;
  }, [filteredArticles]);

  const handleQuizFilteredNews = () => {
    if (!onStartQuiz || filteredVocab.length === 0) return;
    const catLabel =
      selectedCategory === 'all'
        ? '今日新聞'
        : CATEGORY_FILTERS.find((c) => c.key === selectedCategory)?.label || '今日新聞';
    onStartQuiz({
      label: `${catLabel}生詞（${filteredVocab.length} 詞）`,
      entries: filteredVocab,
    });
  };

  const handleToggleCommuteAudio = () => {
    if (filteredVocab.length === 0) return;
    const items = [];
    for (const vocab of filteredVocab) {
      items.push({
        id: `commute-word:${vocab.word}`,
        text: vocab.reading || vocab.word,
        pauseAfterMs: 950,
      });
      if (vocab.exampleJa) {
        items.push({
          id: `commute-ex:${vocab.word}`,
          text: vocab.exampleJa,
          pauseAfterMs: 850,
        });
      }
    }
    toggleQueue(commuteQueueId, items);
  };

  return (
    <section id="news-section" aria-labelledby="news-heading">
      <div className="section-header">
        <div>
          <div className="section-eyebrow">
            <Newspaper size={14} />
            <span>Daily Japan News Briefing</span>
          </div>
          <h2 id="news-heading" className="section-title">
            每日日本時事新聞學習區
          </h2>
          <p className="section-desc">
            精選民生・社會、政治與經濟領域報導，自動過濾 N5–N4 基礎字彙，聚焦 N3–N1 核心生詞與新聞語境例句。
          </p>
        </div>
      </div>

      <div className="toolbar-row">
        <div className="filter-tabs" role="tablist" aria-label="新聞分類篩選">
          {CATEGORY_FILTERS.map((cat) => (
            <button
              key={cat.key}
              type="button"
              role="tab"
              aria-selected={selectedCategory === cat.key}
              className={`filter-btn ${selectedCategory === cat.key ? 'active' : ''}`}
              onClick={() => setSelectedCategory(cat.key)}
            >
              {cat.label} ({counts[cat.key]})
            </button>
          ))}
        </div>

        <div className="toolbar-actions">
          {ttsAvailable && filteredVocab.length > 0 && (
            <button
              type="button"
              className={`btn-commute-audio ${isCommutePlaying ? 'is-playing' : ''}`}
              onClick={handleToggleCommuteAudio}
              aria-pressed={isCommutePlaying}
              title="依序朗讀目前篩選範圍的所有生詞與日文例句，適合通勤盲聽"
            >
              {isCommutePlaying ? <Square size={13} /> : <Headphones size={14} />}
              <span>{isCommutePlaying ? '停止連播' : `通勤連播 (${filteredVocab.length})`}</span>
            </button>
          )}
          {onStartQuiz && filteredVocab.length > 0 && (
            <button
              type="button"
              className="btn-section-quiz"
              onClick={handleQuizFilteredNews}
            >
              <Brain size={14} />
              <span>測驗目前 {filteredVocab.length} 詞</span>
            </button>
          )}
        </div>
      </div>

      <div className="news-grid">
        {filteredArticles.map((article) => (
          <NewsCard
            key={article.id}
            article={article}
            currentDate={currentDate}
            showReadings={showReadings}
            hideMeanings={hideMeanings}
            ttsRate={ttsRate}
            ttsVolume={ttsVolume}
            masteredVocab={masteredVocab}
            onToggleMastered={onToggleMastered}
            onStartQuiz={onStartQuiz}
            onTtsUnavailable={onTtsUnavailable}
          />
        ))}
      </div>
    </section>
  );
}
