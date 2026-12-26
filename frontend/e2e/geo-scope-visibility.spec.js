import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { attachErrorGuards, assertCleanGuards, cleanupTestArtifacts, navigateSidebar } from './helpers.js';

let activeGuards = null;
const tempFiles = [];

function writeTempCsv(filename, rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartxsense-geo-'));
  const filePath = path.join(dir, filename);
  fs.writeFileSync(filePath, rows.join('\n'), 'utf-8');
  tempFiles.push(dir);
  return filePath;
}

function makeUserRetailCsv() {
  const lines = ['Date,Sales,Qty_Sold,Cogs,Stores_Selling,Products_Sold,Month,DayOfWeek,IsWeekend'];
  const start = new Date('2025-01-01T00:00:00Z');
  for (let i = 0; i < 326; i++) {
    const dt = new Date(start.getTime() + i * 86400_000);
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const dow = dt.getUTCDay();
    const isWknd = dow === 0 || dow === 6 ? 1 : 0;
    const sales = (1100 + Math.sin(i / 7) * 180 + (i % 13) * 12).toFixed(2);
    const qty = Math.round(Number(sales) / 22);
    const cogs = (Number(sales) * 0.62).toFixed(2);
    const stores = 10 + (i % 9);
    const prods = 45 + (i % 30);
    lines.push(`${yyyy}-${mm}-${dd},${sales},${qty},${cogs},${stores},${prods},${dt.getUTCMonth() + 1},${dow},${isWknd}`);
  }
  return writeTempCsv('retail_daily_no_geo.csv', lines);
}

function makeElectricityNoGeoCsv() {
  const lines = ['timestamp,demand_mw,temperature_c'];
  const start = new Date('2025-01-01T00:00:00Z');
  for (let i = 0; i < 72; i++) {
    const dt = new Date(start.getTime() + i * 3600_000);
    const ts = dt.toISOString().slice(0, 19).replace('T', ' ');
    const demand = (4100 + Math.sin(i / 6) * 320 + (i % 5) * 20).toFixed(1);
    const temp = (22 + Math.cos(i / 12) * 4).toFixed(1);
    lines.push(`${ts},${demand},${temp}`);
  }
  return writeTempCsv('electricity_no_geo.csv', lines);
}

function makeWideStateCsv() {
  const lines = ['Date,Delhi,Punjab,Gujarat'];
  const start = new Date('2025-01-01T00:00:00Z');
  for (let i = 0; i < 45; i++) {
    const dt = new Date(start.getTime() + i * 86400_000).toISOString().slice(0, 10);
    const d = (2800 + i * 15).toFixed(1);
    const p = (3400 + i * 12).toFixed(1);
    const g = (4200 + i * 18).toFixed(1);
    lines.push(`${dt},${d},${p},${g}`);
  }
  return writeTempCsv('wide_states_elec.csv', lines);
}

function makeCityRetailCsv() {
  const lines = ['Date,City,Sales'];
  const start = new Date('2025-01-01T00:00:00Z');
  const cities = ['Mumbai', 'Pune'];
  for (let i = 0; i < 120; i++) {
    const dt = new Date(start.getTime() + Math.floor(i / 2) * 86400_000).toISOString().slice(0, 10);
    const city = cities[i % 2];
    const sales = (300 + i * 5 + (i % 2) * 40).toFixed(1);
    lines.push(`${dt},${city},${sales}`);
  }
  return writeTempCsv('city_retail.csv', lines);
}

test.afterEach(async ({ page }) => {
  await cleanupTestArtifacts(page, activeGuards);
  activeGuards = null;
  while (tempFiles.length > 0) {
    const dir = tempFiles.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Geographic Scope is hidden for non-geo retail & electricity CSVs, shown accurately for wide state and city CSVs', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'forecast');
  const retailPanel = main.locator('#domain-tabpanel-retail');
  await expect(retailPanel.getByLabel('Upload dataset file')).toBeVisible({ timeout: 60_000 });

  // (a) Daily retail CSV without geography: Geographic Scope hidden, Dataset Summary shows Retail
  const retailCsv = makeUserRetailCsv();
  await retailPanel.getByLabel('Upload dataset file').setInputFiles(retailCsv);
  await retailPanel.getByRole('button', { name: 'Upload → Validate → Prepare' }).click();
  await expect(retailPanel.getByText(/Preprocess completed|Splits Ready/i).first()).toBeVisible({ timeout: 90_000 });

  const retailSummary = retailPanel.getByLabel('Dataset summary');
  await expect(retailSummary).toBeVisible({ timeout: 30_000 });
  await expect(retailSummary).toContainText(/Domain:\s*Retail/i);
  await expect(retailSummary).toContainText('Target: Sales');
  await expect(retailSummary).toContainText(/Rows:\s*326/i);
  await expect(retailSummary).toContainText(/Frequency:\s*daily/i);
  await expect(retailPanel.getByText('Geographic Scope')).toHaveCount(0);
  await expect(retailPanel.getByText(/All States \(Aggregate\)/i)).toHaveCount(0);
  await expect(retailPanel.getByText(/Electricity Demand \(unit unspecified\)/i)).toHaveCount(0);
  await expect(retailPanel.getByText(/100% Coverage/i)).toHaveCount(0);

  // (d) Retail city CSV: Geographic Scope visible with "All Cities"
  const cityCsv = makeCityRetailCsv();
  await retailPanel.getByLabel('Upload dataset file').setInputFiles(cityCsv);
  await retailPanel.getByRole('button', { name: 'Upload → Validate → Prepare' }).click();
  await expect(retailPanel.getByText('Geographic Scope')).toBeVisible({ timeout: 90_000 });
  await expect(retailPanel.getByLabel('Specific geographic location')).toContainText('All Cities', { timeout: 30_000 });
  await expect(retailPanel.getByText(/All Citys/i)).toHaveCount(0);

  // Switch to Electricity tab
  await page.getByRole('tab', { name: /Electricity/i }).click();
  const elecPanel = main.locator('#domain-tabpanel-electricity');
  await expect(elecPanel.getByLabel('Upload dataset file')).toBeVisible({ timeout: 30_000 });

  // (b) Electricity CSV without geography: Geographic Scope hidden, Unit: MW shown
  const elecCsv = makeElectricityNoGeoCsv();
  await elecPanel.getByLabel('Upload dataset file').setInputFiles(elecCsv);
  await elecPanel.getByRole('button', { name: 'Upload → Validate → Prepare' }).click();
  await expect(elecPanel.getByLabel('Dataset summary')).toContainText('Target: demand_mw', { timeout: 90_000 });

  const elecSummary = elecPanel.getByLabel('Dataset summary');
  await expect(elecSummary).toContainText(/Domain:\s*Electricity/i);
  await expect(elecSummary).toContainText(/Unit:\s*MW/i);
  await expect(elecPanel.getByText('Geographic Scope')).toHaveCount(0);

  // (c) Wide state CSV under Electricity: Geographic Scope visible with "All States (Aggregate)"
  const stateCsv = makeWideStateCsv();
  await elecPanel.getByLabel('Upload dataset file').setInputFiles(stateCsv);
  await elecPanel.getByRole('button', { name: 'Upload → Validate → Prepare' }).click();
  await expect(elecPanel.getByText('Geographic Scope')).toBeVisible({ timeout: 90_000 });
  await expect(elecPanel.getByLabel('Specific geographic location')).toContainText('All States (Aggregate)', { timeout: 30_000 });

  assertCleanGuards(guards);
});
