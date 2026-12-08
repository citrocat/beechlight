import { chromium } from 'playwright-core';

export const origin = process.env.BEECH_URL ?? 'http://127.0.0.1:5325';
export const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function run(work, viewport = { width: 1440, height: 900 }) {
  const browser = await chromium.launch({
    executablePath: chrome, headless: true,
    args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--ignore-gpu-blocklist'],
  });
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const messages = [];
    page.on('console', msg => {
      if (['warning', 'error'].includes(msg.type())) messages.push(`${msg.type()}: ${msg.text()}`);
    });
    page.on('pageerror', e => messages.push(`page error: ${e.message}`));
    page.on('crash', () => messages.push('Chrome page crashed'));
    const inspect = () => {
      if (messages.length) throw new Error([...new Set(messages)].slice(0, 24).join('\n'));
    };
    await work(page, inspect, messages);
    inspect();
  } finally {
    await browser.close();
  }
}

export async function ready(page, messages = []) {
  await page.goto(`${origin}/?clean&test`, { waitUntil: 'domcontentloaded' });
  try {
    await page.waitForFunction(() => window.__nest || window.__nestError, null, { timeout: 180_000 });
  } catch (error) {
    if (messages.length) throw new Error([...new Set(messages)].slice(0, 24).join('\n'));
    throw error;
  }
  const error = await page.evaluate(() => window.__nestError);
  if (error) throw new Error([error, ...new Set(messages)].slice(0, 24).join('\n'));
  await page.locator('#loader').waitFor({ state: 'detached' });
}
