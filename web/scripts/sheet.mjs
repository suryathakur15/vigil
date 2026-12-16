// Contact sheet: `node scripts/sheet.mjs out.png a.png b.png …` (2 columns).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const [out, ...files] = process.argv.slice(2);
const imgs = files.map((f) => `<img src="data:image/png;base64,${readFileSync(f).toString('base64')}">`).join('');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1840, height: 100 } });
await p.setContent(`<style>body{margin:0;background:#000;display:grid;grid-template-columns:1fr 1fr;gap:6px}img{width:100%;display:block}</style>${imgs}`);
await p.screenshot({ path: out, fullPage: true });
await b.close();
