// Online rooms, built on a backend (Firebase or the local fake).
//
// rooms/CODE/host            uid of the room creator
// rooms/CODE/seats/UID       { name, at }                 written by that player
// rooms/CODE/online/UID      true / false                 written by that player
// rooms/CODE/public          JSON: what everyone may see   written by host
// rooms/CODE/private/UID     JSON: what UID alone may see  written by host
// rooms/CODE/actions/UID/ID  JSON: a move request          written by UID, removed by host
// rooms/CODE/hostState       JSON: full deck and hands     host only

import * as engine from './engine.js';

export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
export const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 14);

const base = (code) => `rooms/${code}`;
const parse = (s) => (s ? JSON.parse(s) : null);

function watchPresence(backend, code) {
  const path = `${base(code)}/online/${backend.uid}`;
  return backend.onConnected(async (up) => {
    if (!up) return;
    await backend.onDisconnectSet(path, false);
    await backend.set(path, true);
  });
}

export async function createRoom(backend, name) {
  for (let tries = 0; tries < 20; tries++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_LETTERS[engine.secureRandomInt(CODE_LETTERS.length)];
    if (await backend.get(`${base(code)}/host`)) continue;
    await backend.set(`${base(code)}/host`, backend.uid);   // must exist before anything else
    await backend.set(`${base(code)}/seats/${backend.uid}`, { name: cleanName(name), at: Date.now() });
    return code;
  }
  throw new Error('Could not find a free room code. Try again.');
}

// `fresh` is true when the player pressed Join, false for an automatic return.
export async function joinRoom(backend, code, name, { fresh = true } = {}) {
  const host = await backend.get(`${base(code)}/host`);
  if (!host) throw new Error(`There is no room ${code}. Check the letters.`);
  const seat = `${base(code)}/seats/${backend.uid}`;
  // Writing our own seat is what makes us a member, so it has to come before any read.
  // An automatic return keeps the old time, so a player the host removed stays removed.
  const old = await backend.get(seat).catch(() => null);
  await backend.set(seat, { name: cleanName(name), at: !fresh && old ? old.at : Date.now() });
  return { host };
}

// ---------------- every phone (the host too) ----------------
export function createClient(backend, code, onChange) {
  const data = { pub: null, priv: null, online: {}, connected: false, gone: false };
  const emit = () => onChange(data);
  const stops = [
    watchPresence(backend, code),
    backend.onConnected((up) => { data.connected = up; emit(); }),
    backend.onValue(`${base(code)}/host`, (v) => { data.gone = !v; data.hostId = v; emit(); }),
    backend.onValue(`${base(code)}/public`, (v) => { data.pub = parse(v); emit(); }),
    backend.onValue(`${base(code)}/private/${backend.uid}`, (v) => { data.priv = parse(v); emit(); }),
    backend.onValue(`${base(code)}/online`, (v) => { data.online = v || {}; emit(); }),
  ];
  return {
    data,
    send(action) {
      const stamped = data.pub && data.pub.phase !== 'lobby'
        ? { ...action, round: data.pub.round, turnNo: data.pub.turnNo } : action;
      return backend.push(`${base(code)}/actions/${backend.uid}`, JSON.stringify(stamped));
    },
    stop() { stops.forEach((s) => s()); },
  };
}

// ---------------- host only ----------------
export async function createHost(backend, code, { onError = () => {} } = {}) {
  const root = base(code);
  const saved = parse(await backend.get(`${root}/hostState`));
  // Everything the host needs to carry on after a reload lives in this object.
  const host = saved || { game: null, settings: engine.cleanSettings(), ignored: {}, errors: {} };
  let seats = {};
  let queue = Promise.resolve();
  const done = new Set();
  const sent = {};
  const stops = [];

  const seated = () => Object.entries(seats)
    .filter(([id, s]) => host.ignored[id] !== s.at)
    .sort(([a, x], [b, y]) => (b === backend.uid) - (a === backend.uid) || x.at - y.at || a.localeCompare(b))
    .map(([id, s]) => ({ id, name: cleanName(s.name) || 'Player' }));

  const ignore = (id) => { if (seats[id]) host.ignored[id] = seats[id].at; };

  function lobbyPlayers() {
    const used = new Set();
    return seated().slice(0, engine.MAX_PLAYERS).map((p) => {
      let name = p.name;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${p.name} ${n}`;
      used.add(name.toLowerCase());
      return { id: p.id, name };
    });
  }

  function publicState() {
    if (!host.game) return { phase: 'lobby', settings: host.settings, players: lobbyPlayers(), hostId: backend.uid };
    const playing = new Set(host.game.players.map((p) => p.id));
    return {
      ...engine.publicView(host.game),
      hostId: backend.uid,
      waiting: seated().filter((p) => !playing.has(p.id)),
    };
  }

  // One atomic write: saved state, public view, each private view, and the consumed request.
  async function commit(consumed) {
    const values = {};
    if (consumed) values[consumed] = null;
    values[`${root}/hostState`] = JSON.stringify(host);
    values[`${root}/public`] = JSON.stringify(publicState());
    const ids = new Set([...Object.keys(seats), ...(host.game ? host.game.players.map((p) => p.id) : [])]);
    for (const id of ids) {
      const inGame = host.game && host.game.players.some((p) => p.id === id);
      const view = JSON.stringify({ ...(inGame ? engine.privateView(host.game, id) : {}), error: host.errors[id] || null });
      if (sent[id] !== view) { values[`${root}/private/${id}`] = view; sent[id] = view; }
    }
    try {
      await backend.update(values);
    } catch (e) {
      for (const id of Object.keys(sent)) delete sent[id];
      onError(e);
    }
  }

  const enqueue = (job) => { queue = queue.then(job).catch(onError); return queue; };

  function handle(uid, key, text) {
    const path = `${root}/actions/${uid}/${key}`;
    if (done.has(path)) return;
    done.add(path);
    enqueue(async () => {
      let action = null;
      try { action = JSON.parse(text); } catch { /* ignored below */ }
      let error = null;
      if (action && host.game) {
        const stale = action.type !== 'ack'
          && (action.round !== host.game.round || action.turnNo !== host.game.turnNo);
        if (!stale) {
          const r = action.type === 'nextRound' && uid !== backend.uid
            ? { error: 'Only the host can start the next round.' }
            : engine.apply(host.game, uid, action);
          if (r.state) host.game = r.state; else error = r.error;
        }
      }
      if (error) host.errors[uid] = { text: error, n: (host.errors[uid]?.n || 0) + 1 };
      commit(path);   // not awaited: Firebase applies it locally at once, even while offline
    });
  }

  const change = (fn) => enqueue(async () => {
    const error = fn();
    if (error) onError(new Error(error));
    commit();
  });

  const hostSide = {
    setSettings: (s) => change(() => { host.settings = engine.cleanSettings({ ...host.settings, ...s }); }),
    startGame: () => change(() => {
      const players = lobbyPlayers();
      if (players.length < engine.MIN_PLAYERS) return 'You need at least 2 players.';
      host.game = engine.createGame(players, host.settings);
      host.errors = {};
      return null;
    }),
    backToLobby: () => change(() => { host.game = null; }),
    // Lobby: take someone off the list. In a game: play their move for them, or remove them.
    kick: (id) => change(() => {
      if (id === backend.uid) return 'The host cannot be removed.';
      if (host.game) {
        if (!host.game.players.some((p) => p.id === id)) { ignore(id); return null; }
        const r = engine.removePlayer(host.game, id);
        if (r.error) return r.error;
        host.game = r.state;
      }
      ignore(id);
      return null;
    }),
    skip: (id) => change(() => {
      if (!host.game) return null;
      const r = engine.autoPlay(host.game, id);
      if (r.error) return r.error;
      host.game = r.state;
      return null;
    }),
    giveSeat: (newId, oldId) => change(() => {
      if (!host.game || oldId === backend.uid) return 'That seat cannot be moved.';
      if (host.game.players.some((p) => p.id === newId)) return 'They already have a seat.';
      host.game = engine.renamePlayerId(host.game, oldId, newId).state;
      ignore(oldId);
      return null;
    }),
    async endRoom() {
      stops.forEach((s) => s());
      await queue;
      const values = {};
      // The rules let the host delete moves one at a time, not a whole player's list.
      const pending = (await backend.get(`${root}/actions`)) || {};
      for (const [uid, list] of Object.entries(pending)) {
        for (const key of Object.keys(list)) values[`${root}/actions/${uid}/${key}`] = null;
      }
      for (const uid of Object.keys(seats)) {
        for (const node of ['seats', 'private']) values[`${root}/${node}/${uid}`] = null;
      }
      values[`${root}/public`] = null;
      values[`${root}/hostState`] = null;
      await backend.update(values);
      await backend.set(`${root}/host`, null);
    },
    stop() { stops.forEach((s) => s()); },
    idle: () => queue,
  };

  stops.push(backend.onValue(`${root}/seats`, (v) => {
    seats = v || {};
    enqueue(async () => { commit(); });
  }));
  stops.push(backend.onValue(`${root}/actions`, (v) => {
    for (const [uid, list] of Object.entries(v || {})) {
      for (const key of Object.keys(list).sort()) handle(uid, key, list[key]);
    }
  }));
  return hostSide;
}
