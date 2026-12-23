// Host phone disappears mid-game and comes back; then the room is closed.
const { chromium } = require('playwright');
const URL_ = process.env.APP || 'http://127.0.0.1:8080/';

(async () => {
  const browser = await chromium.launch();
  const make = async () => browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
  const [hc, gc] = [await make(), await make()];
  const errors = [];
  const open = async (c) => { const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (/permission|warning/i.test(m.text())) console.log('console:', m.text()); }); return p; };
  let host = await open(hc);
  const guest = await open(gc);
  await host.goto(`${URL_}?emulator=1`);
  await host.fill('#name', 'Mum');
  await host.click('text=Create game');
  const code = await host.locator('.code').textContent();
  await guest.goto(`${URL_}?emulator=1&room=${code}`);
  await guest.fill('#name', 'Sam');
  await guest.getByRole('button', { name: 'Join' }).click();
  await host.getByRole('button', { name: 'Start game (2)' }).click();
  await host.locator('.mine button.card').first().waitFor();

  await host.close();                                            // phone locked / tab killed
  await guest.getByText("Waiting for the host's phone").waitFor({ timeout: 15000 });
  console.log('guest sees: waiting for host');
  await guest.locator('.mine button.card').nth(0).click();       // move made while host is away
  await guest.locator('.mine button.card').nth(1).click();

  host = await open(hc);                                         // same phone, link opened again
  await host.goto(`${URL_}?emulator=1&room=${code}`);
  await guest.getByRole('button', { name: /hide them/ }).waitFor({ timeout: 15000 });
  console.log('queued move applied after host returned; same seat restored');
  await host.locator('.mine button.card').first().waitFor();

  await host.getByRole('button', { name: 'Menu' }).click();
  await host.getByRole('button', { name: 'Close the room' }).click();
  await host.locator('.overlay').getByRole('button', { name: 'Close room' }).click();
  await guest.getByText('This room has been closed').waitFor({ timeout: 10000 });
  console.log('room closed cleanly');
  console.log(errors.length ? errors : 'NO PROBLEMS');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(1); });
