import { findHighlightMatches, findRubyHighlightSegments } from '../utils/jpText';

function renderRubyUnit(seg, key, showReadings) {
  if (seg.type === 'ruby') {
    if (!showReadings) return <span key={key}>{seg.base}</span>;
    return (
      <ruby key={key} className="jp-ruby">
        {seg.base}
        <rt>{seg.reading}</rt>
      </ruby>
    );
  }
  return <span key={key}>{seg.value}</span>;
}

export function HighlightedText({
  sentence,
  word,
  wordReading = '',
  rubyText = '',
  showReadings = true,
}) {
  if (rubyText && rubyText.includes('[')) {
    const segments = findRubyHighlightSegments(rubyText, word, wordReading);
    if (segments.length > 0) {
      const groups = [];
      for (const seg of segments) {
        const prev = groups[groups.length - 1];
        if (prev && prev.highlight === seg.highlight) {
          prev.items.push(seg);
        } else {
          groups.push({ highlight: seg.highlight, items: [seg] });
        }
      }

      return groups.map((group, gIdx) =>
        group.highlight ? (
          <span key={gIdx} className="vocab-highlight">
            {group.items.map((seg, i) => renderRubyUnit(seg, `${gIdx}-${i}`, showReadings))}
          </span>
        ) : (
          <span key={gIdx}>
            {group.items.map((seg, i) => renderRubyUnit(seg, `${gIdx}-${i}`, showReadings))}
          </span>
        )
      );
    }
  }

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
