// One-phone mode (including with no internet), setup check, and small-screen layout.
const { chromium } = require('playwright');
const URL_ = process.env.APP || 'http://127.0.0.1:8080/';
const SHOTS = process.env.SHOTS || '/tmp';
const problems = [];
const watch = (page, label) => page.on('pageerror', (e) => problems.push(`${label}: ${e.message}`));

(async () => {
  const browser = await chromium.launch();

  // --- one phone, offline ---
  const context = await browser.newContext({ viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  watch(page, 'offline');
  await page.goto(`${URL_}?sw=1`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(500);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: /One phone/ }).click();
  await page.getByRole('button', { name: '+ Add player' }).click();
  for (const [i, n] of ['Ann', 'Bob', 'Cat'].entries()) await page.getByLabel(`Player ${i + 1} name`).fill(n);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  for (const n of ['Ann', 'Bob', 'Cat']) {
    await page.getByRole('button', { name: `I'm ${n}` }).click();
    await page.locator('.mine button.card').nth(0).click();
    await page.locator('.mine button.card').nth(1).click();
    await page.getByRole('button', { name: /hide them/ }).click();
  }
  // Play turns until someone has called CABO and the round is scored.
  let turns = 0;
  for (let i = 0; i < 80; i++) {
    if (await page.locator('.results').count()) break;
    const gate = page.getByRole('button', { name: /^I'm / });
    if (await gate.count()) { await gate.click(); continue; }
    const got = page.locator('.overlay').getByRole('button', { name: 'Got it' });
    if (await got.count()) { await got.click(); continue; }
    const prompt = await page.locator('.prompt').textContent();
    if (/Your turn/.test(prompt)) {
      if (++turns === 6) {
        await page.getByRole('button', { name: 'Call CABO' }).click();
        await page.locator('.overlay').getByRole('button', { name: 'Call CABO' }).click();
      } else await page.locator('button[aria-label^="Deck"]').click();
    } else if (/replace/.test(prompt)) {
      if (turns === 2) await page.screenshot({ path: `${SHOTS}/offline-drawn.png` });
      await page.getByRole('button', { name: /^Discard( &|$)/ }).click();
    } else if (/^PEEK/.test(prompt)) {
      await page.locator('.mine button.card').first().click();
      await page.screenshot({ path: `${SHOTS}/reveal.png` });
    } else if (/^(SPY|SWAP)/.test(prompt)) await page.getByRole('button', { name: 'Skip' }).click();
    if (i === 3) { await page.reload(); if (await page.getByRole('button', { name: /One phone/ }).count()) await page.getByRole('button', { name: /One phone/ }).click(); }
  }
  if (!(await page.locator('.results').count())) problems.push('offline round did not finish');
  await page.screenshot({ path: `${SHOTS}/offline-results.png` });

  // --- setup check against the emulator (real security rules) ---
  const check = await (await browser.newContext()).newPage();
  watch(check, 'check');
  await check.goto(`${URL_}?emulator=1`);
  await check.getByRole('button', { name: 'Check setup' }).click();
  await check.waitForTimeout(3500);
  const lines = await check.locator('.checks li').allTextContents();
  console.log(lines.join('\n'));
  if (lines.filter((l) => l.startsWith('✓ Protected')).length !== 3 || lines.some((l) => l.startsWith('✗'))) problems.push('setup check failed');

  // --- eight players on the shortest screens, with a matching attempt and a spy ---
  const sizes = [[375, 553], [390, 664], [360, 640], [320, 568]];
  for (const [w, h] of sizes) {
    const p = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true })).newPage();
    watch(p, `${w}x${h}`);
    await p.goto(URL_);
    await p.evaluate(async () => {
      const E = await import('./js/engine.js');
      const names = ['Mum', 'Dad', 'Grandma Jo', 'Sam', 'Priyanka-Rose', 'Leo', 'Ana', 'Grandpa'];
      let s = E.createGame(names.map((name, i) => ({ id: `p${i}`, name })), {}, () => 0);
      for (const pl of s.players) { s = E.apply(s, pl.id, { type: 'peekInitial', slots: [0, 1] }).state; s = E.apply(s, pl.id, { type: 'ready' }).state; }
      s = E.apply(s, 'p0', { type: 'drawDeck' }).state;
      s.cabo = { by: 'p3', left: 4 };
      localStorage.setItem('cabo.offline', JSON.stringify(s));
    });
    await p.reload();
    await p.getByRole('button', { name: /One phone/ }).click();
    await p.getByRole('button', { name: /^I'm Mum/ }).click();
    const o = await p.evaluate(() => ({ x: document.documentElement.scrollWidth - innerWidth, y: document.documentElement.scrollHeight - innerHeight }));
    console.log(`8 players at ${w}x${h}: sideways ${o.x}px, scrolls down ${o.y}px`);
    if (o.x > 0) problems.push(`sideways scroll at ${w}`);
    await p.screenshot({ path: `${SHOTS}/short-${w}x${h}.png` });
  }
  console.log(problems.length ? problems : 'NO PROBLEMS');
  await browser.close();
  process.exit(problems.length ? 1 : 0);
})();
