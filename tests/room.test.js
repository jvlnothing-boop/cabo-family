import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalStore } from '../js/net-local.js';
import * as R from '../js/room.js';

const settle = () => new Promise((r) => setTimeout(r, 5));

async function table(n) {
  const store = createLocalStore();
  const backends = Array.from({ length: n }, (_, i) => store.backend(`u${i}`));
  const code = await R.createRoom(backends[0], 'Host');
  for (let i = 1; i < n; i++) await R.joinRoom(backends[i], code, `Kid${i}`);
  const host = await R.createHost(backends[0], code, { onError: (e) => { throw e; } });
  const clients = backends.map((b) => R.createClient(b, code, () => {}));
  await settle();
  const act = async (i, a) => { await clients[i].send(a); await settle(); await host.idle(); await settle(); };
  return { store, backends, code, host, clients, act };
}

test('lobby, start, private views and turn order over the connection layer', async () => {
  const t = await table(3);
  assert.equal(t.clients[1].data.pub.players.length, 3);
  t.host.startGame(); await settle();
  const pub = () => t.clients[2].data.pub;
  assert.equal(pub().phase, 'peek');
  for (let i = 0; i < 3; i++) {
    await t.act(i, { type: 'peekInitial', slots: [0, 1] });
    assert.equal(t.clients[i].data.priv.reveal.cards.length, 2);
    await t.act(i, { type: 'ready' });
  }
  assert.equal(pub().phase, 'turn');
  const cur = Number(pub().current.slice(1));
  await t.act((cur + 1) % 3, { type: 'drawDeck' });
  assert.match(t.clients[(cur + 1) % 3].data.priv.error.text, /not your turn/);
  await t.act(cur, { type: 'drawDeck' });
  assert.equal(typeof t.clients[cur].data.priv.drawn, 'number');
  assert.equal(t.clients[(cur + 1) % 3].data.priv.drawn, null);
  assert.equal(pub().holding.value, null);
  assert.equal(Object.keys(t.store.dump().rooms[t.code].actions || {}).map((u) => Object.keys(t.store.dump().rooms[t.code].actions[u]).length).reduce((a, b) => a + b, 0), 0);
});

test('a reloaded host carries on with the same deal; stale moves are ignored', async () => {
  const t = await table(2);
  t.host.startGame(); await settle(); await t.host.idle();
  await t.act(0, { type: 'peekInitial', slots: [0, 1] });
  const before = t.store.dump().rooms[t.code].hostState;
  t.host.stop();
  // A move sent while the host is away waits in the queue.
  await t.clients[1].send({ type: 'peekInitial', slots: [2, 3] });
  await t.backends[1].push(`rooms/${t.code}/actions/u1`, JSON.stringify({ type: 'ready', round: 99, turnNo: 0 }));
  const again = await R.createHost(t.backends[0], t.code);
  await settle(); await again.idle(); await settle();
  const after = JSON.parse(t.store.dump().rooms[t.code].hostState);
  assert.deepEqual(after.game.hands, JSON.parse(before).game.hands);
  assert.equal(after.game.peeked.u1, true);
  assert.ok(!after.game.ready.u1);
});

test('nine people: only eight get seats; kicked players stay out until they press Join', async () => {
  const full = await table(9);
  assert.equal(full.clients[0].data.pub.players.length, 8);
  const t = await table(8);
  t.host.kick('u3'); await settle(); await t.host.idle(); await settle();
  assert.ok(!t.clients[0].data.pub.players.some((p) => p.id === 'u3'));
  await R.joinRoom(t.backends[3], t.code, 'Kid3', { fresh: false }); await settle(); await t.host.idle(); await settle();
  assert.ok(!t.clients[0].data.pub.players.some((p) => p.id === 'u3'));
  await new Promise((r) => setTimeout(r, 2));
  await R.joinRoom(t.backends[3], t.code, 'Kid3'); await settle(); await t.host.idle(); await settle();
  assert.ok(t.clients[0].data.pub.players.some((p) => p.id === 'u3'));
});

test('a new phone can be given an old seat', async () => {
  const t = await table(3);
  t.host.startGame(); await settle(); await t.host.idle();
  const fresh = t.store.backend('new');
  await R.joinRoom(fresh, t.code, 'Kid1 again');
  await settle(); await t.host.idle(); await settle();
  assert.equal(t.clients[0].data.pub.waiting[0].id, 'new');
  t.host.giveSeat('new', 'u1'); await settle(); await t.host.idle(); await settle();
  const pub = t.clients[0].data.pub;
  assert.ok(pub.players.some((p) => p.id === 'new') && !pub.players.some((p) => p.id === 'u1'));
  assert.equal(pub.waiting.length, 0);
});

test('closing the room removes the game', async () => {
  const t = await table(2);
  await t.host.endRoom(); await settle();
  assert.equal(t.clients[1].data.gone, true);
  await assert.rejects(() => R.joinRoom(t.store.backend('z'), t.code, 'Z'), /no room/);
});
