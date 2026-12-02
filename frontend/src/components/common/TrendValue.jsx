import { trendMeta } from '../../styles/theme';

/**
 * A number with a direction arrow and colour, so meaning is never carried by
 * colour alone (red/green colour-blind safe). Screen readers get the word.
 *
 * value:           the number to colour/arrow (e.g. a % change)
 * children:        what to display (defaults to the value)
 * higherIsBetter:  false for error metrics where a decrease is good
 */
export default function TrendValue({ value, children, suffix = '', higherIsBetter = true, style }) {
  const meta = trendMeta(value, { higherIsBetter });
  const display =
    children ??
    (typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}${suffix}` : `${value ?? '—'}${suffix}`);
  return (
    <strong
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 3,
        color: meta.color,
        maxWidth: '100%',
        ...style,
      }}
    >
      <span aria-hidden="true">{meta.icon}</span>
      <span>{display}</span>
      <span style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {' '}
        ({meta.label})
      </span>
    </strong>
  );
}
