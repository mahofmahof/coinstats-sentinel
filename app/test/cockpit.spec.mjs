import { test, expect } from '@playwright/test';

const LOCAL_PREFIX = 'http://localhost:4173/coinstats-sentinel/';

test.describe('CoinStatsSentinel Offline Cockpit', () => {
  test('renders offline with 0 external HTTP requests, 0 console errors, and no horizontal overflow', async ({ page }) => {
    const externalRequests = [];
    const consoleErrors = [];
    const pageErrors = [];

    page.on('request', (req) => {
      if (!req.url().startsWith(LOCAL_PREFIX)) {
        externalRequests.push(req.url());
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(LOCAL_PREFIX, { waitUntil: 'networkidle' });

    await expect(page.getByRole('heading', { name: 'CoinStatsSentinel' })).toBeVisible();
    await expect(page.locator('#breaker-pill')).toHaveText('CIRCUIT BREAKER: CLEAR');
    await expect(page.locator('#kpi-weights-sum')).toHaveText('Weights: 10000 bps');
    await expect(page.locator('#theorem-rows tr')).toHaveCount(10);
    await expect(page.locator('#parity-rows tr')).toHaveCount(12);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    expect(externalRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('switches stress scenarios, trips circuit breakers, and enforces MCP policy gate offline', async ({ page }) => {
    const externalRequests = [];
    page.on('request', (req) => {
      if (!req.url().startsWith(LOCAL_PREFIX)) {
        externalRequests.push(req.url());
      }
    });

    await page.goto(LOCAL_PREFIX, { waitUntil: 'networkidle' });

    await page.getByRole('button', { name: 'Whale Concentration (68%)' }).click();
    await expect(page.locator('#breaker-pill')).toHaveText('CIRCUIT BREAKER: TRIPPED');
    await expect(page.locator('#alert-conc')).toHaveText('Concentration Cap: BREACH');

    await page.getByRole('button', { name: 'Market Crash (-32%)' }).click();
    await expect(page.locator('#breaker-pill')).toHaveText('CIRCUIT BREAKER: TRIPPED');
    await expect(page.locator('#alert-dd')).toHaveText('Drawdown Breaker: BREACH');

    await page.getByRole('button', { name: 'Balanced Treasury' }).click();
    await expect(page.locator('#breaker-pill')).toHaveText('CIRCUIT BREAKER: CLEAR');

    // Run allowed read-only MCP tool
    await page.locator('#mcp-action-select').selectOption('get_portfolio_risk');
    await page.getByRole('button', { name: 'Send JSON-RPC' }).click();
    await expect(page.locator('#mcp-verdict-label')).toHaveText('Allowed & Executed');
    await expect(page.locator('#mcp-budget-badge')).toHaveText('Budget: 11 / 12');

    // Run blocked mutation tool -> fail closed without decrementing budget
    await page.locator('#mcp-action-select').selectOption('execute_trade');
    await page.getByRole('button', { name: 'Send JSON-RPC' }).click();
    await expect(page.locator('#mcp-verdict-label')).toHaveText('Denied by Sentinel Policy Gate');
    await expect(page.locator('#mcp-response')).toContainText('POLICY_DENIED');
    await expect(page.locator('#mcp-budget-badge')).toHaveText('Budget: 11 / 12');

    // Load offline CoinStats replay snapshot without network requests
    await page.getByRole('button', { name: 'Load Offline Replay Snapshot' }).click();
    await expect(page.locator('#coinstats-mode-badge')).toHaveText('Offline Fixture Loaded');
    await expect(page.locator('#kpi-weights-sum')).toHaveText('Weights: 10000 bps');
    expect(externalRequests).toEqual([]);
  });
});
