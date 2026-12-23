import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';

const people = (n) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, name: `P${i}` }));
const seeded = (seed) => (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const ok = (s, pid, action) => { const r = E.apply(s, pid, action, seeded(1)); assert.ok(r.state, r.error); return r.state; };
const bad = (s, pid, action, re) => assert.match(E.apply(s, pid, action).error || '', re || /./);

// A game past the opening look, with chosen cards. `top` is drawn next.
function rig(hands, { top = 5, discard = 4, settings } = {}) {
  let s = E.createGame(people(hands.length), settings, () => 0);
  s.players.forEach((p, i) => { s.hands[p.id] = hands[i].slice(); });
  s.deck = [6, 6, 6, top]; s.discard = [discard]; s.turn = 0; s.starter = 0; s.phase = 'turn';
  return s;
}
const draw = (s, pid) => ok(s, pid, { type: 'drawDeck' });

test('deck is 52 cards: two 0s, two 13s, four of each 1-12', () => {
  const d = E.buildDeck();
  assert.equal(d.length, 52);
  for (let v = 0; v <= 13; v++) assert.equal(d.filter((x) => x === v).length, v === 0 || v === 13 ? 2 : 4);
});

test('shuffle keeps every card and reaches every order', () => {
  const seen = new Set();
  for (let i = 0; i < 600; i++) seen.add(E.shuffle([1, 2, 3]).join());
  assert.equal(seen.size, 6);
});

test('2 to 8 players get 4 cards each and one card is turned up', () => {
  for (let n = 2; n <= 8; n++) {
    const s = E.createGame(people(n));
    for (const p of s.players) assert.equal(s.hands[p.id].length, 4);
    assert.equal(s.discard.length, 1);
    assert.equal(s.deck.length, 52 - 4 * n - 1);
  }
  assert.throws(() => E.createGame(people(1)));
  assert.throws(() => E.createGame(people(9)));
});

test('everyone looks at exactly two cards before play starts', () => {
  let s = E.createGame(people(2), {}, () => 0);
  bad(s, 'id0', { type: 'drawDeck' });
  bad(s, 'id0', { type: 'ready' });
  bad(s, 'id0', { type: 'peekInitial', slots: [0] });
  bad(s, 'id0', { type: 'peekInitial', slots: [1, 1] });
  s = ok(s, 'id0', { type: 'peekInitial', slots: [0, 3] });
  assert.equal(E.privateView(s, 'id0').reveal.cards.length, 2);
  assert.equal(E.privateView(s, 'id1').reveal, null);
  bad(s, 'id0', { type: 'peekInitial', slots: [1, 2] });
  s = ok(s, 'id0', { type: 'ready' });
  assert.equal(E.privateView(s, 'id0').reveal, null);
  s = ok(s, 'id1', { type: 'peekInitial', slots: [0, 1] });
  s = ok(s, 'id1', { type: 'ready' });
  assert.equal(s.phase, 'turn');
});

test('only the current player can move, and input is not mutated', () => {
  const s = rig([[1, 2, 3, 4], [1, 2, 3, 4]]);
  const before = JSON.stringify(s);
  bad(s, 'id1', { type: 'drawDeck' }, /not your turn/);
  bad(s, 'stranger', { type: 'drawDeck' });
  draw(s, 'id0');
  assert.equal(JSON.stringify(s), before);
});

test('discard pile cards must be swapped in and give no power', () => {
  let s = rig([[1, 2, 3, 4], [1, 2, 3, 4]], { discard: 9 });
  s = ok(s, 'id0', { type: 'takeDiscard' });
  bad(s, 'id0', { type: 'discardDrawn' }, /must be swapped/);
  s = ok(s, 'id0', { type: 'exchange', slots: [2] });
  assert.deepEqual(s.hands.id0, [1, 2, 9, 4]);
  assert.equal(s.discard.at(-1), 3);
  assert.equal(E.currentPlayerId(s), 'id1');
});

test('a power card swapped into the hand, or thrown out of it, has no power', () => {
  let s = rig([[7, 2, 3, 4], [1, 2, 3, 4]]);
  s = ok(draw(s, 'id0'), 'id0', { type: 'exchange', slots: [0] });
  assert.equal(s.power, null);
  assert.equal(E.currentPlayerId(s), 'id1');
});

test('peek: 7 and 8 show one of your own cards to you only', () => {
  for (const top of [7, 8]) {
    let s = ok(draw(rig([[1, 2, 3, 4], [1, 2, 3, 4]], { top }), 'id0'), 'id0', { type: 'discardDrawn' });
    bad(s, 'id0', { type: 'spy', target: 'id1', slot: 0 });
    s = ok(s, 'id0', { type: 'peek', slot: 2 });
    assert.equal(E.privateView(s, 'id0').reveal.cards[0].value, 3);
    assert.equal(E.privateView(s, 'id1').reveal, null);
    assert.equal(E.currentPlayerId(s), 'id1');
  }
});

test('spy: 9 and 10 show one card of another player', () => {
  for (const top of [9, 10]) {
    let s = ok(draw(rig([[1, 2, 3, 4], [5, 6, 0, 8]], { top }), 'id0'), 'id0', { type: 'discardDrawn' });
    bad(s, 'id0', { type: 'spy', target: 'id0', slot: 0 });
    s = ok(s, 'id0', { type: 'spy', target: 'id1', slot: 2 });
    assert.equal(E.privateView(s, 'id0').reveal.cards[0].value, 0);
    assert.equal(E.privateView(s, 'id1').reveal, null);
  }
});

test('swap: 11 and 12 trade cards blind; a power can be skipped', () => {
  for (const top of [11, 12]) {
    let s = ok(draw(rig([[13, 2, 3, 4], [1, 2, 0, 4]], { top }), 'id0'), 'id0', { type: 'discardDrawn' });
    const skipped = ok(s, 'id0', { type: 'skipPower' });
    assert.equal(E.currentPlayerId(skipped), 'id1');
    s = ok(s, 'id0', { type: 'swap', slot: 0, target: 'id1', targetSlot: 2 });
    assert.equal(s.hands.id0[0], 0);
    assert.equal(s.hands.id1[2], 13);
    assert.equal(E.privateView(s, 'id0').reveal, null);
  }
});

test('matching cards all leave and the new card takes one place', () => {
  let s = draw(rig([[9, 2, 9, 9], [1, 2, 3, 4]], { top: 0 }), 'id0');
  s = ok(s, 'id0', { type: 'exchange', slots: [3, 0, 2] });
  assert.deepEqual(s.hands.id0, [0, 2, null, null]);
  assert.deepEqual(s.discard.slice(-3), [9, 9, 9]);
});

test('a wrong match keeps the cards and adds the drawn one', () => {
  let s = draw(rig([[9, 2, 8, 4], [1, 2, 3, 4]], { top: 1 }), 'id0');
  s = ok(s, 'id0', { type: 'exchange', slots: [0, 2] });
  assert.deepEqual(s.hands.id0, [9, 2, 8, 4, 1]);
  assert.deepEqual(s.events.at(-1).values, [9, 8]);
  assert.equal(E.currentPlayerId(s), 'id1');
});

test('empty draw pile is reshuffled, keeping the top discard', () => {
  let s = rig([[1, 2, 3, 4], [1, 2, 3, 4]]);
  s.deck = []; s.discard = [1, 2, 3];
  s = draw(s, 'id0');
  assert.deepEqual(s.discard, [3]);
  assert.equal(s.deck.length, 1);
});

test('calling CABO gives everyone else exactly one more turn', () => {
  let s = rig([[0, 1, 1, 1], [5, 5, 5, 5], [6, 6, 6, 6]]);
  s = ok(s, 'id0', { type: 'callCabo' });
  s = ok(draw(s, 'id1'), 'id1', { type: 'discardDrawn' });
  bad(s, 'id2', { type: 'callCabo' }, /already/);
  s.deck.push(5);
  s = ok(draw(s, 'id2'), 'id2', { type: 'discardDrawn' });
  assert.equal(s.phase, 'roundEnd');
  assert.deepEqual(s.result.added, { id0: 0, id1: 20, id2: 24 });
});

test('a power used on the last turn resolves before scoring', () => {
  let s = rig([[0, 0, 1, 1], [13, 13, 13, 13]], { top: 11 });
  s = ok(s, 'id0', { type: 'callCabo' });
  s = ok(draw(s, 'id1'), 'id1', { type: 'discardDrawn' });
  assert.equal(s.phase, 'power');
  s = ok(s, 'id1', { type: 'swap', slot: 0, target: 'id0', targetSlot: 0 });
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.result.totals.id0, 15);
});

test('locked caller setting stops swaps with the caller', () => {
  let s = rig([[1, 2, 3, 4], [1, 2, 3, 4]], { top: 12, settings: { protectCaller: true } });
  s = ok(s, 'id0', { type: 'callCabo' });
  s = ok(draw(s, 'id1'), 'id1', { type: 'discardDrawn' });
  bad(s, 'id1', { type: 'swap', slot: 0, target: 'id0', targetSlot: 0 }, /locked/);
});

const finish = (hands, settings, scores) => {
  let s = rig(hands, { settings });
  if (scores) scores.forEach((v, i) => { s.scores[`id${i}`] = v; });
  s = ok(s, 'id0', { type: 'callCabo' });
  for (let i = 1; i < hands.length; i++) s = ok(draw(s, `id${i}`), `id${i}`, { type: 'discardDrawn' });
  if (s.phase === 'power') s = ok(s, s.players[s.turn].id, { type: 'skipPower' });
  return s;
};

test('wrong CABO adds the penalty; lowest scores 0; caller wins a tie', () => {
  assert.deepEqual(finish([[5, 5, 0, 0], [1, 1, 0, 0]]).result.added, { id0: 15, id1: 0 });
  assert.deepEqual(finish([[5, 5, 0, 0], [1, 1, 0, 0]], { penalty: 10 }).result.added, { id0: 20, id1: 0 });
  assert.deepEqual(finish([[1, 1, 0, 0], [1, 1, 0, 0]]).result.added, { id0: 0, id1: 0 });
  assert.deepEqual(finish([[1, 0, 0, 0], [1, 1, 0, 0]], { othersLowestZero: false }).result.added, { id0: 0, id1: 2 });
});

test('kamikaze', () => {
  const s = finish([[1, 1, 1, 1], [12, 13, 12, 13]]);
  assert.deepEqual(s.result.added, { id0: 50, id1: 0 });
  assert.deepEqual(finish([[1, 1, 1, 1], [12, 13, 12, 13]], { kamikaze: false }).result.added, { id0: 0, id1: 50 });
});

test('exactly 100 drops to 50; over 100 ends the game, lowest wins', () => {
  const hands = [[0, 0, 0, 0], [5, 5, 0, 0]];
  const a = finish(hands, {}, [0, 90]);
  assert.equal(a.scores.id1, 50);
  assert.equal(a.phase, 'roundEnd');
  const b = finish(hands, {}, [0, 91]);
  assert.equal(b.phase, 'gameEnd');
  assert.deepEqual(b.result.winners, ['id0']);
  assert.equal(finish(hands, { reset: 'off' }, [0, 90]).scores.id1, 100);
});

test('next round deals again and moves the starting player', () => {
  let s = finish([[0, 0, 0, 0], [5, 5, 0, 0]]);
  s = ok(s, 'id0', { type: 'nextRound' });
  assert.equal(s.round, 2);
  assert.equal(s.starter, 1);
  assert.equal(s.phase, 'peek');
});

test('host tools: play a safe move, remove a player, move a seat', () => {
  let s = rig([[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]]);
  s = E.autoPlay(s, 'id0').state;
  assert.equal(E.currentPlayerId(s), 'id1');
  const removed = E.removePlayer(s, 'id1').state;
  assert.equal(E.currentPlayerId(removed), 'id2');
  assert.equal(removed.players.length, 2);
  assert.ok(E.removePlayer(removed, 'id0').error);
  const moved = E.renamePlayerId(s, 'id1', 'new').state;
  assert.equal(E.currentPlayerId(moved), 'new');
  assert.deepEqual(moved.hands.new, s.hands.id1);
});

test('removing a player during final turns still gives the others theirs', () => {
  for (const gone of ['id1', 'id2', 'id3']) {
    let s = rig([[1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3], [4, 4, 4, 4]]);
    s = ok(s, 'id0', { type: 'callCabo' });
    s = E.autoPlay(s, 'id1').state;              // id1 has had their last turn; id2 is up
    s = E.removePlayer(s, gone).state;
    const turns = [];
    while (s.phase !== 'roundEnd') { const p = E.currentPlayerId(s); turns.push(p); s = E.autoPlay(s, p).state; }
    assert.deepEqual(turns, ['id2', 'id3'].filter((x) => x !== gone));
  }
});

// Random legal play, many games: cards are never lost or copied, and no hidden value leaks.
test('2000 random games stay consistent', () => {
  let rounds = 0;
  for (let game = 0; game < 2000; game++) {
    const rnd = seeded(game + 7);
    const pick = (a) => a[rnd(a.length)];
    let s = E.createGame(people(2 + rnd(7)), { protectCaller: game % 2 === 0 }, rnd);
    for (let step = 0; step < 600 && s.phase !== 'gameEnd'; step++) {
      const slotsOf = (id) => s.hands[id].map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
      let pid = E.currentPlayerId(s), a;
      if (s.phase === 'peek') {
        pid = s.players.find((p) => !s.ready[p.id]).id;
        a = s.peeked[pid] ? { type: 'ready' } : { type: 'peekInitial', slots: slotsOf(pid).slice(0, 2) };
      } else if (s.phase === 'roundEnd') { pid = s.players[0].id; a = { type: 'nextRound' }; rounds++; }
      else if (s.phase === 'turn') {
        a = { type: !s.cabo && rnd(12) === 0 ? 'callCabo' : pick(['drawDeck', 'drawDeck', 'takeDiscard']) };
      } else if (s.phase === 'drawn') {
        const mine = slotsOf(pid);
        const same = mine.filter((i) => s.hands[pid][i] === s.hands[pid][mine[0]]);
        a = s.drawn.from === 'deck' && rnd(2) ? { type: 'discardDrawn' }
          : { type: 'exchange', slots: rnd(10) === 0 ? mine.slice(0, 2) : rnd(2) ? same : [pick(mine)] };
      } else {
        const other = pick(s.players.filter((p) => p.id !== pid)).id;
        a = rnd(5) === 0 ? { type: 'skipPower' }
          : s.power === 'peek' ? { type: 'peek', slot: pick(slotsOf(pid)) }
          : s.power === 'spy' ? { type: 'spy', target: other, slot: pick(slotsOf(other)) }
          : { type: 'swap', slot: pick(slotsOf(pid)), target: other, targetSlot: pick(slotsOf(other)) };
      }
      const r = E.apply(s, pid, a, rnd);
      if (r.error) {
        assert.match(r.error, /no cards left|locked|discard pile is empty/i, `${s.phase} ${a.type}: ${r.error}`);
        r.state = E.apply(s, pid, { type: s.phase === 'power' ? 'skipPower' : 'callCabo' }, rnd).state || E.autoPlay(s, pid, rnd).state;
      }
      s = r.state;
      const total = s.deck.length + s.discard.length + (s.drawn ? 1 : 0)
        + s.players.reduce((n, p) => n + s.hands[p.id].filter((v) => v != null).length, 0);
      assert.equal(total, 52);
      const pub = E.publicView(s);
      if (!['roundEnd', 'gameEnd'].includes(s.phase)) {
        for (const p of pub.players) assert.ok(p.cards.every((c) => c === true || c === null));
        assert.equal(pub.result, null);
        if (s.drawn?.from === 'deck') assert.equal(pub.holding.value, null);
        assert.ok(!('deck' in pub) && !('hands' in pub));
      }
      for (const p of s.players) {
        if (p.id !== E.currentPlayerId(s)) assert.equal(E.privateView(s, p.id).drawn, null);
      }
    }
  }
  assert.ok(rounds > 1000);
});
