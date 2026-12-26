import React from 'react';
import { COLORS, modelColor } from '../../styles/theme';
import {
  CHART_AXIS_TICK,
  CHART_BAR_CURSOR,
  CHART_CATEGORY_TICK,
  CHART_GRID_PROPS,
  CHART_LEGEND_STYLE,
  CHART_LINE_CURSOR,
  CHART_REFERENCE_LINE_COLOR,
  CHART_TOOLTIP_CONTENT_STYLE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_VALUE_STYLE,
  getChartTooltipProps,
} from './chartTokens';

export {
  CHART_AXIS_TICK,
  CHART_BAR_CURSOR,
  CHART_CATEGORY_TICK,
  CHART_GRID_PROPS,
  CHART_LEGEND_STYLE,
  CHART_LINE_CURSOR,
  CHART_REFERENCE_LINE_COLOR,
  CHART_TOOLTIP_CONTENT_STYLE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_VALUE_STYLE,
  getChartTooltipProps,
};

const RECHARTS_DEFAULT_FILLS = new Set(['#808080', '#3182bd', '#000', '#000000']);

function resolveSwatchColor(entry, colorResolver) {
  if (typeof colorResolver === 'function') {
    const resolved = colorResolver(entry);
    if (resolved) return resolved;
  }
  if (entry?.payload?.model) {
    return modelColor(entry.payload.model);
  }
  const c = entry?.color || entry?.stroke || entry?.fill;
  if (c && !RECHARTS_DEFAULT_FILLS.has(String(c).toLowerCase())) {
    return c;
  }
  return COLORS.primary;
}

/**
 * Shared Ocean Teal tooltip content for every Recharts chart.
 * Renders primary-colour title, muted item labels, and bolder primary values.
 */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  formatter,
  colorResolver,
  contentStyle,
  labelStyle,
  itemStyle,
}) {
  if (!active || !Array.isArray(payload) || payload.length === 0) {
    return null;
  }

  const visible = payload.filter((entry) => entry && entry.value != null && entry.type !== 'none');
  if (visible.length === 0) {
    return null;
  }

  const headerText = typeof labelFormatter === 'function'
    ? labelFormatter(label, visible)
    : (label != null ? String(label) : '');

  return (
    <div
      className="sx-chart-tooltip"
      style={{
        ...CHART_TOOLTIP_CONTENT_STYLE,
        ...(contentStyle || {}),
      }}
    >
      {headerText !== '' && (
        <div
          className="sx-chart-tooltip-title"
          style={{
            ...CHART_TOOLTIP_LABEL_STYLE,
            ...(labelStyle || {}),
          }}
        >
          {headerText}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {visible.map((entry, idx) => {
          const itemFormatter = entry.formatter || formatter;
          let formattedValue = entry.value;
          let formattedName = entry.name;
          if (typeof itemFormatter === 'function') {
            const formatted = itemFormatter(entry.value, entry.name, entry, idx, visible);
            if (Array.isArray(formatted)) {
              [formattedValue, formattedName] = formatted;
            } else if (formatted !== undefined) {
              formattedValue = formatted;
            }
          } else if (Array.isArray(entry.value)) {
            formattedValue = `${entry.value[0]} – ${entry.value[1]}`;
          }

          const swatch = resolveSwatchColor(entry, colorResolver);

          return (
            <div
              key={`${entry.dataKey || entry.name || 'item'}-${idx}`}
              className="sx-chart-tooltip-row"
              style={{
                ...CHART_TOOLTIP_ITEM_STYLE,
                ...(itemStyle || {}),
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: swatch,
                    flexShrink: 0,
                  }}
                />
                {formattedName != null && formattedName !== '' && (
                  <span
                    className="sx-chart-tooltip-label"
                    style={{
                      color: CHART_TOOLTIP_ITEM_STYLE.color,
                      fontWeight: CHART_TOOLTIP_ITEM_STYLE.fontWeight,
                    }}
                  >
                    {formattedName}
                  </span>
                )}
              </span>
              <span
                className="sx-chart-tooltip-value"
                style={CHART_TOOLTIP_VALUE_STYLE}
              >
                {formattedValue}
                {entry.unit || ''}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
