// Drawing the screen. Nothing here talks to the network or decides rules.
import { powerOf } from './engine.js';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(9)) if (c != null && c !== false) el.append(c);
  return el;
}

export const button = (label, onclick, cls = '', attrs = {}) =>
  h('button', { type: 'button', class: `btn ${cls}`, onclick, ...attrs }, label);

const POWER_WORD = { peek: 'Peek', spy: 'Spy', swap: 'Swap' };

// value: number = face up, true = face down, null = empty space.
export function card(value, { onclick, selected, highlight, label, size = '' } = {}) {
  const cls = ['card', size];
  const inside = [];
  let text;
  if (value == null) { cls.push('empty'); text = 'empty space'; }
  else if (value === true) { cls.push('back'); text = 'face-down card'; }
  else {
    const power = powerOf(value);
    cls.push('face', value <= 4 ? 'low' : value <= 6 ? 'mid' : power || 'high');
    inside.push(h('b', {}, String(value)));
    if (power) inside.push(h('small', {}, POWER_WORD[power]));
    text = `${value}${power ? ` ${POWER_WORD[power]}` : ''}`;
  }
  if (selected) cls.push('selected');
  if (highlight) cls.push('hl');
  if (onclick) cls.push('tappable');
  return h(onclick ? 'button' : 'div', {
    class: cls.join(' '), onclick, type: onclick ? 'button' : null,
    'aria-label': label ? `${label}: ${text}` : text,
  }, inside);
}

export function namer(players, me) {
  return (id) => (id === me ? 'You' : players.find((p) => p.id === id)?.name || 'Someone');
}

export function eventText(e, name, me) {
  if (!e) return '';
  const who = e.by ? name(e.by) : '';
  const v = (you, they) => (e.by === me ? you : they);
  const their = (id) => (id === me ? 'your' : `${name(id)}'s`);
  const pos = (s) => `card ${s + 1}`;
  switch (e.type) {
    case 'deal': return `Round ${e.round}: cards dealt.`;
    case 'start': return `${who} ${v('start', 'starts')}.`;
    case 'drawDeck': return `${who} drew from the deck.`;
    case 'takeDiscard': return `${who} took the ${e.value} from the discard pile.`;
    case 'discard': return `${who} discarded a ${e.value}.`;
    case 'exchange': return e.values.length > 1
      ? `${who} matched ${e.values.length} cards (${e.values.join(', ')}) and swapped them all for one!`
      : `${who} swapped ${pos(e.slots[0])}, throwing out a ${e.values[0]}.`;
    case 'mismatch': return `No match! ${who} flipped ${e.values.join(' and ')} and ${v('keep', 'keeps')} them, plus one more card.`;
    case 'peek': return `${who} peeked at ${e.by === me ? 'your' : 'their'} own ${pos(e.slot)}.`;
    case 'spy': return `${who} spied on ${their(e.target)} ${pos(e.slot)}.`;
    case 'swap': return `${who} swapped ${e.by === me ? 'your' : 'their'} ${pos(e.slot)} with ${their(e.target)} ${pos(e.targetSlot)}.`;
    case 'cabo': return `${who} called CABO! Everyone else gets one last turn.`;
    case 'reshuffle': return 'The discard pile was shuffled into a new deck.';
    case 'left': return `${e.name} left the game.`;
    case 'roundEnd': return 'Round over.';
    default: return '';
  }
}

// Cards touched by the latest move, as "playerId:slot".
function touched(events) {
  const out = new Set();
  const e = [...events].reverse().find((x) => !['start', 'reshuffle'].includes(x.type));
  if (!e) return out;
  if (e.type === 'swap') { out.add(`${e.by}:${e.slot}`); out.add(`${e.target}:${e.targetSlot}`); }
  if (e.type === 'exchange') out.add(`${e.by}:${e.slots[0]}`);
  if (e.type === 'mismatch') [...e.slots, e.added].forEach((s) => out.add(`${e.by}:${s}`));
  if (e.type === 'peek') out.add(`${e.by}:${e.slot}`);
  if (e.type === 'spy') out.add(`${e.target}:${e.slot}`);
  return out;
}

// ----------------------------------------------------------------
// The table. `sel` holds half-made choices and belongs to the caller.
// m = { pub, priv, me, online, offline, sel, busy, send, confirm, redraw }
export function tableView(m) {
  const { pub, priv, me, sel, send, redraw } = m;
  const name = namer(pub.players, me);
  const myIndex = pub.players.findIndex((p) => p.id === me);
  const mine = pub.players[myIndex];
  const others = [...pub.players.slice(myIndex + 1), ...pub.players.slice(0, Math.max(myIndex, 0))];
  const myTurn = pub.current === me && !m.busy;
  const hl = touched(pub.events);
  const reveal = priv.reveal?.kind === 'initial' ? priv.reveal : null;
  const shown = new Map((reveal?.cards || []).map((c) => [`${c.pid}:${c.slot}`, c.value]));
  const locked = (p) => pub.settings.protectCaller && pub.cabo === p.id;
  const choosingPeek = pub.phase === 'peek' && !priv.peeked && !m.busy;
  const exchanging = myTurn && pub.phase === 'drawn';
  const power = myTurn && pub.phase === 'power' ? pub.power : null;
  sel.slots ||= [];

  const toggle = (slot, max) => {
    const i = sel.slots.indexOf(slot);
    if (i >= 0) sel.slots.splice(i, 1); else sel.slots.push(slot);
    if (sel.slots.length > max) sel.slots.shift();
    redraw();
  };

  function myCardTap(slot) {
    if (choosingPeek) {
      toggle(slot, 2);
      if (sel.slots.length === 2) send({ type: 'peekInitial', slots: sel.slots.slice() });
    } else if (exchanging) toggle(slot, 99);
    else if (power === 'peek') send({ type: 'peek', slot });
    else if (power === 'swap') { sel.mine = sel.mine === slot ? null : slot; redraw(); }
  }

  function theirCardTap(p, slot) {
    if (power === 'spy') send({ type: 'spy', target: p.id, slot });
    else if (power === 'swap' && !locked(p)) { sel.theirs = { id: p.id, slot }; redraw(); }
  }

  const badges = (p) => [
    pub.cabo === p.id && h('span', { class: 'badge cabo' }, 'CABO'),
    pub.phase === 'peek' && h('span', { class: `badge ${p.ready ? 'ok' : ''}` }, p.ready ? 'ready' : 'looking'),
    !m.offline && m.online[p.id] === false && h('span', { class: 'badge off' }, 'away'),
  ];

  const opponent = (p) => h('section', { class: `player ${pub.current === p.id ? 'turn' : ''}`, 'data-player': p.id },
    h('header', {}, h('span', { class: 'pname' }, p.name), badges(p), h('span', { class: 'score' }, String(p.score))),
    h('div', { class: 'hand' }, p.cards.map((v, slot) => card(v, {
      size: 'mini',
      label: `${p.name} card ${slot + 1}`,
      highlight: hl.has(`${p.id}:${slot}`),
      selected: sel.theirs?.id === p.id && sel.theirs.slot === slot,
      onclick: v != null && (power === 'spy' || (power === 'swap' && !locked(p))) ? () => theirCardTap(p, slot) : null,
    }))));

  const canTapMine = choosingPeek || exchanging || power === 'peek' || power === 'swap';
  const myCards = mine && h('section', { class: `player mine ${pub.current === me ? 'turn' : ''}`, 'data-player': me },
    h('header', {}, h('span', { class: 'pname' }, m.offline ? `${mine.name} (you)` : 'You'), badges(mine),
      h('span', { class: 'score' }, `${mine.score} pts`)),
    h('div', { class: `hand ${mine.cards.length > 4 ? 'many' : ''}` }, mine.cards.map((v, slot) =>
      h('div', { class: 'slot' },
        card(shown.has(`${me}:${slot}`) ? shown.get(`${me}:${slot}`) : v, {
          label: `Your card ${slot + 1}`,
          highlight: hl.has(`${me}:${slot}`),
          selected: (exchanging || choosingPeek) ? sel.slots.includes(slot) : power === 'swap' && sel.mine === slot,
          onclick: canTapMine && v != null ? () => myCardTap(slot) : null,
        }),
        h('span', { class: 'num' }, String(slot + 1))))));

  // Middle of the table
  const canDraw = myTurn && pub.phase === 'turn';
  let held = null;
  if (pub.holding) {
    const value = pub.current === me ? priv.drawn : pub.holding.value;
    held = h('div', { class: 'pile held' }, card(value ?? true, { label: 'Card in hand' }),
      h('span', {}, pub.current === me ? 'Your card' : `${name(pub.current)}'s card`));
  }
  const piles = h('div', { class: 'piles' },
    h('div', { class: 'pile' },
      card(pub.deckCount || pub.discardCount > 1 ? true : null, { label: 'Deck', onclick: canDraw ? () => send({ type: 'drawDeck' }) : null }),
      h('span', {}, `Deck ${pub.deckCount}`)),
    h('div', { class: 'pile' },
      card(pub.discardTop, { label: 'Discard pile', onclick: canDraw && pub.discardTop != null ? () => send({ type: 'takeDiscard' }) : null }),
      h('span', {}, 'Discard')),
    held);

  // Words and buttons
  let prompt = '';
  const actions = [];
  const turnName = pub.current ? name(pub.current) : '';
  if (pub.phase === 'peek') {
    if (!priv.peeked) prompt = 'Tap 2 of your cards to look at them.';
    else if (reveal) {
      prompt = 'Memorise them. They will not be shown again.';
      actions.push(button('Got it, hide them', () => send({ type: 'ready' }), 'primary', { disabled: m.busy }));
    } else prompt = 'Waiting for everyone to look…';
  } else if (pub.current !== me) {
    prompt = `${turnName}'s turn.`;
  } else if (pub.phase === 'turn') {
    prompt = 'Your turn: tap the deck or the discard pile.';
    if (!pub.cabo) {
      actions.push(button('Call CABO', async () => {
        if (await m.confirm('Call CABO?', 'You skip drawing. Everyone else gets one more turn, then all cards are shown.', 'Call CABO')) {
          send({ type: 'callCabo' });
        }
      }, 'danger', { disabled: m.busy }));
    }
  } else if (pub.phase === 'drawn') {
    const n = sel.slots.length;
    prompt = pub.holding.from === 'discard'
      ? 'Tap the card(s) to replace with it.'
      : 'Tap card(s) to replace, or discard it.';
    actions.push(button(n > 1 ? `Swap ${n} matching cards` : 'Swap', async () => {
      if (n > 1 && !(await m.confirm(`Are all ${n} the same number?`,
        'If they are, they all go and your new card takes one place. If not, everyone sees them, you keep them AND the new card.', 'Flip them'))) return;
      send({ type: 'exchange', slots: sel.slots.slice() });
    }, 'primary', { disabled: !n || m.busy }));
    if (pub.holding.from === 'deck') {
      const p = priv.drawn == null ? null : powerOf(priv.drawn);
      actions.push(button(p ? `Discard & ${POWER_WORD[p]}` : 'Discard', () => send({ type: 'discardDrawn' }), '', { disabled: m.busy }));
    }
  } else if (pub.phase === 'power') {
    if (pub.power === 'peek') prompt = 'PEEK: tap one of your cards.';
    if (pub.power === 'spy') prompt = "SPY: tap another player's card.";
    if (pub.power === 'swap') {
      prompt = 'SWAP: tap one of yours and one of theirs. No looking!';
      actions.push(button('Swap them', () => send({ type: 'swap', slot: sel.mine, target: sel.theirs.id, targetSlot: sel.theirs.slot }),
        'primary', { disabled: sel.mine == null || !sel.theirs || m.busy }));
    }
    actions.push(button('Skip', () => send({ type: 'skipPower' }), '', { disabled: m.busy }));
  }

  const recent = pub.events.slice(-2).map((e) => eventText(e, name, me)).filter(Boolean);
  return h('div', { class: `table n${pub.players.length}` },
    h('div', { class: 'others' }, others.map(opponent)),
    piles,
    h('div', { class: 'log', 'aria-live': 'polite' }, recent.map((t) => h('p', {}, t))),
    myCards,
    h('p', { class: `prompt ${pub.current === me ? 'go' : ''}` }, prompt),
    h('div', { class: 'actions' }, actions));
}

export function revealView(priv, pub, me, onDone) {
  const c = priv.reveal.cards[0];
  const owner = c.pid === me ? 'Your' : `${namer(pub.players, me)(c.pid)}'s`;
  return h('div', { class: 'overlay' }, h('div', { class: 'sheet center' },
    h('h2', {}, `${owner} card ${c.slot + 1}`),
    card(c.value, { size: 'big' }),
    h('p', {}, 'Only you can see this. Memorise it!'),
    button('Got it', onDone, 'primary')));
}

export function resultView(pub, me, controls) {
  const r = pub.result;
  const name = namer(pub.players, me);
  const over = pub.phase === 'gameEnd';
  const notes = [];
  if (r.kamikaze.length) notes.push(`KAMIKAZE by ${r.kamikaze.map(name).join(' and ')}! Everyone else gets 50.`);
  if (r.caller) notes.push(`${name(r.caller)} called CABO.`);
  for (const id of r.resets) notes.push(`${name(id)} hit exactly 100: back to 50!`);
  const rows = over ? [...pub.players].sort((a, b) => a.score - b.score) : pub.players;
  return h('div', { class: 'results' },
    h('h2', {}, over
      ? `🏆 ${r.winners.map(name).join(' & ')} ${r.winners.length === 1 && r.winners[0] !== me ? 'wins' : 'win'}!`
      : `Round ${r.round} scores`),
    notes.map((n) => h('p', { class: 'note' }, n)),
    rows.map((p) => h('section', { class: 'player' },
      h('header', {}, h('span', { class: 'pname' }, p.id === me ? `${p.name} (you)` : p.name),
        h('span', { class: 'score' }, p.id in r.added ? `+${r.added[p.id]} → ${p.score}` : String(p.score))),
      h('div', { class: 'hand' }, p.cards.filter((v) => v != null).map((v) => card(v, { size: 'mini' })),
        h('span', { class: 'sum' }, p.id in r.totals ? `= ${r.totals[p.id]}` : '')))),
    pub.history.length > 1 && historyTable(pub),
    h('div', { class: 'actions' }, controls));
}

export function historyTable(pub) {
  return h('div', { class: 'history' }, h('table', {},
    h('tr', {}, h('th', {}, 'Round'), pub.players.map((p) => h('th', {}, p.name.slice(0, 5)))),
    pub.history.map((r) => h('tr', {}, h('td', {}, String(r.round)), pub.players.map((p) =>
      h('td', { class: r.caller === p.id ? 'caller' : null }, p.id in r.added ? String(r.added[p.id]) : '–'))))));
}
