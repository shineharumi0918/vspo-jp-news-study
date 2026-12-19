import { useEffect, useRef, useState } from 'react';
import { Volume2, ExternalLink, Plus, Check, X } from 'lucide-react';
import { isTtsSupported, speakJapanese } from '../utils/tts';

const JP_CHAR_PATTERN = /[\u3040-\u30ff\u4e00-\u9fff]/;

export function SelectionLookup({
  containerRef,
  ttsRate = 1.0,
  ttsVolume = 1.0,
  onAddCustomVocab,
  onTtsUnavailable,
}) {
  const [selectionInfo, setSelectionInfo] = useState(null);
  const [adding, setAdding] = useState(false);
  const [reading, setReading] = useState('');
  const [meaningZh, setMeaningZh] = useState('');
  const [savedToast, setSavedToast] = useState(false);
  const popoverRef = useRef(null);
  const ttsAvailable = isTtsSupported();

  useEffect(() => {
    let timer = null;

    const inspectSelection = () => {
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        return;
      }
      const root = containerRef?.current;
      if (!root) return;
      const anchorNode = sel.anchorNode;
      if (!anchorNode || !root.contains(anchorNode)) return;
      if (popoverRef.current?.contains(anchorNode)) return;

      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (!text || text.length > 40 || !JP_CHAR_PATTERN.test(text)) {
        return;
      }

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;

      const centerX = Math.max(136, Math.min(window.innerWidth - 136, rect.left + rect.width / 2));
      const placeBelow = rect.top < 76;
      const top = placeBelow ? rect.bottom + 10 : rect.top - 10;

      const parentText = String(anchorNode.textContent || '').trim();
      const contextSentence =
        parentText.length > text.length && parentText.length <= 160 ? parentText : '';

      setSelectionInfo({ text, contextSentence, left: centerX, top, placeBelow });
      setAdding(false);
      setReading('');
      setMeaningZh('');
      setSavedToast(false);
    };

    const handlePointerUp = (ev) => {
      if (popoverRef.current?.contains(ev.target)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const sel = window.getSelection?.();
        if (!sel || sel.isCollapsed) {
          setSelectionInfo(null);
          setAdding(false);
          return;
        }
        inspectSelection();
      }, 30);
    };

    document.addEventListener('mouseup', handlePointerUp);
    document.addEventListener('touchend', handlePointerUp);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mouseup', handlePointerUp);
      document.removeEventListener('touchend', handlePointerUp);
    };
  }, [containerRef]);

  // 僅於浮出選字工具時掛載 scroll 與 keydown 監聽，平時捲動零開銷
  useEffect(() => {
    if (!selectionInfo) return undefined;
    const handleKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        setSelectionInfo(null);
        setAdding(false);
      }
    };
    const handleScroll = () => {
      if (!adding) {
        setSelectionInfo(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll);
    };
  }, [selectionInfo, adding]);

  if (!selectionInfo) return null;

  const { text, contextSentence, left, top, placeBelow } = selectionInfo;
  const encoded = encodeURIComponent(text);

  const handleSave = (ev) => {
    ev.preventDefault();
    if (!onAddCustomVocab) return;
    onAddCustomVocab({
      sourceType: 'custom',
      word: text,
      reading: reading.trim(),
      tag: '自訂收錄',
      pos: '自訂',
      meaningZh: meaningZh.trim() || '（待補釋義）',
      exampleJa: contextSentence,
      exampleZh: '',
      usageNote: '透過頁面反白查詞手動收錄',
    });
    setSavedToast(true);
    setAdding(false);
    setTimeout(() => setSelectionInfo(null), 900);
  };

  return (
    <div
      ref={popoverRef}
      className={`selection-popover ${placeBelow ? 'is-below' : ''}`}
      style={{ left, top }}
      role="dialog"
      aria-label="選取日文快速查詞工具"
    >
      <div className="selection-popover-row">
        {ttsAvailable && (
          <button
            type="button"
            className="selection-btn"
            onClick={() =>
              speakJapanese(text, {
                id: 'selection-lookup',
                rate: ttsRate,
                volume: ttsVolume,
                onNoVoice: onTtsUnavailable,
              })
            }
            title="朗讀選取日文"
          >
            <Volume2 size={13} />
            <span>朗讀</span>
          </button>
        )}
        <a
          className="selection-btn"
          href={`https://jisho.org/search/${encoded}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>Jisho</span>
          <ExternalLink size={11} />
        </a>
        <a
          className="selection-btn"
          href={`https://dictionary.goo.ne.jp/srch/all/${encoded}/m0u/`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>Goo辞書</span>
          <ExternalLink size={11} />
        </a>
        {onAddCustomVocab && !savedToast && (
          <button
            type="button"
            className={`selection-btn is-accent ${adding ? 'is-active' : ''}`}
            onClick={() => setAdding((prev) => !prev)}
          >
            <Plus size={13} />
            <span>收錄</span>
          </button>
        )}
        {savedToast && (
          <span className="selection-saved-pill">
            <Check size={12} /> 已收錄
          </span>
        )}
        <button
          type="button"
          className="selection-btn-close"
          onClick={() => {
            setSelectionInfo(null);
            setAdding(false);
          }}
          aria-label="關閉選字工具"
        >
          <X size={13} />
        </button>
      </div>

      {adding && (
        <form className="selection-add-form" onSubmit={handleSave}>
          <div className="selection-add-word jp-text">詞條：{text}</div>
          <div className="selection-add-inputs">
            <input
              type="text"
              placeholder="平假名讀音（選填）"
              value={reading}
              onChange={(e) => setReading(e.target.value)}
            />
            <input
              type="text"
              placeholder="中文意思（選填）"
              value={meaningZh}
              onChange={(e) => setMeaningZh(e.target.value)}
            />
          </div>
          <button type="submit" className="selection-save-submit">
            加入跨日複習本
          </button>
        </form>
      )}
    </div>
  );
}
