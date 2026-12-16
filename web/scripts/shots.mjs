// Screenshot helper for visual checks: `node scripts/shots.mjs <baseUrl> <outDir|-> [name=path ...]`.
// With outDir "-" nothing is saved; pages are only loaded and console errors reported.
import { chromium } from 'playwright';

const [base, outDir, ...targets] = process.argv.slice(2);
const theme = process.env.THEME ?? 'dark';
const width = Number(process.env.W ?? 1440);
const height = Number(process.env.H ?? 900);
const wait = Number(process.env.WAIT ?? 1200);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
await ctx.addInitScript((t) => {
  const cur = JSON.parse(localStorage.getItem('vigil.prefs.v1') ?? '{}');
  localStorage.setItem('vigil.prefs.v1', JSON.stringify({ ...cur, theme: t, ...JSON.parse(window.name || '{}') }));
}, theme);
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 300)}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${String(e).slice(0, 300)}`));
page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url()}`));
const external = [];
page.on('request', (r) => {
  const u = new URL(r.url());
  if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost' && u.protocol !== 'data:') external.push(r.url());
});

for (const t of targets) {
  const name = t.slice(0, t.indexOf('='));
  const path = t.slice(t.indexOf('=') + 1);
  await page.goto(base + path, { waitUntil: 'networkidle' }).catch((e) => problems.push(`goto ${path}: ${e}`));
  await page.waitForTimeout(wait);
  if (process.env.KEYS) for (const k of process.env.KEYS.split(',')) { await page.keyboard.press(k); await page.waitForTimeout(250); }
  if (process.env.CLICK) { await page.locator(process.env.CLICK).first().click().catch((e) => problems.push(`click: ${e}`)); await page.waitForTimeout(500); }
  if (outDir !== '-') await page.screenshot({ path: `${outDir}/${name}.png` });
  const stats = await page.evaluate(() => ({ nodes: document.querySelectorAll('*').length, text: document.body.innerText.length, overflowX: document.documentElement.scrollWidth > window.innerWidth }));
  console.log(name, JSON.stringify(stats));
}
console.log(problems.length ? problems.join('\n') : 'no console errors');
console.log(external.length ? `EXTERNAL REQUESTS:\n${external.join('\n')}` : 'no external requests');
await browser.close();
