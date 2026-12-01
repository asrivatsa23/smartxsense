import { trendMeta } from '../../styles/theme';

/**
 * A number with a direction arrow and colour, so meaning is never carried by
 * colour alone (red/green colour-blind safe). Screen readers get the word.
 *
 * value:           the number to colour/arrow (e.g. a % change)
 * children:        what to display (defaults to the value)
 * higherIsBetter:  false for error metrics where a decrease is good
 */
export default function TrendValue({ value, children, higherIsBetter = true, style }) {
  const meta = trendMeta(value, { higherIsBetter });
  return (
    <strong style={{ color: meta.color, whiteSpace: 'nowrap', ...style }}>
      <span aria-hidden="true">{meta.icon} </span>
      {children ?? value}
      <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {' '}
        ({meta.label})
      </span>
    </strong>
  );
}
