import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { attachErrorGuards, assertCleanGuards, setTheme } from './helpers.js';

const SHOT_DIR = path.resolve(process.cwd(), '../docs/screenshots/help-bot-gemini');

test('Ask SmartXSense Gemini Help Bot: cloud privacy notice, mode label (Help/Data), no-key fallback, and screenshots', async ({ page }) => {
  const guards = attachErrorGuards(page);
  let consentConfirmed = false;
  let geminiConfigured = true;
  const capturedChatRequests = [];

  await page.route('**/api/v1/helpbot/status**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          provider: 'gemini',
          configured: geminiConfigured,
          model: 'gemini-3.5-flash-lite',
          consent_confirmed: consentConfirmed,
          notice_text: "This help bot sends summaries (not your raw data) to Google's Gemini API.",
          no_key_message: geminiConfigured ? null : 'Help bot needs a Gemini API key: see docs/HELP_BOT.md',
          docs_indexed: 6,
          modes: ['auto', 'help', 'data'],
          default_mode: 'auto',
          message: geminiConfigured
            ? 'Gemini (gemini-3.5-flash-lite) ready.'
            : 'Help bot needs a Gemini API key: see docs/HELP_BOT.md',
        },
      }),
    });
  });

  await page.route('**/api/v1/helpbot/consent**', async (route) => {
    consentConfirmed = true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          cloud_notice_confirmed: true,
          notice_text: "This help bot sends summaries (not your raw data) to Google's Gemini API.",
        },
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
          suggested_questions: [
            'How do I upload my own CSV and which columns are required?',
            'How accurate was the latest Random Forest retail forecast?',
          ],
          context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
        },
      }),
    });
  });

  await page.route('**/api/v1/helpbot/chat**', async (route) => {
    const body = route.request().postDataJSON();
    capturedChatRequests.push(body);
    const reqMode = body?.mode || 'auto';
    const isHelp = reqMode === 'help' || (reqMode === 'auto' && /csv|upload/i.test(body?.message || ''));

    if (!geminiConfigured) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          code: 200,
          data: {
            reply: 'From README.md (9. Using your own CSV): Date / Timestamp and Demand Target columns are required.',
            mode: isHelp ? 'help' : 'data',
            provider: 'fallback',
            provider_label: 'Deterministic fallback',
            model: null,
            sources: isHelp ? [{ doc: 'README.md', section: '9. Using your own CSV' }] : [],
            fallback_used: true,
            refused: false,
            notice: 'Help bot needs a Gemini API key: see docs/HELP_BOT.md',
            response_time_ms: 0,
            grounding_check: { passed: true, flagged: false, rejected: false, ungrounded_numbers: [] },
            suggested_questions: ['How do I upload my own CSV and which columns are required?'],
            context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: isHelp
          ? {
              reply: 'Open Forecast (Retail or Electricity), upload your CSV, and run Validate to verify the Date and Demand Target columns.',
              mode: 'help',
              provider: 'gemini',
              provider_label: 'Gemini (cloud)',
              model: 'gemini-3.5-flash-lite',
              sources: [{ doc: 'README.md', section: '9. Using your own CSV' }],
              fallback_used: false,
              refused: false,
              notice: null,
              response_time_ms: 140,
              grounding_check: { passed: true, flagged: false, rejected: false, ungrounded_numbers: [] },
              suggested_questions: ['How accurate was the latest Random Forest retail forecast?'],
              context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
            }
          : {
              reply: 'Random Forest scored RMSE 38.89 and MAPE 7.98% on demo_retail.',
              mode: 'data',
              provider: 'gemini',
              provider_label: 'Gemini (cloud)',
              model: 'gemini-3.5-flash-lite',
              sources: [],
              fallback_used: false,
              refused: false,
              notice: null,
              response_time_ms: 185,
              grounding_check: { passed: true, flagged: false, rejected: false, ungrounded_numbers: [] },
              suggested_questions: ['How do I upload my own CSV and which columns are required?'],
              context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
            },
      }),
    });
  });

  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await setTheme(page, 'dark');

  // 1. Open drawer -> one-time cloud notice visible before chat input
  await page.getByRole('button', { name: 'Ask SmartXSense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask SmartXSense Assistant' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('helpbot-cloud-notice')).toContainText(
    "This help bot sends summaries (not your raw data) to Google's Gemini API.",
  );
  await expect(dialog.getByTestId('helpbot-mode-label')).toContainText('Mode: Auto');
  await expect(dialog.getByRole('button', { name: 'Send' })).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOT_DIR, 'chat-cloud-notice-desktop-dark.png') });
  await setTheme(page, 'light');
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(SHOT_DIR, 'chat-cloud-notice-desktop-light.png') });
  await setTheme(page, 'dark');
  await page.waitForTimeout(120);

  // 2. Confirm one-time notice -> input appears, Help & Data modes work
  await dialog.getByRole('button', { name: 'Confirm & Continue' }).click();
  await expect(dialog.getByTestId('helpbot-cloud-notice')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Send' })).toBeVisible();

  await dialog.getByRole('group', { name: 'Chat mode selector' }).getByRole('button', { name: 'Help' }).click();
  await expect(dialog.getByTestId('helpbot-mode-label')).toContainText('Mode: Help');
  await dialog.getByLabel('Ask SmartXSense a question').fill('How do I upload a CSV?');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText(/Sources: README\.md \(9\. Using your own CSV\)/i)).toBeVisible();
  await expect(dialog.getByText(/Gemini \(cloud\)/i).first()).toBeVisible();

  await dialog.getByRole('group', { name: 'Chat mode selector' }).getByRole('button', { name: 'Data' }).click();
  await expect(dialog.getByTestId('helpbot-mode-label')).toContainText('Mode: Data');
  await dialog.getByLabel('Ask SmartXSense a question').fill('What was the RMSE?');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText(/Random Forest scored RMSE 38\.89 and MAPE 7\.98%/i)).toBeVisible();

  expect(capturedChatRequests[0].mode).toBe('help');
  expect(capturedChatRequests[1].mode).toBe('data');
  await page.screenshot({ path: path.join(SHOT_DIR, 'chat-gemini-modes-desktop-dark.png') });

  // 3. Light mode desktop screenshot
  await setTheme(page, 'light');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOT_DIR, 'chat-gemini-modes-desktop-light.png') });

  // 4. Missing key banner & fallback in Phone width (light & dark)
  geminiConfigured = false;
  await dialog.getByRole('button', { name: 'Refresh Help Bot status' }).click();
  await expect(dialog.getByTestId('helpbot-nokey-banner')).toContainText('Help bot needs a Gemini API key: see docs/HELP_BOT.md');
  await dialog.getByRole('group', { name: 'Chat mode selector' }).getByRole('button', { name: 'Help' }).click();
  await dialog.getByLabel('Ask SmartXSense a question').fill('Which columns are required for CSV?');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText(/Deterministic fallback/i).first()).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, 'dark');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOT_DIR, 'chat-nokey-phone-dark.png') });

  await setTheme(page, 'light');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOT_DIR, 'chat-nokey-phone-light.png') });

  assertCleanGuards(guards);
});
