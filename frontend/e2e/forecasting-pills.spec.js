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

  // Verify 5-step progress strip was removed on both Retail & Electricity
  await expect(retailPanel.getByLabel('Forecasting workflow progress')).toHaveCount(0);
  await expect(retailPanel.locator('.sx-stepper')).toHaveCount(0);
  await expect(elecPanel.getByLabel('Forecasting workflow progress')).toHaveCount(0);
  await expect(elecPanel.locator('.sx-stepper')).toHaveCount(0);

  // Verify section vertical order on both Retail & Electricity:
  // (model controls + Run Forecast) -> Forecast results -> Model comparison section
  for (const [panelName, panel, tabName] of [
    ['Retail', retailPanel, 'Retail'],
    ['Electricity', elecPanel, 'Electricity'],
  ]) {
    await main.getByRole('tab', { name: tabName }).click();
    const ctrlBox = await panel.locator('[data-forecast-section="model-controls"]').boundingBox();
    const resBox = await panel.locator('[data-forecast-section="results"]').boundingBox();
    const cmpBox = await panel.locator('[data-forecast-section="comparison"]').boundingBox();
    expect(ctrlBox && resBox && cmpBox, `${panelName} sections bounding boxes missing`).toBeTruthy();
    expect(ctrlBox.y, `${panelName}: model controls should be above results`).toBeLessThan(resBox.y);
    expect(resBox.y, `${panelName}: results should be above comparison`).toBeLessThan(cmpBox.y);
  }

  assertCleanGuards(guards);
});

test('Forecast layout before comparison shows empty state, then Auto Select populates moved comparison below results for Retail and Electricity', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });

  for (const dom of ['retail', 'electricity']) {
    await page.goto(`/?page=forecast&domain=${dom}&model=random_forest`);
    const main = page.getByRole('main');
    const panel = main.locator(`#domain-tabpanel-${dom}`);
    await expect(panel.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

    // Comparison section sits below results and displays the empty state before Compare / Auto Select runs
    const emptyBox = panel.getByTestId('model-comparison-empty');
    await expect(emptyBox).toBeVisible();
    await expect(emptyBox).toContainText('Run a forecast to see how the models compare');

    // Run Auto Select -> triggers comparison underneath, keeps it below forecast results
    await panel.locator('button[data-model-pill="auto_select"]').click();
    await expect(panel.getByLabel('Auto Select explanation')).toBeVisible({ timeout: 90_000 });
    await expect(panel.locator('[data-forecast-section="comparison"] .recharts-bar-rectangle').first()).toBeVisible({ timeout: 60_000 });

    const ctrlBox = await panel.locator('[data-forecast-section="model-controls"]').boundingBox();
    const resBox = await panel.locator('[data-forecast-section="results"]').boundingBox();
    const cmpBox = await panel.locator('[data-forecast-section="comparison"]').boundingBox();
    expect(ctrlBox.y).toBeLessThan(resBox.y);
    expect(resBox.y).toBeLessThan(cmpBox.y);
  }

  assertCleanGuards(guards);
});
