import { test, expect } from '@playwright/test';
import { attachErrorGuards, assertCleanGuards, cleanupTestArtifacts, navigateSidebar } from './helpers.js';

let activeGuards = null;
test.afterEach(async ({ page }) => {
  await cleanupTestArtifacts(page, activeGuards);
  activeGuards = null;
});

test('Forecasting Model Pills (all 11 on Retail + Trend XGBoost on Electricity + Stepper)', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'forecast');
  await main.getByRole('tab', { name: 'Retail' }).click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  const allModelPills = [
    'auto_select',
    'random_forest',
    'xgboost',
    'trend_xgboost',
    'hybrid',
    'arima',
    'sarima',
    'lstm',
    'cnn_lstm',
    'naive',
    'seasonal_naive',
  ];

  const retailPanel = main.locator('#domain-tabpanel-retail');
  for (const modelKey of allModelPills) {
    await retailPanel.locator(`button[data-model-pill="${modelKey}"]`).click();
    await expect(retailPanel.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });
    const hasChart = (await retailPanel.locator('svg.recharts-surface').count()) > 0;
    const hasInlineNotice = (await retailPanel.getByText(/N\/A —|not applicable|No Applicable Forecasting Model|⚠/i).count()) > 0;
    expect(hasChart || hasInlineNotice, `Model pill ${modelKey} produced neither chart nor inline message`).toBe(true);
  }

  await main.getByRole('tab', { name: 'Electricity' }).click();
  const elecPanel = main.locator('#domain-tabpanel-electricity');
  await expect(elecPanel.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  await elecPanel.locator('button[data-model-pill="trend_xgboost"]').click();
  await expect(elecPanel.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });
  await expect(elecPanel.locator('svg.recharts-surface').first()).toBeVisible();

  const progressStrip = elecPanel.getByLabel('Forecasting workflow progress');
  await expect(progressStrip).toBeVisible();
  await expect(progressStrip.locator('button')).toHaveCount(0);
  await expect(progressStrip.locator('[tabindex]')).toHaveCount(0);
  for (const stepName of ['Upload', 'Validate', 'Choose model', 'Forecast', 'Explain']) {
    await expect(progressStrip.getByText(stepName, { exact: true })).toBeVisible();
  }

  assertCleanGuards(guards);
});
