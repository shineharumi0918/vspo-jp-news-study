import { parseRubySegments } from '../utils/jpText';

export function RubyText({ text, showReadings = true }) {
  const segments = parseRubySegments(text);
  if (segments.length === 0) return text || null;

  return segments.map((seg, idx) => {
    if (seg.type === 'ruby') {
      if (!showReadings) {
        return <span key={idx}>{seg.base}</span>;
      }
      return (
        <ruby key={idx} className="jp-ruby">
          {seg.base}
          <rt>{seg.reading}</rt>
        </ruby>
      );
    }
    return <span key={idx}>{seg.value}</span>;
  });
}
