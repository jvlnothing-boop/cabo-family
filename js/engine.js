// Pure rules engine: no screen, no network, no storage.
// apply(state, playerId, action) returns { state } or { error }. The input is never changed.

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;

export const DEFAULT_SETTINGS = Object.freeze({
  kamikaze: true,        // two 12s + two 13s: you score 0, everyone else 50
  reset: 'every',        // exactly 100 becomes 50: 'every' time | 'once' | 'off'
  penalty: 5,            // added to a Cabo caller who is not lowest
  othersLowestZero: true,// a lowest hand scores 0 even if that player did not call
  protectCaller: false,  // caller's cards cannot be swapped after calling
});

export function cleanSettings(s = {}) {
  const d = DEFAULT_SETTINGS;
  const bool = (k) => (typeof s[k] === 'boolean' ? s[k] : d[k]);
  return {
    kamikaze: bool('kamikaze'),
    reset: ['every', 'once', 'off'].includes(s.reset) ? s.reset : d.reset,
    penalty: [5, 10].includes(s.penalty) ? s.penalty : d.penalty,
    othersLowestZero: bool('othersLowestZero'),
    protectCaller: bool('protectCaller'),
  };
}

export function buildDeck() {
  const deck = [0, 0, 13, 13];
  for (let v = 1; v <= 12; v++) deck.push(v, v, v, v);
  return deck;
}

export function powerOf(value) {
  if (value === 7 || value === 8) return 'peek';
  if (value === 9 || value === 10) return 'spy';
  if (value === 11 || value === 12) return 'swap';
  return null;
}

// Uniform integer in [0, n) from the platform's secure generator, without modulo bias.
export function secureRandomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do globalThis.crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

export function shuffle(array, randomInt = secureRandomInt) {
  const a = array.slice();
  for (let i = a.length - 1; i > 0; i--) {   // Fisher-Yates
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const clone = (x) => JSON.parse(JSON.stringify(x));

export function createGame(players, settings, randomInt = secureRandomInt) {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new Error(`Cabo needs ${MIN_PLAYERS} to ${MAX_PLAYERS} players.`);
  }
  if (new Set(players.map((p) => p.id)).size !== players.length) throw new Error('Duplicate player.');
  const state = {
    settings: cleanSettings(settings),
    players: players.map((p) => ({ id: p.id, name: p.name })),
    scores: {}, resetUsed: {}, history: [],
    round: 0, starter: randomInt(players.length),
    eventNo: 0, events: [],
  };
  for (const p of state.players) state.scores[p.id] = 0;
  deal(state, randomInt);
  return state;
}

function deal(state, randomInt) {
  state.round += 1;
  state.deck = shuffle(buildDeck(), randomInt);
  state.hands = {};
  for (const p of state.players) state.hands[p.id] = [];
  for (let i = 0; i < 4; i++) for (const p of state.players) state.hands[p.id].push(state.deck.pop());
  state.discard = [state.deck.pop()];
  state.phase = 'peek';
  state.turn = state.starter % state.players.length;
  state.turnNo = 0;
  state.drawn = null;
  state.power = null;
  state.cabo = null;
  state.peeked = {};          // id -> true once they have looked at two cards
  state.ready = {};           // id -> true once they have hidden them again
  state.reveals = {};         // id -> private things only that player may see
  state.result = null;
  event(state, { type: 'deal', round: state.round });
}

function event(state, e) {
  state.eventNo += 1;
  state.events.push({ n: state.eventNo, ...e });
  if (state.events.length > 12) state.events.shift();
}

const has = (state, pid, slot) =>
  Number.isInteger(slot) && slot >= 0 && state.hands[pid] && state.hands[pid][slot] != null;

const fail = (error) => ({ error });

export function currentPlayerId(state) {
  return ['turn', 'drawn', 'power'].includes(state.phase) ? state.players[state.turn].id : null;
}

export function apply(input, pid, action, randomInt = secureRandomInt) {
  if (!action || typeof action.type !== 'string') return fail('Unknown move.');
  if (!input.players.some((p) => p.id === pid)) return fail('You are not in this game.');
  const state = clone(input);
  const error = run(state, pid, action, randomInt);
  return error ? fail(error) : { state };
}

function run(state, pid, action, randomInt) {
  const type = action.type;

  if (type === 'ack') { delete state.reveals[pid]; return null; }

  if (type === 'peekInitial') {
    if (state.phase !== 'peek') return 'The starting look is over.';
    if (state.peeked[pid]) return 'You already looked at two cards.';
    const slots = action.slots;
    if (!Array.isArray(slots) || slots.length !== 2 || slots[0] === slots[1]
        || !slots.every((s) => has(state, pid, s))) return 'Pick exactly two of your cards.';
    state.peeked[pid] = true;
    state.reveals[pid] = { kind: 'initial', cards: slots.map((s) => ({ pid, slot: s, value: state.hands[pid][s] })) };
    return null;
  }

  if (type === 'ready') {
    if (state.phase !== 'peek') return 'The round has already started.';
    if (!state.peeked[pid]) return 'Look at two of your cards first.';
    delete state.reveals[pid];
    state.ready[pid] = true;
    startIfReady(state);
    return null;
  }

  if (type === 'nextRound') {
    if (state.phase !== 'roundEnd') return 'The round is not over.';
    state.starter = (state.starter + 1) % state.players.length;
    deal(state, randomInt);
    return null;
  }

  if (currentPlayerId(state) !== pid) return 'It is not your turn.';

  // Making a move means you have finished looking at whatever you were shown earlier.
  delete state.reveals[pid];

  switch (type) {
    case 'drawDeck': {
      if (state.phase !== 'turn') return 'You already have a card.';
      const value = drawCard(state, randomInt);
      if (value == null) return 'There are no cards left to draw. Take the discard or call Cabo.';
      state.drawn = { value, from: 'deck' };
      state.phase = 'drawn';
      event(state, { type: 'drawDeck', by: pid });
      return null;
    }
    case 'takeDiscard': {
      if (state.phase !== 'turn') return 'You already have a card.';
      if (!state.discard.length) return 'The discard pile is empty.';
      state.drawn = { value: state.discard.pop(), from: 'discard' };
      state.phase = 'drawn';
      event(state, { type: 'takeDiscard', by: pid, value: state.drawn.value });
      return null;
    }
    case 'callCabo': {
      if (state.phase !== 'turn') return 'Cabo can only be called instead of drawing.';
      if (state.cabo) return 'Cabo has already been called.';
      state.cabo = { by: pid, left: state.players.length - 1 };
      event(state, { type: 'cabo', by: pid });
      state.turn = (state.turn + 1) % state.players.length;
      state.turnNo += 1;
      return null;
    }
    case 'discardDrawn': {
      if (state.phase !== 'drawn') return 'Draw a card first.';
      if (state.drawn.from !== 'deck') return 'A card from the discard pile must be swapped into your hand.';
      const value = state.drawn.value;
      state.discard.push(value);
      state.drawn = null;
      const power = powerOf(value);
      event(state, { type: 'discard', by: pid, value });
      if (power) { state.phase = 'power'; state.power = power; } else endTurn(state);
      return null;
    }
    case 'exchange':
      return exchange(state, pid, action.slots);
    case 'skipPower': {
      if (state.phase !== 'power') return 'There is no power to skip.';
      endTurn(state);
      return null;
    }
    case 'peek': {
      if (state.phase !== 'power' || state.power !== 'peek') return 'You cannot peek now.';
      if (!has(state, pid, action.slot)) return 'Pick one of your own cards.';
      state.reveals[pid] = { kind: 'peek', cards: [{ pid, slot: action.slot, value: state.hands[pid][action.slot] }] };
      event(state, { type: 'peek', by: pid, slot: action.slot });
      endTurn(state);
      return null;
    }
    case 'spy': {
      if (state.phase !== 'power' || state.power !== 'spy') return 'You cannot spy now.';
      const t = action.target;
      if (t === pid || !has(state, t, action.slot)) return "Pick another player's card.";
      state.reveals[pid] = { kind: 'spy', cards: [{ pid: t, slot: action.slot, value: state.hands[t][action.slot] }] };
      event(state, { type: 'spy', by: pid, target: t, slot: action.slot });
      endTurn(state);
      return null;
    }
    case 'swap': {
      if (state.phase !== 'power' || state.power !== 'swap') return 'You cannot swap now.';
      const t = action.target;
      if (!has(state, pid, action.slot)) return 'Pick one of your own cards.';
      if (t === pid || !has(state, t, action.targetSlot)) return "Pick another player's card.";
      if (state.settings.protectCaller && state.cabo && state.cabo.by === t) {
        return 'That player called Cabo, so their cards are locked.';
      }
      const mine = state.hands[pid];
      const theirs = state.hands[t];
      [mine[action.slot], theirs[action.targetSlot]] = [theirs[action.targetSlot], mine[action.slot]];
      event(state, { type: 'swap', by: pid, slot: action.slot, target: t, targetSlot: action.targetSlot });
      endTurn(state);
      return null;
    }
    default:
      return 'Unknown move.';
  }
}

// Exchange the card in hand for one card, or for several cards claimed to match.
function exchange(state, pid, slots) {
  if (state.phase !== 'drawn') return 'Draw a card first.';
  const hand = state.hands[pid];
  if (!Array.isArray(slots) || slots.length < 1 || new Set(slots).size !== slots.length
      || !slots.every((s) => has(state, pid, s))) return 'Pick one or more of your own cards.';
  const sorted = slots.slice().sort((a, b) => a - b);
  const values = sorted.map((s) => hand[s]);
  const { value, from } = state.drawn;

  if (values.every((v) => v === values[0])) {
    hand[sorted[0]] = value;
    for (const s of sorted.slice(1)) hand[s] = null;
    state.discard.push(...values);
    event(state, { type: 'exchange', by: pid, slots: sorted, values, from });
  } else {
    // Wrong match: the cards stay where they are and the new card joins the hand.
    const gap = hand.indexOf(null);
    const slot = gap === -1 ? hand.length : gap;
    hand[slot] = value;
    event(state, { type: 'mismatch', by: pid, slots: sorted, values, added: slot, from });
  }
  while (hand.length > 4 && hand[hand.length - 1] == null) hand.pop();
  state.drawn = null;
  endTurn(state);
  return null;
}

// The next card from the draw pile, reshuffling the discards (all but the top) when it runs out.
function drawCard(state, randomInt) {
  if (!state.deck.length) {
    if (state.discard.length < 2) return null;
    const top = state.discard.pop();
    state.deck = shuffle(state.discard, randomInt);
    state.discard = [top];
    event(state, { type: 'reshuffle' });
  }
  return state.deck.pop();
}

function startIfReady(state) {
  if (state.phase === 'peek' && state.players.every((p) => state.ready[p.id])) {
    state.phase = 'turn';
    event(state, { type: 'start', by: state.players[state.turn].id });
  }
}

function endTurn(state) {
  state.power = null;
  state.drawn = null;
  if (state.cabo && state.players[state.turn].id !== state.cabo.by) state.cabo.left -= 1;
  if (state.cabo && state.cabo.left <= 0) return scoreRound(state);
  state.turn = (state.turn + 1) % state.players.length;
  state.turnNo += 1;
  state.phase = 'turn';
}

export function handTotal(hand) {
  return hand.reduce((sum, v) => sum + (v == null ? 0 : v), 0);
}

export function isKamikaze(hand) {
  return hand.filter((v) => v != null).sort((a, b) => a - b).join() === '12,12,13,13';
}

function scoreRound(state) {
  const { settings, players, hands } = state;
  const caller = state.cabo ? state.cabo.by : null;
  const totals = {};
  for (const p of players) totals[p.id] = handTotal(hands[p.id]);
  const lowest = Math.min(...Object.values(totals));
  const kamikaze = settings.kamikaze ? players.filter((p) => isKamikaze(hands[p.id])).map((p) => p.id) : [];
  const added = {};
  for (const p of players) {
    const id = p.id;
    if (kamikaze.length) added[id] = kamikaze.includes(id) ? 0 : 50;
    else if (totals[id] === lowest && (id === caller || settings.othersLowestZero)) added[id] = 0;
    else added[id] = totals[id] + (id === caller && totals[id] !== lowest ? settings.penalty : 0);
  }
  const resets = [];
  for (const p of players) {
    state.scores[p.id] += added[p.id];
    const allowed = settings.reset === 'every' || (settings.reset === 'once' && !state.resetUsed[p.id]);
    if (state.scores[p.id] === 100 && allowed) {
      state.scores[p.id] = 50;
      state.resetUsed[p.id] = true;
      resets.push(p.id);
    }
  }
  state.result = {
    round: state.round, caller, totals, added, kamikaze, resets,
    scores: { ...state.scores },
  };
  state.history.push(state.result);
  state.turnNo += 1;
  finishIfOver(state);
  event(state, { type: 'roundEnd' });
}

function finishIfOver(state) {
  const all = state.players.map((p) => state.scores[p.id]);
  if (all.some((s) => s > 100)) {
    const best = Math.min(...all);
    state.result.winners = state.players.filter((p) => state.scores[p.id] === best).map((p) => p.id);
    state.phase = 'gameEnd';
  } else state.phase = 'roundEnd';
}

// Host tool: play the safest possible move for someone who cannot (lost phone, dead battery).
export function autoPlay(state, pid, randomInt = secureRandomInt) {
  let s = state;
  const step = (action) => {
    const r = apply(s, pid, action, randomInt);
    if (r.error) return false;
    s = r.state;
    return true;
  };
  if (s.phase === 'peek') {
    if (s.ready[pid]) return { error: 'That player is already ready.' };
    if (!s.peeked[pid]) step({ type: 'peekInitial', slots: [0, 1] });
    step({ type: 'ready' });
  } else {
    if (currentPlayerId(s) !== pid) return { error: 'It is not that player\'s turn.' };
    if (s.phase === 'turn' && !step({ type: 'drawDeck' }) && !step({ type: 'takeDiscard' })) step({ type: 'callCabo' });
    if (s.phase === 'drawn' && currentPlayerId(s) === pid) {
      if (s.drawn.from === 'deck') step({ type: 'discardDrawn' });
      else step({ type: 'exchange', slots: [s.hands[pid].findIndex((v) => v != null)] });
    }
    if (s.phase === 'power' && currentPlayerId(s) === pid) step({ type: 'skipPower' });
  }
  return { state: s };
}

// Host tool: take someone out of a game in progress.
export function removePlayer(input, pid) {
  const state = clone(input);
  const i = state.players.findIndex((p) => p.id === pid);
  if (i < 0) return { error: 'No such player.' };
  if (state.players.length <= MIN_PLAYERS) return { error: 'At least two players are needed.' };
  const [gone] = state.players.splice(i, 1);
  const inRound = !['roundEnd', 'gameEnd'].includes(state.phase);
  if (inRound) {
    const wasTurn = state.turn === i;
    state.discard.unshift(...state.hands[pid].filter((v) => v != null));
    if (wasTurn && state.drawn) state.discard.unshift(state.drawn.value);
    if (state.cabo) {
      if (state.cabo.by === pid) state.cabo = null;
      else {
        // Did this player still have their final turn to come?
        const n = state.players.length + 1;
        const callerAt = [...state.players.slice(0, i), gone, ...state.players.slice(i)].findIndex((p) => p.id === state.cabo.by);
        const offset = (x) => (x - callerAt + n) % n;
        if (offset(i) >= offset(state.turn)) state.cabo.left -= 1;
      }
    }
    if (i < state.turn) state.turn -= 1;
    state.turn %= state.players.length;
    if (wasTurn && state.phase !== 'peek') {
      state.drawn = null;
      state.power = null;
      state.phase = 'turn';
      state.turnNo += 1;
    }
  }
  if (i < state.starter) state.starter -= 1;
  state.starter %= state.players.length;
  for (const k of ['hands', 'scores', 'resetUsed', 'peeked', 'ready', 'reveals']) delete state[k][pid];
  event(state, { type: 'left', name: gone.name });
  if (inRound) {
    if (state.cabo && state.cabo.left <= 0) scoreRound(state);
    else startIfReady(state);
  }
  return { state };
}

// Host tool: hand a seat to a new device (someone's phone changed identity).
export function renamePlayerId(input, oldId, newId) {
  const state = JSON.parse(JSON.stringify(input).split(JSON.stringify(oldId)).join(JSON.stringify(newId)));
  return { state };
}

// Everything every phone may see. No hidden card value is ever included.
export function publicView(state) {
  const over = state.phase === 'roundEnd' || state.phase === 'gameEnd';
  return {
    phase: state.phase,
    settings: state.settings,
    round: state.round,
    turnNo: state.turnNo,
    current: currentPlayerId(state),
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      score: state.scores[p.id],
      // true = a face-down card, null = empty space, number = face up (round over only)
      cards: (state.hands[p.id] || []).map((v) => (v == null ? null : over ? v : true)),
      ready: !!state.ready[p.id],
    })),
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    discardTop: state.discard.length ? state.discard[state.discard.length - 1] : null,
    holding: state.drawn
      ? { from: state.drawn.from, value: state.drawn.from === 'discard' ? state.drawn.value : null }
      : null,
    power: state.power,
    cabo: state.cabo ? state.cabo.by : null,
    events: state.events,
    result: over ? state.result : null,
    history: state.history,
  };
}

// What one player, and only that player, may see in addition.
export function privateView(state, pid) {
  return {
    drawn: state.drawn && currentPlayerId(state) === pid ? state.drawn.value : null,
    reveal: state.reveals[pid] || null,
    peeked: !!state.peeked[pid],
  };
}
