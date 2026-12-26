import React from 'react';
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import GlossaryTerm from '../common/GlossaryTerm';
import AiSpotSummary from '../llm/AiSpotSummary';
import {
  CHART_AXIS_TICK,
  CHART_CATEGORY_TICK,
  CHART_GRID_PROPS,
  ChartTooltip,
  getChartTooltipProps,
} from '../charts/chartTheme';
import { formatNumber } from './forecastFormatters';

/**
 * Displays Auto Select winner rationale (computed strictly from validation RMSE)
 * plus a compact ranked validation-RMSE bar chart whenever Auto Select or Compare Models runs.
 */
export default function AutoSelectExplanationCard({
  autoSelectedModel,
  compareData,
  domain = 'retail',
  datasetId = '',
  featuresDir = undefined,
  location = '',
  geoFilters = undefined,
  target = undefined,
}) {
  const ranking = Array.isArray(compareData?.ranking)
    ? [...compareData.ranking].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999))
    : [];
  const winnerKey =
    (autoSelectedModel && autoSelectedModel !== 'n/a' ? autoSelectedModel : null)
    || compareData?.recommended_model
    || ranking[0]?.model
    || null;

  if (!winnerKey || (autoSelectedModel === 'n/a' && ranking.length === 0)) {
    return null;
  }

  const winnerRow = ranking.find((r) => r.model === winnerKey) || ranking[0];
  const runnerUp = ranking.find((r) => r.model !== winnerKey);
  const winnerRmse = winnerRow?.validation_metrics?.rmse;
  const runnerRmse = runnerUp?.validation_metrics?.rmse;

  let rationaleSentence = `SmartXSense compared candidate models strictly on validation RMSE and selected ${winnerKey.replace(/_/g, ' ').toUpperCase()} while keeping held-out test metrics isolated.`;
  if (winnerRmse != null && runnerRmse != null && Number(runnerRmse) > 0) {
    const pctBetter = ((Number(runnerRmse) - Number(winnerRmse)) / Number(runnerRmse)) * 100;
    rationaleSentence = `${winnerKey.replace(/_/g, ' ').toUpperCase()} ranked #1 among ${ranking.length} candidates with validation RMSE ${formatNumber(winnerRmse)} (${pctBetter.toFixed(1)}% lower than runner-up ${runnerUp.model.replace(/_/g, ' ')} at ${formatNumber(runnerRmse)}), leaving the test split untouched for unbiased evaluation.`;
  } else if (winnerRmse != null && ranking.length >= 1) {
    rationaleSentence = `${winnerKey.replace(/_/g, ' ').toUpperCase()} achieved the lowest validation RMSE (${formatNumber(winnerRmse)}) across ${ranking.length} evaluated candidate${ranking.length === 1 ? '' : 's'}, leaving the held-out test split isolated.`;
  }

  return (
    <div
      aria-label="Auto Select explanation"
      style={{
        background: alpha(COLORS.success, '12'),
        border: `1px solid ${alpha(COLORS.success, '44')}`,
        borderRadius: 12,
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span style={{ fontSize: 22, lineHeight: 1.2 }}>🏆</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: COLORS.success, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>
              Auto Select Recommendation:{' '}
              <span style={{ textTransform: 'capitalize' }}>{winnerKey.replace(/_/g, ' ')}</span>
            </span>
            <GlossaryTerm term="RMSE" label="Val RMSE Basis" />
          </div>
          <div style={{ fontSize: 13, color: COLORS.text.primary, marginTop: 4, lineHeight: 1.45 }}>
            {rationaleSentence}
          </div>
        </div>
      </div>

      {ranking.length > 0 && (
        <div style={{ background: COLORS.bg.card, borderRadius: 10, padding: '12px 14px', border: `1px solid ${COLORS.bg.border}` }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 8 }}>
            Ranked Validation RMSE (Lower is Better)
          </div>
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={ranking} margin={{ top: 6, right: 16, left: 6, bottom: 4 }}>
              <CartesianGrid {...CHART_GRID_PROPS} />
              <XAxis
                dataKey="model"
                tick={{ ...CHART_CATEGORY_TICK, fontSize: 10.5 }}
                tickFormatter={(m) => String(m || '').replace(/_/g, ' ').toUpperCase()}
              />
              <YAxis tick={{ ...CHART_AXIS_TICK, fontSize: 10.5 }} />
              <Tooltip
                {...getChartTooltipProps('bar')}
                content={<ChartTooltip />}
                labelFormatter={(m) => String(m || '').replace(/_/g, ' ').toUpperCase()}
                formatter={(val) => [formatNumber(val), 'Val RMSE']}
              />
              <Bar dataKey="validation_metrics.rmse" name="Validation RMSE" radius={[4, 4, 0, 0]} maxBarSize={72}>
                {ranking.map((entry) => (
                  <Cell
                    key={entry.model}
                    fill={modelColor(entry.model)}
                    stroke={entry.model === winnerKey ? COLORS.text.primary : 'none'}
                    strokeWidth={entry.model === winnerKey ? 2 : 0}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      <AiSpotSummary
        spot="compare_winner"
        title="Why Winner Won (Validation Metrics)"
        autoLoad={true}
        params={{
          domain,
          dataset_id: datasetId || undefined,
          features_dir: featuresDir || undefined,
          location: location || undefined,
          geo_filters: geoFilters && Object.keys(geoFilters).length > 0 ? geoFilters : undefined,
          target: target || undefined,
          selection_metric: compareData?.selection_metric || 'rmse',
        }}
        signature={`${domain}:${datasetId || 'demo'}:${location || 'global'}:${winnerKey}:${ranking.map((r) => `${r.model}=${r.validation_metrics?.rmse}`).join('|')}`}
      />
    </div>
  );
}
