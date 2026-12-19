import { findHighlightMatches } from '../utils/jpText';

export function HighlightedText({ sentence, word }) {
  if (!word || !sentence) {
    return sentence;
  }

  const segments = findHighlightMatches(sentence, word);
  if (segments.length === 1 && !segments[0].highlight) {
    return sentence;
  }

  return segments.map((seg, idx) =>
    seg.highlight ? (
      <span key={idx} className="vocab-highlight">
        {seg.text}
      </span>
    ) : (
      <span key={idx}>{seg.text}</span>
    )
  );
}
