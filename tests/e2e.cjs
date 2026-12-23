// Full games through the real buttons, on phone-sized screens, against the Firebase emulator.
const { chromium } = require('playwright');
const URL_ = process.env.APP || 'http://127.0.0.1:8080/';
const SHOTS = process.env.SHOTS || '/tmp';
const N = Number(process.env.PLAYERS || 8);
const SIZES = [[375, 667], [360, 640], [390, 844], [412, 915], [320, 568], [430, 932], [384, 700], [360, 780]];
const NAMES = ['Mum', 'Dad', 'Grandma Jo', 'Sam', 'Priyanka-Rose', 'Leo', 'Ana', 'Grandpa'];
const rnd = (n) => Math.floor(Math.random() * n);
const problems = [];
const frames = [];

async function phone(browser, i) {
  const context = await browser.newContext({ viewport: { width: SIZES[i][0], height: SIZES[i][1] }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${NAMES[i]}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) problems.push(`${NAMES[i]} console: ${m.text()}`); });
  if (i > 0) page.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))));
  return page;
}

const visible = async (loc) => (await loc.count()) > 0 && loc.first().isVisible();
const tap = async (loc) => { try { await loc.first().click({ timeout: 700 }); return true; } catch { return false; } };
const btn = (page, re) => page.getByRole('button', { name: re });
const pickOne = async (loc) => { const n = await loc.count(); return n ? tap(loc.nth(rnd(n))) : false; };

// One look at one phone: do whatever it is asking for. Returns true if it did something.
async function act(page, isHost, stats) {
  const sheet = page.locator('.overlay');
  if (await visible(sheet)) {
    return (await tap(sheet.getByRole('button', { name: /^(Got it|Call CABO|Flip them)$/ }))) || tap(sheet.getByRole('button', { name: /Cancel|Close/ }));
  }
  if (await visible(page.locator('.results'))) {
    if (isHost && await visible(btn(page, 'Next round'))) { stats.rounds++; return tap(btn(page, 'Next round')); }
    return false;
  }
  const prompt = (await page.locator('.prompt').textContent({ timeout: 300 }).catch(() => '')) || '';
  const mine = page.locator('.mine button.card');
  if (/^Tap 2/.test(prompt)) {
    if (await page.locator('.mine .card.selected').count() === 0 && await mine.count() >= 2) { await tap(mine.nth(0)); return tap(mine.nth(1)); }
    return false;
  }
  if (/^Memorise/.test(prompt)) return tap(btn(page, /Got it, hide/));
  if (/^Your turn/.test(prompt)) {
    stats.turns++;
    if (rnd(14) === 0 && await visible(btn(page, 'Call CABO'))) return tap(btn(page, 'Call CABO'));
    const discard = page.locator('button[aria-label^="Discard pile"]');
    if (rnd(4) === 0 && await visible(discard)) return tap(discard);
    return (await tap(page.locator('button[aria-label^="Deck"]'))) || tap(discard) || tap(btn(page, 'Call CABO'));
  }
  if (/replace/.test(prompt)) {
    const discard = btn(page, /^Discard( &|$)/);
    if (rnd(2) && await visible(discard)) return tap(discard);
    if (await page.locator('.mine .card.selected').count() === 0) {
      await pickOne(mine);
      if (rnd(10) === 0) await pickOne(page.locator('.mine button.card:not(.selected)'));
    }
    return tap(btn(page, /^Swap/));
  }
  if (/^PEEK/.test(prompt)) { stats.peek++; return pickOne(mine); }
  if (/^SPY/.test(prompt)) { stats.spy++; return pickOne(page.locator('.others button.card')); }
  if (/^SWAP/.test(prompt)) {
    stats.swap++;
    if (await page.locator('.mine .card.selected').count() === 0) await pickOne(mine);
    if (await page.locator('.others .card.selected').count() === 0) await pickOne(page.locator('.others button.card'));
    return (await tap(btn(page, 'Swap them'))) || tap(btn(page, 'Skip'));
  }
  return false;
}

async function layout(page, label) {
  const r = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth - innerWidth,
    tall: document.documentElement.scrollHeight - innerHeight,
    size: `${innerWidth}x${innerHeight}`,
  }));
  if (r.wide > 0) problems.push(`${label} ${r.size}: sideways scroll ${r.wide}px`);
  return r;
}

(async () => {
  const browser = await chromium.launch();
  const pages = [];
  for (let i = 0; i < N; i++) pages.push(await phone(browser, i));
  const host = pages[0];
  await host.goto(`${URL_}?emulator=1`);
  await host.fill('#name', NAMES[0]);
  await host.click('text=Create game');
  await host.locator('.code').waitFor({ timeout: 20000 });
  const code = await host.locator('.code').textContent();
  console.log('room', code);
  for (let i = 1; i < N; i++) {
    await pages[i].goto(`${URL_}?emulator=1&room=${code}`);
    await pages[i].fill('#name', NAMES[i]);
    await pages[i].getByRole('button', { name: 'Join' }).click();
  }
  await host.getByRole('button', { name: `Start game (${N})` }).waitFor({ timeout: 20000 });
  await host.screenshot({ path: `${SHOTS}/lobby.png` });
  await host.getByRole('button', { name: /Start game/ }).click();

  const stats = { turns: 0, rounds: 0, peek: 0, spy: 0, swap: 0 };
  let shot = false, reloaded = false, hostReloaded = false, idle = 0;
  const started = Date.now();
  while (Date.now() - started < 420000) {
    let did = false;
    for (let i = 0; i < N; i++) did = (await act(pages[i], i === 0, stats)) || did;
    idle = did ? 0 : idle + 1;
    if (!shot && stats.turns > 5) {
      shot = true;
      for (let i = 0; i < N; i++) {
        const r = await layout(pages[i], `table ${NAMES[i]}`);
        console.log('table', r.size, 'scrolls down by', r.tall);
        if (i < 5) await pages[i].screenshot({ path: `${SHOTS}/table-${i}.png` });
      }
    }
    if (!reloaded && stats.turns > 8) { reloaded = true; console.log('reloading a guest'); await pages[N - 1].reload(); await pages[N - 1].locator('.table, .results').waitFor({ timeout: 15000 }); }
    if (!hostReloaded && stats.turns > 14) { hostReloaded = true; console.log('reloading the host'); await host.reload(); await host.locator('.table, .results').waitFor({ timeout: 15000 }); }
    if (await visible(host.locator('.results h2').filter({ hasText: '🏆' }))) break;
    if (idle > 25) {
      for (let i = 0; i < N; i++) await pages[i].screenshot({ path: `${SHOTS}/stuck-${i}.png` });
      problems.push('game stalled');
      break;
    }
    if (!did) await host.waitForTimeout(200);
  }
  const over = await visible(host.locator('.results h2').filter({ hasText: '🏆' }));
  if (!over) problems.push('game did not finish');
  await layout(host, 'results');
  await host.screenshot({ path: `${SHOTS}/end.png` });
  if (!frames.length) problems.push('captured no traffic');
  const all = frames.join('\n');
  if (/hostState|\\"deck\\":|\\"hands\\":/.test(all)) problems.push('LEAK: deck or hands reached a guest phone');
  console.log(stats, 'guest messages checked:', frames.length, 'seconds:', Math.round((Date.now() - started) / 1000));
  console.log(problems.length ? [...new Set(problems)].slice(0, 20) : 'NO PROBLEMS');
  await browser.close();
  process.exit(problems.length ? 1 : 0);
})();
