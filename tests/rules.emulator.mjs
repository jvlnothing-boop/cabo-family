// Security rules, checked against the Firebase emulator. See README for how to run.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds as yes, assertFails as no } from '@firebase/rules-unit-testing';
import { ref, get, set, update, remove } from 'firebase/database';

const env = await initializeTestEnvironment({
  projectId: 'demo-cabo',
  database: { host: '127.0.0.1', port: 9000, rules: fs.readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8') },
});
await env.clearDatabase();
const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).database();
const [host, ann, bob, eve, anon] = [db('host'), db('ann'), db('bob'), db('eve'), db(null)];
const R = 'rooms/ABCD';
let n = 0;
const check = async (label, p) => { try { await p; n++; } catch (e) { console.error('FAILED:', label, e.message); process.exitCode = 1; } };

await check('signed-out cannot create', no(set(ref(anon, `${R}/host`), 'x')));
await check('cannot create a room in another name', no(set(ref(eve, `${R}/host`), 'host')));
await check('bad code refused', no(set(ref(host, 'rooms/toolong/host'), 'host')));
await check('host creates', yes(set(ref(host, `${R}/host`), 'host')));
await check('room cannot be taken over', no(set(ref(eve, `${R}/host`), 'eve')));
await check('only the host can close it', no(remove(ref(eve, `${R}/host`))));
for (const [c, id] of [[host, 'host'], [ann, 'ann'], [bob, 'bob']]) {
  await check(`${id} takes a seat`, yes(set(ref(c, `${R}/seats/${id}`), { name: id, at: 1 })));
  await check(`${id} marks itself online`, yes(set(ref(c, `${R}/online/${id}`), true)));
}
await check('cannot take a seat for someone else', no(set(ref(eve, `${R}/seats/zed`), { name: 'z', at: 1 })));
await check('long names refused', no(set(ref(eve, `${R}/seats/eve`), { name: 'x'.repeat(40), at: 1 })));
await check('extra seat fields refused', no(set(ref(eve, `${R}/seats/eve`), { name: 'e', at: 1, big: 'x' })));
await check('no seat in a room that does not exist', no(set(ref(eve, 'rooms/WXYZ/seats/eve'), { name: 'e', at: 1 })));

await check('host commits state, views and clears atomically', yes(update(ref(host), {
  [`${R}/hostState`]: '{"deck":[1]}', [`${R}/public`]: '{}', [`${R}/private/ann`]: '{}', [`${R}/private/bob`]: '{}',
})));
await check('player reads public', yes(get(ref(ann, `${R}/public`))));
await check('outsider cannot read public', no(get(ref(eve, `${R}/public`))));
await check('player reads own private', yes(get(ref(ann, `${R}/private/ann`))));
await check("player cannot read another's private", no(get(ref(ann, `${R}/private/bob`))));
await check('player cannot read all private', no(get(ref(ann, `${R}/private`))));
await check('player cannot read the deck', no(get(ref(ann, `${R}/hostState`))));
await check('player cannot read the whole room', no(get(ref(ann, R))));
await check('nobody lists rooms', no(get(ref(host, 'rooms'))));
await check('player cannot write public', no(set(ref(ann, `${R}/public`), '{}')));
await check('player cannot write own private', no(set(ref(ann, `${R}/private/ann`), '{}')));
await check('player cannot write the deck', no(set(ref(ann, `${R}/hostState`), '{}')));
await check('player cannot smuggle state in a multi-write', no(update(ref(ann), { [`${R}/actions/ann/k0`]: '{}', [`${R}/public`]: '{}' })));

await check('player submits own move', yes(set(ref(ann, `${R}/actions/ann/k1`), '{"type":"drawDeck"}')));
await check('cannot move as another player', no(set(ref(ann, `${R}/actions/bob/k1`), '{}')));
await check('cannot edit a sent move', no(set(ref(ann, `${R}/actions/ann/k1`), '{}')));
await check('outsider cannot send moves', no(set(ref(eve, `${R}/actions/eve/k1`), '{}')));
await check('huge moves refused', no(set(ref(ann, `${R}/actions/ann/k2`), 'x'.repeat(600))));
await check('player cannot read moves', no(get(ref(ann, `${R}/actions`))));
await check('host reads moves', yes(get(ref(host, `${R}/actions`))));
await check('host cannot forge a move', no(set(ref(host, `${R}/actions/ann/k3`), '{}')));
await check('host consumes a move', yes(remove(ref(host, `${R}/actions/ann/k1`))));
await check('cannot fake presence', no(set(ref(ann, `${R}/online/bob`), false)));

await check('host closes the room', yes(update(ref(host), {
  [`${R}/seats/ann`]: null, [`${R}/seats/bob`]: null, [`${R}/seats/host`]: null,
  [`${R}/private/ann`]: null, [`${R}/private/bob`]: null, [`${R}/public`]: null, [`${R}/hostState`]: null,
})));
await check('host releases the code', yes(remove(ref(host, `${R}/host`))));
console.log(`${n} security checks passed`);
await env.cleanup();
