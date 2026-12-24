import { expect, test, type Page } from '@playwright/test';

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
const reading = (page: Page, name: string) => page.locator('.rail.right .readout tr', { hasText: name }).locator('td').first();

let problems: string[] = [];
test.beforeEach(async ({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.goto('/');
  await expect(reading(page, 'Mean firing rate')).toBeVisible();
});
test.afterEach(() => { expect(problems).toEqual([]); });

test('presets, parameters, reproducibility and invalid input', async ({ page }) => {
  await expect(page.locator('.regime')).toContainText('Irregular, asynchronous');
  const first = await reading(page, 'Synchrony').textContent();
  await page.getByRole('button', { name: 'Hyperexcitable' }).click();
  await expect(page.locator('.regime')).toContainText('Synchronized');
  await page.getByRole('button', { name: 'Suppressed' }).click();
  await expect(page.locator('.regime')).toContainText('Suppressed');
  await page.getByRole('button', { name: 'Restore defaults' }).click();
  await expect(reading(page, 'Synchrony')).toHaveText(first!);
  const box = page.locator('#p-JI');
  await box.fill('99999'); await box.press('Enter');
  await expect(box).toHaveValue('400');
  await box.fill('abc'); await box.press('Enter');
  await expect(box).toHaveValue('400');
});

test('playback: pause, step, reset, seek', async ({ page }) => {
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.locator('.time')).toHaveText('0.0 ms');
  await page.getByRole('button', { name: 'Step 1 ms' }).click();
  await expect(page.locator('.time')).toHaveText('1.0 ms');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('.time')).not.toHaveText('1.0 ms');
});

test('experiments save and survive a reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Hyperexcitable' }).click();
  await page.getByLabel('Experiment name').fill('My burst');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'My burst', exact: true }).click();
  await expect(page.locator('.regime')).toContainText('Synchronized');
});

test('a phase map can be stopped, completes, and its cells open in the lab with the same result', async ({ page }) => {
  await nav(page, 'Phase Explorer');
  await page.getByRole('button', { name: 'Stop mapping' }).click();
  await expect(page.getByText(/Stopped at/)).toBeVisible();
  await page.getByText('Map settings').click();
  await page.getByLabel('Grid').selectOption('6');
  await page.getByRole('button', { name: 'Map this network' }).click();
  await expect(page.getByText(/36 cells in/)).toBeVisible({ timeout: 120_000 });
  await page.locator('.heat svg > g').nth(3).click();
  const rate = await page.locator('.detail .data tr.on td').first().textContent();
  await page.getByRole('button', { name: 'Open in Neural Lab' }).click();
  await expect(reading(page, 'Mean firing rate')).toHaveText(rate!);
});

test('the optimizer improves the loss and verifies on unseen seeds; results reach the comparison', async ({ page }) => {
  await nav(page, 'Optimizer');
  await page.getByLabel('Search effort').selectOption('quick');
  await page.getByRole('button', { name: 'Start search' }).click();
  await expect(page.getByText(/unseen seeds\.$/)).toContainText('Loss fell', { timeout: 150_000 });
  const [, a, b] = (await page.locator('.verdict').textContent())!.match(/from ([\d.]+) to (\d+\.\d+)/)!;
  expect(+b).toBeLessThan(+a);
  await page.getByRole('button', { name: 'Compare side by side' }).click();
  await expect(page.locator('.sides select').first()).toHaveValue('opt:start');
  await expect(page.getByRole('row', { name: /Mean firing rate/ })).toBeVisible();
});

test('severing the lobes stops propagation', async ({ page }) => {
  await nav(page, 'Experiment Comparison');
  await page.getByRole('button', { name: 'Run propagation test' }).click();
  const cells = page.getByRole('row', { name: /^Opposite lobe/ }).locator('td');
  await expect(cells.first()).toBeVisible({ timeout: 90_000 });
  expect(parseFloat((await cells.nth(0).textContent())!)).toBeGreaterThan(0.05);
  expect(parseFloat((await cells.nth(1).textContent())!)).toBe(0);
});

test('methodology renders; no view overflows a tablet screen', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  for (const v of ['Neural Lab', 'Phase Explorer', 'Optimizer', 'Experiment Comparison', 'Scientific Methodology']) {
    await nav(page, v);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), v).toBe(true);
  }
  await expect(page.locator('math').first()).toBeVisible();
});
