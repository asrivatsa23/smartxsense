import { COLORS, FONT, SHADOW } from '../../styles/theme.js';

/**
 * Translucent Ocean Teal cursor wash for BarCharts (--chart-bar-cursor:
 * 10% primary in dark mode, 8% primary in light mode). Replaces Recharts' #ccc block.
 */
export const CHART_BAR_CURSOR = {
  fill: 'var(--chart-bar-cursor)',
  stroke: 'none',
  radius: 4,
};

/**
 * Subtle dashed vertical crosshair for Line / Composed / Area charts.
 */
export const CHART_LINE_CURSOR = {
  stroke: 'var(--chart-line-cursor)',
  strokeWidth: 1,
  strokeDasharray: '4 4',
};

export const CHART_TOOLTIP_CONTENT_STYLE = {
  backgroundColor: COLORS.bg.card,
  border: `1px solid ${COLORS.bg.border}`,
  borderRadius: 10,
  boxShadow: SHADOW.elev,
  color: COLORS.text.primary,
  fontFamily: FONT.sans,
  fontSize: 12,
  padding: '9px 12px',
  pointerEvents: 'none',
  maxWidth: 320,
};

export const CHART_TOOLTIP_LABEL_STYLE = {
  color: COLORS.text.primary,
  fontWeight: 700,
  fontSize: 12.5,
  margin: '0 0 6px 0',
  lineHeight: 1.3,
  whiteSpace: 'normal',
};

export const CHART_TOOLTIP_ITEM_STYLE = {
  color: COLORS.text.muted,
  fontSize: 12,
  fontWeight: 500,
  padding: '2px 0',
  lineHeight: 1.35,
};

export const CHART_TOOLTIP_VALUE_STYLE = {
  color: COLORS.text.primary,
  fontWeight: 700,
  fontFamily: FONT.mono,
  whiteSpace: 'nowrap',
  flexShrink: 0,
};

export const CHART_GRID_PROPS = {
  strokeDasharray: '3 3',
  stroke: COLORS.bg.border,
  strokeOpacity: 0.75,
};

export const CHART_AXIS_TICK = {
  fill: COLORS.text.muted,
  fontSize: 11,
};

export const CHART_CATEGORY_TICK = {
  fill: COLORS.text.primary,
  fontSize: 11,
};

export const CHART_LEGEND_STYLE = {
  fontSize: 12,
  color: COLORS.text.secondary,
  paddingTop: 8,
};

export const CHART_REFERENCE_LINE_COLOR = 'var(--control-border)';

/**
 * Shared Tooltip props (`cursor`, explicit `contentStyle`/`labelStyle`/`itemStyle`,
 * z-index above chart SVGs, and smart above/beside placement).
 */
export function getChartTooltipProps(variant = 'line', overrides = {}) {
  const isBar = variant === 'bar' || variant === 'bar-horizontal';
  return {
    cursor: isBar ? CHART_BAR_CURSOR : CHART_LINE_CURSOR,
    contentStyle: CHART_TOOLTIP_CONTENT_STYLE,
    labelStyle: CHART_TOOLTIP_LABEL_STYLE,
    itemStyle: CHART_TOOLTIP_ITEM_STYLE,
    wrapperStyle: { zIndex: 40, pointerEvents: 'none' },
    offset: 14,
    reverseDirection: { x: false, y: true },
    allowEscapeViewBox: { x: false, y: false },
    ...(variant === 'bar' ? { position: { y: 2 } } : {}),
    ...overrides,
  };
}
