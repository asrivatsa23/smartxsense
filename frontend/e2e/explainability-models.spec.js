import { test, expect } from '@playwright/test';
import path from 'path';
import {
  attachErrorGuards,
  assertCleanGuards,
  cleanupTestArtifacts,
  ensureDomainHistoryRuns,
  setTheme,
  navigateSidebar,
  SCREENSHOT_DIR,
  SAMPLE_RETAIL_CSV,
} from './helpers.js';

let activeGuards = null;
test.afterEach(async ({ page }) => {
  await cleanupTestArtifacts(page, activeGuards);
  activeGuards = null;
});

test('Explainability Studio (Phase 5): Why Forecast, Grouped SHAP, Local Waterfall + Timestamp, LIME, SHAP vs LIME, Glossary', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'xai');
  await expect(main.getByRole('heading', { name: 'Explainable AI' })).toBeVisible();

  await expect(main.getByLabel('Why this forecast summary')).toBeVisible();

  const shapGlossaryBtn = main.getByRole('button', { name: 'Glossary definition for SHAP' });
  await shapGlossaryBtn.focus();
  await expect(page.getByRole('tooltip')).toContainText('SHapley Additive exPlanations');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);

  await main.getByRole('group', { name: 'Explainability domain' }).getByRole('button', { name: 'Electricity' }).click();
  await expect(main.locator('select[aria-label="Explainability dataset"]')).toContainText(/demo_electricity|Electricity/i);
  await main.getByRole('group', { name: 'Explainability domain' }).getByRole('button', { name: 'Retail' }).click();
  await expect(main.locator('select[aria-label="Explainability dataset"]')).toContainText(/demo_retail|Retail/i);

  await main.getByRole('button', { name: 'Hybrid Ensemble' }).click();
  await expect(main.getByRole('button', { name: 'LIME (Local Sample)' })).toBeDisabled();
  await expect(main.getByRole('button', { name: 'SHAP vs LIME' })).toBeDisabled();

  await main.getByRole('button', { name: 'XGBoost', exact: true }).click();
  await main.getByRole('button', { name: 'SHAP (Global)' }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByText('EXPLANATION SUMMARY')).toBeVisible();
  await expect(main.getByText(/Features Verified:/i)).toBeVisible();
  await expect(main.locator('svg.recharts-surface').first()).toBeVisible();

  await main.getByRole('group', { name: 'Feature grouping toggle' }).getByRole('button', { name: 'Feature Groups' }).click();
  await expect(main.getByLabel('Grouped feature importance panel')).toBeVisible();
  await expect(main.getByLabel('Grouped feature importance panel')).toContainText(/Lags|Rolling \/ EWMA|Price \/ Promo/i);
  await main.getByRole('group', { name: 'Feature grouping toggle' }).getByRole('button', { name: 'Individual Features' }).click();

  await main.getByRole('button', { name: 'Random Forest', exact: true }).click();
  await main.getByRole('button', { name: 'SHAP (Local Waterfall)' }).click();
  await main.getByRole('button', { name: 'Next sample' }).click();
  await expect(main.locator('input[aria-label="Validation sample index"]')).toHaveValue('1');
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByRole('heading', { name: /Local SHAP Waterfall — Sample #1 \(/i })).toBeVisible();
  await expect(main.getByRole('heading', { name: /Electronics · Mumbai/i })).toBeVisible();
  await expect(main.locator('select[aria-label="Validation sample date"]')).toContainText('#1 —');
  await expect(main.locator('select[aria-label="Validation sample date"]')).toContainText('Electronics · Mumbai');
  await expect(main.getByText(/Base Value E\[f\(x\)\]/i)).toBeVisible();
  await expect(main.getByText(/expm1\(Reconstructed\)/i)).toBeVisible();
  await expect(main.getByText(/Sample #1 Prediction/i)).toBeVisible();
  await expect(main.getByLabel('Why this forecast summary')).toContainText(/Pushed higher by/i);

  await main.getByRole('button', { name: 'LIME (Local Sample)' }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByText(/LIME Local Intercept/i)).toBeVisible();

  await main.getByRole('button', { name: 'SHAP vs LIME' }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByRole('heading', { name: /SHAP vs LIME Comparison — Sample #1/i })).toBeVisible();
  await expect(main.getByText(/Top-\d+ Overlap:/i)).toBeVisible();
  await expect(main.getByText(/Rank Corr \(ρ\):/i)).toBeVisible();

  const aiBtn = main.getByRole('button', { name: /AI Narrative/i });
  if ((await aiBtn.count()) > 0 && (await aiBtn.isVisible())) {
    await aiBtn.click();
    await expect(main.getByText(/AI Forecast Explanation/i)).toBeVisible({ timeout: 60_000 });
  } else {
    await expect(main.getByText(/GROQ_API_KEY/i)).toBeVisible();
  }

  assertCleanGuards(guards);
});

test('AI Models catalog: filter pills, Refresh, and Forecast with Random Forest', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'models');
  await expect(main.getByRole('heading', { name: 'AI Models' })).toBeVisible();

  await main.getByRole('button', { name: 'Explainable Only' }).click();
  await main.getByRole('group', { name: 'Filter models by domain' }).getByRole('button', { name: 'Electricity', exact: true }).click();
  await main.getByRole('group', { name: 'Filter models by domain' }).getByRole('button', { name: 'All Domains', exact: true }).click();
  await main.getByRole('button', { name: 'Explainable Only' }).click();
  await main.getByRole('button', { name: /Refresh/i }).click();
  await main.getByRole('button', { name: /Forecast with Random Forest/i }).click();

  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  assertCleanGuards(guards);
});

test('Ask SmartXSense chat drawer & Settings LLM status (mocked Gemini chat + Ollama Settings)', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  let llmOnline = true;
  let helpbotConfigured = true;
  let helpbotConsent = false;

  await page.route('**/api/v1/llm/status**', async (route) => {
    const body = llmOnline
      ? {
          status: 'success',
          code: 200,
          data: {
            provider: 'ollama',
            configured_provider: 'auto',
            model: 'qwen3.5:4b',
            reachable: true,
            ollama_running: true,
            model_installed: true,
            models_installed: ['qwen3.5:4b', 'llama3.2:3b'],
            groq_configured: false,
            ollama_base_url: 'http://localhost:11434',
            timeout_seconds: 120,
            suggested_command: null,
            setup_steps: [],
            spots: [
              { id: 'preprocessing_summary', name: 'Preprocessing Summary', page: 'Forecasting -> Upload & Preprocess', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic count/split template' },
              { id: 'compare_winner', name: 'Why Winner Won', page: 'Forecasting -> Compare Models / Auto Select', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic validation-RMSE comparison' },
              { id: 'history_diff', name: 'Run Comparison Summary', page: 'Forecasting -> History -> Compare Two Runs', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic settings & metric delta summary' },
              { id: 'dashboard_insight', name: 'What Happened Insight', page: 'Overview Dashboard (below KPIs)', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic latest-run & KPI digest' },
              { id: 'xai_explanation', name: 'XAI Local SHAP Narrative', page: 'Explainable AI -> Why This Forecast', endpoint: 'POST /api/v1/explainability/explain', cache: 'Per explanation response', fallback: 'Deterministic top-driver SHAP summary' },
              { id: 'why_this_forecast', name: 'Forecast Driver Summary', page: 'Forecasting -> AI Summary', endpoint: 'POST /api/v1/forecasting/forecast', cache: 'Saved inside forecast artifact', fallback: 'Deterministic driver & metric summary' },
              { id: 'report_executive_summary', name: 'Report Executive Summary', page: 'Reports -> Detail & PDF Export', endpoint: 'POST /api/v1/reports/generate', cache: 'Saved inside report artifact', fallback: 'Deterministic metrics executive summary' },
              { id: 'intervals_summary', name: 'Prediction Intervals Explanation', page: 'Forecasting -> Confidence Band', endpoint: '/api/v1/llm/spot', cache: 'Cached per model, scope & confidence level', fallback: 'Deterministic interval width & test-coverage shortfall summary' },
              { id: 'whatif_summary', name: 'What-If Scenario Explanation', page: 'Forecasting -> What-If Analysis', endpoint: '/api/v1/llm/spot', cache: 'Cached per model, scope & feature overrides', fallback: 'Deterministic scenario delta & driver explanation' },
              { id: 'drift_summary', name: 'Drift Monitoring & Retrain Advice', page: 'Overview Dashboard -> Drift Monitoring', endpoint: '/api/v1/llm/spot', cache: 'Cached per domain, model & drift signature', fallback: 'Deterministic rolling drift, anomaly count & retrain threshold summary' },
              { id: 'chat_assistant', name: 'Ask SmartXSense Chat Drawer', page: 'Global Floating Drawer', endpoint: 'POST /api/v1/llm/chat', cache: 'Per session conversation', fallback: 'Grounded read-only notice when offline' },
            ],
            message: 'Connected to local Ollama (qwen3.5:4b).',
          },
        }
      : {
          status: 'success',
          code: 200,
          data: {
            provider: 'none',
            configured_provider: 'auto',
            model: null,
            reachable: false,
            ollama_running: false,
            model_installed: false,
            models_installed: [],
            groq_configured: false,
            ollama_base_url: 'http://localhost:11434',
            timeout_seconds: 120,
            suggested_command: 'ollama pull qwen3.5:4b',
            setup_steps: [
              '1. Install Ollama from https://ollama.com/download',
              '2. Start server: ollama serve',
              '3. Pull model: ollama pull qwen3.5:4b',
            ],
            spots: [
              { id: 'preprocessing_summary', name: 'Preprocessing Summary', page: 'Forecasting -> Upload & Preprocess', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic count/split template' },
              { id: 'compare_winner', name: 'Why Winner Won', page: 'Forecasting -> Compare Models / Auto Select', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic validation-RMSE comparison' },
              { id: 'history_diff', name: 'Run Comparison Summary', page: 'Forecasting -> History -> Compare Two Runs', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic settings & metric delta summary' },
              { id: 'dashboard_insight', name: 'What Happened Insight', page: 'Overview Dashboard (below KPIs)', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic latest-run & KPI digest' },
            ],
            message: 'Ollama is not running at http://localhost:11434.',
          },
        };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await page.route('**/api/v1/helpbot/status**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          provider: 'gemini',
          configured: helpbotConfigured,
          model: 'gemini-3.5-flash-lite',
          consent_confirmed: helpbotConsent,
          notice_text: "This help bot sends summaries (not your raw data) to Google's Gemini API.",
          no_key_message: helpbotConfigured ? null : 'Help bot needs a Gemini API key: see docs/HELP_BOT.md',
          docs_indexed: 6,
          modes: ['auto', 'help', 'data'],
          default_mode: 'auto',
          message: helpbotConfigured ? 'Gemini (gemini-3.5-flash-lite) ready.' : 'Help bot needs a Gemini API key: see docs/HELP_BOT.md',
        },
      }),
    });
  });

  await page.route('**/api/v1/helpbot/consent**', async (route) => {
    helpbotConsent = true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: { cloud_notice_confirmed: true },
      }),
    });
  });

  await page.route('**/api/v1/helpbot/suggestions**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          suggested_questions: ['How accurate was the latest Random Forest retail forecast?'],
          context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
        },
      }),
    });
  });

  await page.route('**/api/v1/helpbot/chat**', async (route) => {
    await new Promise((r) => setTimeout(r, 250));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          reply: 'Random Forest scored RMSE 38.89 and MAPE 7.98% on the retail dataset.',
          mode: 'data',
          provider: helpbotConfigured ? 'gemini' : 'fallback',
          provider_label: helpbotConfigured ? 'Gemini (cloud)' : 'Deterministic fallback',
          model: 'gemini-3.5-flash-lite',
          sources: [],
          fallback_used: !helpbotConfigured,
          response_time_ms: 210,
          grounding_check: { passed: true, flagged: false, rejected: false, ungrounded_numbers: [] },
          suggested_questions: ['How accurate was the latest Random Forest retail forecast?'],
          context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
        },
      }),
    });
  });

  await page.route('**/api/v1/llm/test', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          provider: 'ollama',
          model: 'qwen3.5:4b',
          reachable: true,
          ollama_running: true,
          model_installed: true,
          models_installed: ['qwen3.5:4b', 'llama3.2:3b'],
          sample_reply: 'OK',
          response_time_ms: 145,
          message: 'Successfully verified ollama (qwen3.5:4b) in 145 ms.',
        },
      }),
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?page=settings');

  const main = page.getByRole('main');
  await expect(main.getByLabel('LLM provider settings')).toBeVisible();
  await expect(main.getByLabel('LLM provider settings')).toContainText('qwen3.5:4b');
  await expect(main.getByLabel('Ollama model')).toContainText('qwen3.5:4b');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('Connected LLM Spots (11)');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('Preprocessing Summary');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('Prediction Intervals Explanation');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('What-If Scenario Explanation');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('Drift Monitoring & Retrain Advice');
  await main.getByRole('button', { name: 'Test connection' }).click();
  await expect(main.getByLabel('LLM provider settings').getByRole('status')).toContainText(/Successfully verified ollama \(qwen3\.5:4b\)/i);

  await page.getByRole('button', { name: 'Ask SmartXSense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask SmartXSense Assistant' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('helpbot-cloud-notice')).toContainText("This help bot sends summaries (not your raw data) to Google's Gemini API.");
  await dialog.getByRole('button', { name: 'Confirm & Continue' }).click();
  await expect(dialog.getByTestId('helpbot-mode-label')).toContainText('Mode:');
  await dialog.getByLabel('Ask SmartXSense a question').fill('What was the RMSE?');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText(/Thinking\.\.\./i).first()).toBeVisible();
  await expect(dialog.getByText(/Random Forest scored RMSE 38\.89 and MAPE 7\.98%/i)).toBeVisible();
  await expect(dialog.getByText(/Gemini \(cloud\)/i).first()).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chat-desktop-dark.png') });

  await dialog.getByRole('button', { name: 'Clear chat' }).click();
  await expect(dialog.getByText('Suggested Questions')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close Ask SmartXSense' }).click();

  llmOnline = false;
  helpbotConfigured = false;
  await main.getByRole('button', { name: /Refresh/i }).click();
  await expect(main.getByLabel('LLM provider settings')).toContainText(/Offline \/ Unavailable/i);
  await expect(main.getByText('Local Ollama Setup Steps')).toBeVisible();

  await page.getByRole('button', { name: 'Ask SmartXSense' }).click();
  await expect(dialog.getByTestId('helpbot-nokey-banner')).toContainText('Help bot needs a Gemini API key: see docs/HELP_BOT.md');
  await expect(dialog.getByRole('button', { name: 'Send' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, 'light');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chat-offline-phone-light.png') });

  assertCleanGuards(guards);
});

test('Phase 5C grounded LLM spots (Dashboard, Preprocess, Compare Winner, History Diff + Scope & Regenerate)', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await ensureDomainHistoryRuns(page.request, guards, ['retail']);
  const spotCalls = [];

  await page.route('**/api/v1/llm/spot', async (route) => {
    const reqBody = JSON.parse(route.request().postData() || '{}');
    spotCalls.push(reqBody);
    await new Promise((r) => setTimeout(r, 80));
    const texts = {
      dashboard_insight: 'What happened: the latest random_forest run delivered RMSE 38.89 and MAPE 7.98% across retail test runs.',
      preprocessing_summary: 'Row chain: 731 raw rows -> 731 after cleaning -> 0 warm-up rows dropped -> 731 modelling rows with no imputation.',
      compare_winner: 'Random Forest won strictly on validation RMSE (34.12 vs runner-up 37.80), leaving test split untouched.',
      history_diff: 'Comparing Random Forest vs XGBoost: XGBoost changed validation selection and shifted RMSE cleanly.',
      intervals_summary: 'The 90% conformal interval spans width 42.10 (+/-21.05), indicating expected demand uncertainty on Agra.',
      whatif_summary: 'When promo is adjusted to 1, the model test output shifts from 420.00 to 448.50 (+6.79%) across evaluated rows.',
      drift_summary: 'Error metrics remain stable across evaluated runs (rolling drift +1.8% vs baseline with 0 anomalies; no retrain needed).',
    };
    const scopes = {
      dashboard_insight: 'demo_retail · all stores/series · test_evaluation split',
      preprocessing_summary: 'retail_demo_synthetic.csv · all stores/series · full preprocessing pipeline',
      compare_winner: 'demo_retail · Agra · validation split',
      history_diff: 'retail (demo_retail, test_evaluation) vs retail (demo_retail, test_evaluation)',
      intervals_summary: 'demo_retail · Agra · validation-calibrated, test-measured split',
      whatif_summary: 'demo_retail · Agra · test scenario split',
      drift_summary: 'all domains · all models · rolling history',
    };
    const regenTag = reqBody.force_regenerate ? ' (Regenerated)' : '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          spot: reqBody.spot,
          scope: scopes[reqBody.spot] || 'retail · global',
          text: `${texts[reqBody.spot] || 'Grounded summary'}${regenTag}`,
          ai_written: true,
          provider: 'ollama',
          model: 'qwen3.5:4b',
          fallback_used: false,
          fallback_reason: null,
          cached: !reqBody.force_regenerate,
          response_time_ms: 95,
          grounding_check: { passed: true, flagged: false, checked_count: 2, ungrounded_numbers: [] },
          claim_check: { passed: true, flagged: false, violations: [] },
          context_key: 'e2e_mock_ctx',
        },
      }),
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'dashboard');

  const dashSpot = main.locator('[data-llm-spot="dashboard_insight"]');
  await expect(dashSpot).toBeVisible();
  await expect(dashSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(dashSpot).toContainText('RMSE 38.89');
  await expect(dashSpot.getByTestId('spot-scope-caption')).toContainText('Scope: demo_retail');
  await dashSpot.getByRole('button', { name: /Regenerate/i }).click();
  await expect(dashSpot).toContainText('(Regenerated)');

  await navigateSidebar(page, 'retail');
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  await main.locator('input[aria-label="Upload dataset file"]').setInputFiles(SAMPLE_RETAIL_CSV);
  await main.locator('select[aria-label="Upload domain"]').selectOption('retail');
  await main.getByRole('button', { name: '1. Upload' }).click();
  await expect(main.getByText(/Uploaded retail_demo_synthetic\.csv/i).first()).toBeVisible();
  await main.getByRole('button', { name: '2. Validate' }).click();
  await expect(main.getByText(/validation: passed/i)).toBeVisible();
  await main.getByRole('button', { name: '3. Preprocess' }).click();
  await expect(main.getByLabel('What preprocessing did')).toBeVisible();

  const prepSpot = main.locator('[data-llm-spot="preprocessing_summary"]');
  await expect(prepSpot).toBeVisible();
  await prepSpot.getByRole('button', { name: 'Summarize preprocessing' }).click();
  await expect(prepSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(prepSpot).toContainText('731 modelling rows');
  await expect(prepSpot.getByTestId('spot-scope-caption')).toContainText('Scope: retail_demo_synthetic.csv');
  await prepSpot.getByRole('button', { name: 'Regenerate Preprocessing Summary' }).click();
  await expect(prepSpot).toContainText('(Regenerated)');

  await main.getByRole('button', { name: /Compare Models/i }).click();
  const cmpSpot = main.locator('[data-llm-spot="compare_winner"]');
  await expect(cmpSpot).toBeVisible({ timeout: 45_000 });
  await expect(cmpSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(cmpSpot).toContainText('validation RMSE');
  await expect(cmpSpot.getByTestId('spot-scope-caption')).toContainText('Scope: demo_retail · Agra · validation split');
  await cmpSpot.getByRole('button', { name: 'Regenerate Why Winner Won (Validation Metrics)' }).click();
  await expect(cmpSpot).toContainText('(Regenerated)');

  await main.locator('button[data-model-pill="xgboost"]').click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  const selectRunBtns = main.getByRole('button', { name: /^Select run .* for comparison$/ });
  expect(await selectRunBtns.count()).toBeGreaterThanOrEqual(2);
  await selectRunBtns.nth(0).click();
  await selectRunBtns.nth(1).click();
  await main.getByRole('button', { name: /Compare Two Runs \(2\/2\)/i }).click();

  const histSpot = main.locator('[data-llm-spot="history_diff"]');
  await expect(histSpot).toBeVisible();
  await expect(histSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(histSpot).toContainText('Comparing Random Forest vs XGBoost');
  await expect(histSpot.getByTestId('spot-scope-caption')).toContainText('Scope: retail');
  await histSpot.getByRole('button', { name: 'Regenerate Run Comparison Summary' }).click();
  await expect(histSpot).toContainText('(Regenerated)');

  // 5. Phase 6: 80% PI + Explain Intervals, What-If retrospective check (on uploaded retail_demo_synthetic val=109 >= 20),
  // then switch to Demo Dataset -> Agra (<20 val residuals -> Not enough calibration data) & ARIMA plain multi-store message.
  await main.getByRole('group', { name: 'Prediction interval level' }).getByRole('button', { name: '80% PI' }).click();
  await expect(main.getByText(/80% Target · Validation-Calibrated/i)).toBeVisible({ timeout: 45_000 });
  const piSpot = main.locator('[data-llm-spot="intervals_summary"]');
  await expect(piSpot.getByRole('button', { name: 'Explain Intervals' })).toBeEnabled({ timeout: 15_000 });
  await piSpot.getByRole('button', { name: 'Explain Intervals' }).click();
  await expect(piSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(piSpot.getByTestId('spot-scope-caption')).toContainText('Scope: demo_retail');
  await piSpot.getByRole('button', { name: 'Regenerate Prediction Intervals Explanation' }).click();
  await expect(piSpot).toContainText('(Regenerated)');

  const whatIfCard = main.getByLabel('What-If scenario analysis');
  await expect(whatIfCard).toBeVisible();
  await expect(whatIfCard.getByText('Recomputed by Fitted Model')).toBeVisible();
  await expect(whatIfCard.getByText(/retrospective sensitivity check on the held-out test period/i)).toBeVisible();
  await expect(whatIfCard.getByTestId('whatif-scope-caption')).toContainText(/Scope:/i);
  const wfRunBtn = whatIfCard.getByRole('button', { name: '▶ Run What-If Scenario' });
  await expect(wfRunBtn).toBeEnabled({ timeout: 45_000 });
  await wfRunBtn.click();
  await expect(whatIfCard.getByRole('button', { name: 'Reset' })).toBeEnabled({ timeout: 45_000 });
  await expect(wfRunBtn).toBeEnabled({ timeout: 15_000 });
  await expect(whatIfCard.getByText('Mean Difference')).toBeVisible();
  const wfSpot = whatIfCard.locator('[data-llm-spot="whatif_summary"]');
  await expect(wfSpot.getByRole('button', { name: 'Explain What-If' })).toBeEnabled({ timeout: 15_000 });
  await wfSpot.getByRole('button', { name: 'Explain What-If' }).click();
  await expect(wfSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(wfSpot.getByTestId('spot-scope-caption')).toContainText('Scope: demo_retail');
  await wfSpot.getByRole('button', { name: 'Regenerate What-If Scenario Explanation' }).click();
  await expect(wfSpot).toContainText('(Regenerated)');

  // Switch back to Demo Dataset -> Agra (<20 calibration samples) must hide bands & say "Not enough calibration data"
  await main.getByRole('button', { name: 'Use Demo Dataset' }).click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  const geoSelect = main.locator('select[aria-label="Specific geographic location"]');
  await expect(geoSelect).toBeVisible({ timeout: 25_000 });
  if ((await geoSelect.inputValue()) !== 'Agra') {
    await geoSelect.selectOption('Agra');
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  }
  await expect(main.getByLabel('Conformal prediction intervals notice')).toContainText(/Not enough calibration data/i, { timeout: 45_000 });

  // Reset geography to All Geographies and run RF (twice quickly to guarantee >= 3 comparable RF All-Geographies runs in clean CI history),
  // then test ARIMA pill -> plain English message without [INTERLEAVED_PANEL]
  await main.getByRole('button', { name: /Reset to All Geographies/i }).click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  await main.locator('button[data-model-pill="random_forest"]').click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  await main.getByRole('button', { name: '⚡ Run Forecast' }).first().click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  await main.locator('button[data-model-pill="arima"]').click();
  await expect(main.getByText(/multi-store data|interleaved multi-entity panel/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(main).not.toContainText('[INTERLEAVED_PANEL]');

  // Navigate back to Dashboard after evaluated runs exist to verify Phase 7 Drift Monitoring & drift_summary spot
  await navigateSidebar(page, 'dashboard');
  const driftCard = main.getByLabel('Drift monitoring panel');
  await expect(driftCard).toBeVisible();
  await expect(driftCard.getByTestId('drift-group-caption')).toContainText('demo_retail');
  const driftSpot = driftCard.locator('[data-llm-spot="drift_summary"]');
  await expect(driftSpot).toBeVisible({ timeout: 25_000 });
  await expect(driftSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(driftSpot.getByTestId('spot-scope-caption')).toContainText('Scope:');
  await driftSpot.getByRole('button', { name: 'Regenerate Drift & Retrain Advisory' }).click();
  await expect(driftSpot).toContainText('(Regenerated)');

  const regenCalls = spotCalls.filter((c) => c.force_regenerate === true);
  expect(regenCalls.map((c) => c.spot).sort()).toEqual([
    'compare_winner',
    'dashboard_insight',
    'drift_summary',
    'history_diff',
    'intervals_summary',
    'preprocessing_summary',
    'whatif_summary',
  ]);

  assertCleanGuards(guards);
});
