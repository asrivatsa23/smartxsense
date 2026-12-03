import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWhyForecastSummary,
  classifyFeatureGroup,
  computeShapLimeAgreement,
  deriveConfidenceFromValidation,
  extractLimeBaseFeature,
  groupFeatureAttributions,
} from './explainabilityAnalytics.js';

describe('explainabilityAnalytics helpers', () => {
  it('classifies features into canonical forecasting groups and sums abs SHAP per group', () => {
    assert.equal(classifyFeatureGroup('lag_7').id, 'lags');
    assert.equal(classifyFeatureGroup('ewma_3').id, 'rolling_ewma');
    assert.equal(classifyFeatureGroup('day_of_week').id, 'calendar');
    assert.equal(classifyFeatureGroup('festival_flag').id, 'holidays');
    assert.equal(classifyFeatureGroup('promo').id, 'price_promo');
    assert.equal(classifyFeatureGroup('city').id, 'other');

    const grouped = groupFeatureAttributions([
      { rawFeature: 'lag_1', feature: 'Lag 1', value: 0.25 },
      { rawFeature: 'lag_7', feature: 'Lag 7', value: -0.15 },
      { rawFeature: 'promo', feature: 'Promo', value: 0.1 },
    ]);
    assert.equal(grouped[0].groupId, 'lags');
    assert.equal(grouped[0].importance, 0.4);
    assert.equal(grouped[0].featureCount, 2);
    assert.equal(grouped[1].groupId, 'price_promo');
    assert.equal(grouped[1].importance, 0.1);
  });

  it('extracts LIME base features and computes overlap + rank correlation cleanly', () => {
    const known = ['ewma_3', 'lag_1', 'promo', 'category'];
    assert.equal(extractLimeBaseFeature('600.00 < ewma_3 <= 700.00', known), 'ewma_3');
    assert.equal(extractLimeBaseFeature('category=Electronics <= 0.00', known), 'category');

    const shap = [
      { rawFeature: 'ewma_3', feature: 'Ewma 3', value: 0.4 },
      { rawFeature: 'lag_1', feature: 'Lag 1', value: 0.3 },
      { rawFeature: 'promo', feature: 'Promo', value: 0.2 },
      { rawFeature: 'category', feature: 'Category', value: -0.1 },
    ];
    const lime = [
      { rawFeature: '600 < ewma_3 <= 700', feature: '600 < ewma_3 <= 700', value: 40 },
      { rawFeature: 'lag_1 > 500', feature: 'lag_1 > 500', value: 30 },
      { rawFeature: 'promo > 0', feature: 'promo > 0', value: 20 },
      { rawFeature: 'category=Electronics <= 0', feature: 'category=Electronics <= 0', value: -10 },
    ];
    const agree = computeShapLimeAgreement(shap, lime, known, 3);
    assert.equal(agree.overlapCount, 3);
    assert.equal(agree.overlapPct, 100);
    assert.equal(agree.rankCorrelation, 1);
    assert.equal(agree.signAgreementPct, 100);
  });

  it('builds deterministic Why this forecast template for local up/down drivers', () => {
    const why = buildWhyForecastSummary({
      isLocal: true,
      model: 'random_forest',
      sampleIndex: 1,
      sampleTimestamp: '2024-05-13',
      targetTransform: 'log1p',
      attributions: [
        { feature: 'Ewma 3', value: 0.12 },
        { feature: 'Promo', value: 0.08 },
        { feature: 'Rolling Mean 28', value: -0.02 },
      ],
    });
    assert.equal(why.upDrivers.length, 2);
    assert.equal(why.downDrivers.length, 1);
    assert.ok(why.text.includes('Ewma 3 (+0.1200)'));
    assert.ok(why.text.includes('Rolling Mean 28 (-0.0200)'));
    assert.ok(why.text.includes('log1p'));
  });

  it('derives High/Medium/Low confidence strictly from validation error and never invents missing ones', () => {
    assert.equal(deriveConfidenceFromValidation(null).level, 'Unavailable');
    assert.equal(deriveConfidenceFromValidation({ rmse: 15 }).level, 'Unavailable');
    assert.equal(deriveConfidenceFromValidation({ wape: 0.05, r2: 0.9 }).level, 'High');
    assert.equal(deriveConfidenceFromValidation({ mape: 0.16, r2: 0.5 }).level, 'Medium');
    assert.equal(deriveConfidenceFromValidation({ mape: 0.4, r2: 0.6 }).level, 'Low');
  });
});
