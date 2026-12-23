// Screens, navigation, and wiring the engine / network to the display.
import * as engine from './engine.js';
import * as rooms from './room.js';
import { firebaseConfig, isConfigured } from './config.js';
import { h, button, tableView, revealView, resultView, historyTable, eventText, namer } from './ui.js';
import { rulesView } from './rules.js';

const params = new URLSearchParams(location.search);
const isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
const FAKE = isLocalhost && params.has('local');        // testing: tabs talk through localStorage
const EMULATOR = isLocalhost && params.has('emulator'); // testing: Firebase emulator
const root = document.getElementById('app');

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(`cabo.${k}`)); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(`cabo.${k}`); else localStorage.setItem(`cabo.${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

let backendPromise = null;
function getBackend() {
  backendPromise ||= (async () => {
    if (FAKE) {
      const { createLocalStore } = await import('./net-local.js');
      let uid = sessionStorage.getItem('uid');
      if (!uid) sessionStorage.setItem('uid', uid = `u${Math.random().toString(36).slice(2, 10)}`);
      return createLocalStore({ storage: localStorage }).backend(uid);
    }
    const { createFirebaseBackend } = await import('./net-firebase.js');
    const config = EMULATOR
      ? { apiKey: 'demo', projectId: 'demo-cabo', appId: 'demo', databaseURL: 'http://127.0.0.1:9000?ns=demo-cabo' }
      : firebaseConfig;
    return createFirebaseBackend(config, EMULATOR ? { emulator: { host: '127.0.0.1', authPort: 9099, dbPort: 9000 } } : {});
  })().catch((e) => { backendPromise = null; throw e; });
  return backendPromise;
}
const onlineAvailable = () => FAKE || EMULATOR || isConfigured();

// ---------------- shared bits ----------------
let screen = 'home';
let online = null;   // { code, client, host, release }
let offline = null;  // { game, viewer }
let sel = {};
let selKey = '';
let busy = 0;
let dismissed = '';
let lastError = null;
let dialog = null;   // element shown above everything
let toastTimer = 0;

function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast', role: 'alert' }, text);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 4500);
}

function friendly(e) {
  const text = String(e?.code || e?.message || e);
  if (/permission.denied/i.test(text)) return 'The database refused that. Check the security rules are published (see "Check setup").';
  if (/network|unavailable|fetch/i.test(text)) return 'No connection. Check your internet and try again.';
  if (/admin-restricted|operation-not-allowed|configuration-not-found/i.test(text)) return 'Turn on Anonymous sign-in in Firebase (Authentication → Sign-in method).';
  return e?.message || text;
}

function closeDialog() { dialog?.remove(); dialog = null; }
function openDialog(...content) {
  closeDialog();
  dialog = h('div', { class: 'overlay', onclick: (e) => { if (e.target === dialog) closeDialog(); } },
    h('div', { class: 'sheet' }, content));
  document.body.append(dialog);
}
function ask(title, text, yes) {
  return new Promise((resolve) => {
    const done = (v) => { closeDialog(); resolve(v); };
    openDialog(h('h2', {}, title), h('p', {}, text), button(yes, () => done(true), 'primary'), button('Cancel', () => done(false)));
  });
}

let wakeLock = null;
async function keepAwake() {
  try {
    if (document.visibilityState === 'visible' && (online || offline) && (!wakeLock || wakeLock.released)) {
      wakeLock = await navigator.wakeLock?.request('screen');
    }
  } catch { /* not supported or low battery */ }
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('click', keepAwake);

function show(...nodes) {
  const y = window.scrollY;
  root.replaceChildren(...nodes.flat().filter(Boolean));
  window.scrollTo(0, y);
}

function topBar(title, menu) {
  return h('header', { class: 'bar' }, h('strong', {}, title),
    menu && button('☰', menu, 'small', { 'aria-label': 'Menu' }));
}

function go(next) { screen = next; closeDialog(); render(); window.scrollTo(0, 0); }

function render() {
  if (screen === 'home') return renderHome();
  if (screen === 'rules') return show(topBar('How to play'), rulesView(), button('Back', () => go(online ? 'online' : offline ? 'offline' : 'home'), 'primary'));
  if (screen === 'offlineSetup') return renderOfflineSetup();
  if (screen === 'offline') return renderOffline();
  if (screen === 'online') return renderOnline();
  return renderCheck();
}

// ---------------- home ----------------
function renderHome() {
  const session = store.get('session');
  const wanted = rooms.cleanCode(params.get('room'));
  const name = h('input', { id: 'name', maxlength: 14, placeholder: 'Your name', autocomplete: 'nickname', value: store.get('name') || '' });
  const code = h('input', { id: 'code', maxlength: 4, placeholder: 'CODE', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', value: wanted });
  const needName = () => {
    const n = rooms.cleanName(name.value);
    if (!n) { name.focus(); toast('Type your name first.'); return null; }
    store.set('name', n);
    return n;
  };
  const busyWhile = async (ev, fn) => {
    const b = ev.currentTarget;
    b.disabled = true;
    try { await fn(); } catch (e) { toast(friendly(e)); b.disabled = false; }
  };
  const create = (ev) => {
    const n = needName();
    if (n) busyWhile(ev, async () => enter(await rooms.createRoom(await getBackend(), n), n, { joined: true }));
  };
  const join = (ev) => {
    const n = needName();
    const c = rooms.cleanCode(code.value);
    if (!n) return;
    if (c.length !== 4) { code.focus(); toast('Type the 4-letter room code.'); return; }
    busyWhile(ev, () => enter(c, n));
  };
  const ready = onlineAvailable();

  show(
    h('div', { class: 'hero' }, h('div', { class: 'logo' }, 'CABO'), h('p', {}, 'Family table')),
    !ready && h('p', { class: 'note' }, 'Online play is not set up yet. "One phone" mode works now.'),
    ready && session && h('div', { class: 'panel' },
      button(`Rejoin room ${session.code} as ${session.name}`, (ev) => busyWhile(ev, () => enter(session.code, session.name, { fresh: false })), 'primary')),
    ready && h('div', { class: 'panel' },
      h('label', { for: 'name' }, 'Your name'), name,
      !wanted && button('Create game', create, 'primary'),
      h('label', { for: 'code' }, 'Room code'),
      h('div', { class: 'row' }, code, button('Join', join, wanted ? 'primary' : '')),
      wanted && button('Create a new game instead', create, 'link')),
    button('One phone (no internet)', () => go(store.get('offline') ? 'offline' : 'offlineSetup'), ready ? '' : 'primary'),
    button('How to play', () => go('rules')),
    button('Check setup', () => go('check'), 'link'),
    h('p', { class: 'fine' }, 'A homemade version for family game night. Not affiliated with the publisher of Cabo.'),
  );
}

// ---------------- online ----------------
async function enter(code, name, { fresh = true, joined = false } = {}) {
  const backend = await getBackend();
  if (!joined) {
    try {
      await rooms.joinRoom(backend, code, name, { fresh });
    } catch (e) {
      if (/no room/i.test(e.message)) { if (store.get('session')?.code === code) store.set('session', null); }
      throw e;
    }
  }
  store.set('session', { code, name });
  const url = new URL(location.href);
  url.searchParams.set('room', code);
  history.replaceState(null, '', url);

  leaveOnline();
  offline = null;
  const session = { code, uid: backend.uid, host: null, release: null, client: null, name };
  online = session;
  session.client = rooms.createClient(backend, code, (data) => {
    if (online !== session) return;
    if (data.hostId === backend.uid && !session.hostStarting) startHost(session, backend);
    busy = 0;
    const err = data.priv?.error;
    if (err) {
      if (lastError != null && err.n !== lastError) toast(err.text);
      lastError = err.n;
    } else if (data.priv) lastError = 0;
    if (screen === 'online' && session.client) render();
  });
  go('online');
  keepAwake();
}

// Only one tab on the host's phone may run the game.
function startHost(session, backend) {
  session.hostStarting = true;
  const run = () => new Promise((resolve) => {
    if (online !== session) return resolve();
    session.release = resolve;
    rooms.createHost(backend, session.code, { onError: (e) => toast(friendly(e)) })
      .then((host) => {
        if (online !== session) { host.stop(); return resolve(); }
        session.host = host;
        render();
      })
      .catch((e) => { toast(friendly(e)); session.hostStarting = false; resolve(); });
    return undefined;
  });
  if (navigator.locks) navigator.locks.request(`cabo-host-${session.code}`, run); else run();
}

function leaveOnline() {
  if (!online) return;
  online.client?.stop();
  online.host?.stop();
  online.release?.();
  online = null;
  lastError = null;
  dismissed = '';
}

function goHome({ forget = false } = {}) {
  leaveOnline();
  offline = null;
  if (forget) store.set('session', null);
  params.delete('room');
  const url = new URL(location.href);
  url.searchParams.delete('room');
  history.replaceState(null, '', url);
  go('home');
}

function shareUrl(code) {
  const url = new URL(location.href);
  url.hash = '';
  url.searchParams.set('room', code);
  return url.href;
}

function invite(code) {
  const url = shareUrl(code);
  const qr = window.qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const box = h('div', { class: 'qr', role: 'img', 'aria-label': 'QR code for the invite link' });
  box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
  return [
    h('div', { class: 'code' }, code),
    box,
    h('p', { class: 'link-text' }, url),
    button('Share link', async () => {
      try {
        if (navigator.share) await navigator.share({ title: 'Cabo', text: `Join our Cabo game: ${code}`, url });
        else { await navigator.clipboard.writeText(url); toast('Link copied.'); }
      } catch (e) { if (e.name !== 'AbortError') toast('Could not share. Copy the link above.'); }
    }, 'primary'),
  ];
}

function send(action) {
  if (offline) return offlineSend(action);
  if (!online?.client.data.connected) return toast('Reconnecting… try again in a moment.');
  if (action.type !== 'ack') busy = Date.now();
  sel = {};
  online.client.send(action).catch((e) => { busy = 0; toast(friendly(e)); render(); });
  const mark = busy;
  setTimeout(() => { if (busy && busy === mark) { busy = 0; render(); } }, 5000);
  return render();
}

function renderOnline() {
  const { client, code, host, uid } = online;
  drawOnline(uid, client.data, code, host);
}

function drawOnline(me, data, code, host) {
  const { pub, priv, hostId, connected } = data;
  const isHost = hostId === me;
  const banner = !connected ? 'Reconnecting…'
    : pub && !isHost && data.online[hostId] === false ? "Waiting for the host's phone. Ask them to open the game." : null;
  const warn = banner && h('p', { class: 'banner', role: 'status' }, banner);

  if (data.gone) {
    return show(topBar(`Room ${code}`), h('p', { class: 'note' }, 'This room has been closed.'),
      button('Home', () => goHome({ forget: true }), 'primary'));
  }
  if (!pub) return show(topBar(`Room ${code}`), warn, h('p', { class: 'note' }, 'Connecting…'), button('Back', () => goHome()));

  if (pub.phase === 'lobby') return drawLobby(me, data, code, host, warn);

  if (!pub.players.some((p) => p.id === me)) {
    return show(topBar(`Room ${code}`), warn,
      h('p', { class: 'note' }, 'A game is already running. If you lost your seat, ask the host to open ☰ and give it back to you.'),
      button('Home', () => goHome()));
  }

  if (pub.phase === 'roundEnd' || pub.phase === 'gameEnd') {
    const controls = isHost
      ? (pub.phase === 'roundEnd'
        ? [button('Next round', () => send({ type: 'nextRound' }), 'primary', { disabled: !!busy })]
        : [button('Play again', () => host?.startGame(), 'primary'), button('Back to lobby', () => host?.backToLobby())])
      : [h('p', { class: 'fine' }, 'Waiting for the host…')];
    return show(topBar(`${code} · Round ${pub.round}`, () => menu(me, data, code, host)), warn, resultView(pub, me, controls));
  }

  const key = `${pub.round}:${pub.turnNo}:${pub.phase}`;
  if (key !== selKey) { selKey = key; sel = {}; }
  const view = priv || { drawn: null, reveal: null, peeked: false };
  const revealKey = JSON.stringify(view.reveal);
  show(
    topBar(`${code} · Round ${pub.round}`, () => menu(me, data, code, host)), warn,
    tableView({ pub, priv: view, me, online: data.online, sel, busy: !!busy, send, confirm: ask, redraw: render }),
    view.reveal && view.reveal.kind !== 'initial' && revealKey !== dismissed
      && revealView(view, pub, me, () => { dismissed = revealKey; send({ type: 'ack' }); }),
  );
  return undefined;
}

const toggles = [
  ['kamikaze', 'Kamikaze (12, 12, 13, 13)', [[true, 'On'], [false, 'Off']]],
  ['reset', 'Exactly 100 drops to 50', [['every', 'Every time'], ['once', 'Once each'], ['off', 'Never']]],
  ['penalty', 'Wrong CABO penalty', [[5, '+5'], [10, '+10']]],
  ['othersLowestZero', 'Lowest hand scores 0 even without calling', [[true, 'Yes'], [false, 'No']]],
  ['protectCaller', "CABO caller's cards are locked", [[false, 'No'], [true, 'Yes']]],
];

function settingsPanel(settings, change) {
  return h('details', { class: 'panel', open: openSettings, ontoggle: (e) => { openSettings = e.target.open; } },
    h('summary', {}, 'House rules'),
    toggles.map(([key, label, options]) => h('div', { class: 'setting' }, h('span', {}, label),
      h('div', { class: 'seg' }, options.map(([value, text]) => button(text, () => change?.({ [key]: value }),
        settings[key] === value ? 'on' : '', { disabled: !change, 'aria-pressed': String(settings[key] === value) }))))));
}
let openSettings = false;

function drawLobby(me, data, code, host, warn) {
  const { pub } = data;
  const isHost = data.hostId === me;
  const inList = pub.players.some((p) => p.id === me);
  const count = pub.players.length;
  show(
    topBar(`Room ${code}`, () => menu(me, data, code, host)), warn,
    !inList && h('p', { class: 'note' }, count >= engine.MAX_PLAYERS ? 'This room is full.' : 'Joining… if this stays, go Home and press Join again.'),
    h('div', { class: 'panel center' }, invite(code)),
    h('div', { class: 'panel' },
      h('h2', {}, `Players ${count}/${engine.MAX_PLAYERS}`),
      h('ul', { class: 'people' }, pub.players.map((p) => h('li', {},
        h('span', {}, p.name + (p.id === me ? ' (you)' : '') + (p.id === data.hostId ? ' · host' : '')),
        data.online[p.id] === false && h('span', { class: 'badge off' }, 'away'),
        isHost && p.id !== me && button('Remove', () => host?.kick(p.id), 'small')))),
      count > 5 && h('p', { class: 'fine' }, 'The boxed game is for 2–5. With more, the deck is reshuffled more often.')),
    settingsPanel(pub.settings, isHost && host ? (s) => host.setSettings(s) : null),
    isHost
      ? button(count < 2 ? 'Waiting for players…' : `Start game (${count})`, () => host?.startGame(), 'primary', { disabled: !host || count < 2 })
      : h('p', { class: 'note' }, 'Waiting for the host to start…'),
    !isHost && !inList && button('Home', () => goHome()),
  );
}

function menu(me, data, code, host) {
  const { pub } = data;
  const isHost = data.hostId === me;
  const playing = pub && pub.phase !== 'lobby';
  const items = [h('h2', {}, `Room ${code}`)];
  items.push(button('Invite (QR code)', () => openDialog(invite(code), button('Close', closeDialog))));
  items.push(button('How to play', () => go('rules')));
  if (playing) items.push(button('Scores', () => openDialog(h('h2', {}, 'Scores'),
    pub.history.length ? historyTable(pub) : h('p', {}, 'No rounds finished yet.'),
    h('p', {}, pub.players.map((p) => `${p.name} ${p.score}`).join(' · ')), button('Close', closeDialog))));
  if (isHost && host && playing) {
    items.push(h('h3', {}, 'Host tools'));
    const stuck = pub.phase === 'peek' ? pub.players.filter((p) => !p.ready) : pub.players.filter((p) => p.id === pub.current);
    for (const p of stuck.filter((p) => p.id !== me)) {
      items.push(button(`Play a safe move for ${p.name}`, () => { host.skip(p.id); closeDialog(); }));
    }
    for (const p of pub.players.filter((p) => p.id !== me)) {
      items.push(button(`Remove ${p.name}`, async () => {
        if (await ask(`Remove ${p.name}?`, 'They are out of this game.', 'Remove')) host.kick(p.id);
      }));
    }
    for (const w of pub.waiting || []) {
      for (const p of pub.players.filter((p) => p.id !== me && data.online[p.id] !== true)) {
        items.push(button(`Give ${p.name}'s seat to "${w.name}"`, () => { host.giveSeat(w.id, p.id); closeDialog(); }, 'primary'));
      }
    }
    items.push(button('End this game (back to lobby)', async () => {
      if (await ask('End this game?', 'Scores are lost.', 'End game')) host.backToLobby();
    }));
  }
  if (isHost && host) {
    items.push(button('Close the room', async () => {
      if (!(await ask('Close the room?', 'Everyone is disconnected.', 'Close room'))) return;
      const closing = online.host;
      online.host = null;
      leaveOnline();
      await closing.endRoom().catch((e) => toast(friendly(e)));
      goHome({ forget: true });
    }, 'danger'));
  }
  items.push(button(isHost ? 'Home (the game pauses)' : 'Leave to home screen', () => goHome()));
  items.push(button('Close', closeDialog, 'primary'));
  openDialog(items);
}

// ---------------- one phone ----------------
function loadOffline() {
  const saved = store.get('offline');
  return saved ? { game: saved, viewer: null } : null;
}

function renderOfflineSetup() {
  const names = store.get('offlineNames') || [store.get('name') || '', ''];
  let settings = engine.cleanSettings(store.get('offlineSettings') || {});
  const draw = () => {
    show(
      topBar('One phone'),
      h('p', {}, 'Type the players in seating order. Pass the phone when asked.'),
      h('div', { class: 'panel' },
        names.map((n, i) => h('div', { class: 'row' },
          h('input', { maxlength: 14, placeholder: `Player ${i + 1}`, value: n, 'aria-label': `Player ${i + 1} name`, oninput: (e) => { names[i] = e.target.value; } }),
          names.length > 2 && button('✕', () => { names.splice(i, 1); draw(); }, 'small', { 'aria-label': 'Remove player' }))),
        names.length < engine.MAX_PLAYERS && button('+ Add player', () => { names.push(''); draw(); })),
      settingsPanel(settings, (s) => { settings = { ...settings, ...s }; draw(); }),
      button('Start', () => {
        const players = names.map((n, i) => ({ id: `p${i}`, name: rooms.cleanName(n) || `Player ${i + 1}` }));
        store.set('offlineNames', names);
        store.set('offlineSettings', settings);
        leaveOnline();
        offline = { game: engine.createGame(players, settings), viewer: null };
        store.set('offline', offline.game);
        go('offline');
        keepAwake();
      }, 'primary'),
      button('Home', () => goHome()),
    );
  };
  draw();
}

function offlineSend(action) {
  const { game, viewer } = offline;
  const r = engine.apply(game, viewer || game.players[0].id, action);
  sel = {};
  if (r.error) toast(r.error);
  else { offline.game = r.state; store.set('offline', r.state); }
  render();
}

function offlineMenu() {
  const { game } = offline;
  openDialog(
    h('h2', {}, 'One phone'),
    button('How to play', () => go('rules')),
    game.history.length > 0 && historyTable(engine.publicView(game)),
    button('New game', async () => {
      if (await ask('Start a new game?', 'The current scores are lost.', 'New game')) {
        store.set('offline', null); offline = null; go('offlineSetup');
      }
    }, 'danger'),
    button('Home (game is saved)', () => goHome()),
    button('Close', closeDialog, 'primary'),
  );
}

function renderOffline() {
  offline ||= loadOffline();
  if (!offline) return go('offlineSetup');
  const { game } = offline;
  const pub = engine.publicView(game);
  if (pub.phase === 'roundEnd' || pub.phase === 'gameEnd') {
    offline.viewer = null;
    const controls = pub.phase === 'roundEnd'
      ? [button('Next round', () => offlineSend({ type: 'nextRound' }), 'primary')]
      : [button('New game', () => { store.set('offline', null); offline = null; go('offlineSetup'); }, 'primary')];
    return show(topBar(`Round ${pub.round}`, offlineMenu), resultView(pub, null, controls));
  }
  // Who should be holding the phone? Anyone still reading a peek keeps it.
  const reading = offline.viewer && game.reveals[offline.viewer];
  const next = reading ? offline.viewer
    : pub.phase === 'peek' ? pub.players.find((p) => !p.ready).id : pub.current;
  if (offline.viewer !== next) {
    closeDialog();
    const name = namer(pub.players, null);
    const last = pub.events.slice(-2).map((e) => eventText(e, name, null)).filter(Boolean);
    const player = pub.players.find((p) => p.id === next);
    return show(topBar(`Round ${pub.round}`, offlineMenu),
      h('div', { class: 'gate' },
        last.map((t) => h('p', {}, t)),
        h('h2', {}, `Pass the phone to ${player.name}`),
        h('p', {}, 'Everyone else, no peeking!'),
        button(`I'm ${player.name}`, () => { offline.viewer = next; sel = {}; render(); }, 'primary')));
  }
  const key = `o${pub.round}:${pub.turnNo}:${pub.phase}:${next}`;
  if (key !== selKey) { selKey = key; sel = {}; }
  const priv = engine.privateView(game, next);
  return show(
    topBar(`Round ${pub.round}`, offlineMenu),
    tableView({ pub, priv, me: next, online: {}, offline: true, sel, busy: false, send, confirm: ask, redraw: render }),
    priv.reveal && priv.reveal.kind !== 'initial' && revealView(priv, pub, next, () => offlineSend({ type: 'ack' })),
  );
}

// ---------------- check setup ----------------
function renderCheck() {
  const list = h('ul', { class: 'checks' });
  const line = (ok, text) => list.append(h('li', { class: ok ? 'ok' : 'bad' }, `${ok ? '✓' : '✗'} ${text}`));
  show(topBar('Check setup'), h('div', { class: 'panel' }, list), button('Back', () => goHome(), 'primary'));
  (async () => {
    if (!onlineAvailable()) return line(false, 'js/config.js has no Firebase settings yet.');
    line(true, 'Firebase settings found.');
    let backend;
    try { backend = await getBackend(); line(true, 'Anonymous sign-in works.'); } catch (e) { return line(false, friendly(e)); }
    let code;
    try {
      code = await rooms.createRoom(backend, 'Test');
      await backend.set(`rooms/${code}/public`, '{}');
      await backend.get(`rooms/${code}/public`);
      line(true, 'The database accepts a game room.');
    } catch (e) { return line(false, `Could not create a room. ${friendly(e)}`); }
    if (FAKE) return line(true, 'Test mode: no security rules to check.');
    const refused = async (label, fn) => {
      try { await fn(); line(false, `NOT protected: ${label}. Publish database.rules.json.`); } catch { line(true, `Protected: ${label}.`); }
    };
    await refused('listing all rooms', () => backend.get('rooms'));
    await refused("writing someone else's game", () => backend.set('rooms/ZZZZ/public', 'x'));
    await refused('moving as another player', () => backend.set(`rooms/${code}/actions/someoneElse/x`, 'x'));
    try {
      await backend.update({ [`rooms/${code}/public`]: null, [`rooms/${code}/seats/${backend.uid}`]: null });
      await backend.set(`rooms/${code}/host`, null);
    } catch { /* a leftover test room is harmless */ }
    return undefined;
  })();
}

// ---------------- start ----------------
if ('serviceWorker' in navigator && (!isLocalhost || params.has('sw'))) navigator.serviceWorker.register('./sw.js').catch(() => {});

async function start() {
  const session = store.get('session');
  render();
  // A reload, or coming back after the phone was locked, returns to the same seat.
  if (session && onlineAvailable() && rooms.cleanCode(params.get('room')) === session.code) {
    try { await enter(session.code, session.name, { fresh: false }); } catch (e) { toast(friendly(e)); render(); }
  }
}
start();
