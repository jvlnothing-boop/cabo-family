// Local fake of the connection layer, for testing. No security rules and no internet:
// the "database" is an object in memory, or localStorage shared between tabs.

export function createLocalStore({ storage = null, key = 'cabo-fake-db' } = {}) {
  let memory = {};
  const load = () => (storage ? JSON.parse(storage.getItem(key) || '{}') : memory);
  const save = (tree) => { if (storage) storage.setItem(key, JSON.stringify(tree)); else memory = tree; };
  const listeners = new Set();
  const split = (p) => p.split('/').filter(Boolean);
  const read = (tree, path) => split(path).reduce((n, k) => (n == null ? null : n[k] ?? null), tree);

  function write(tree, path, value) {
    const keys = split(path);
    const last = keys.pop();
    let node = tree;
    for (const k of keys) node = node[k] ??= {};
    if (value === null) delete node[last]; else node[last] = JSON.parse(JSON.stringify(value));
  }

  let pending = false;
  function notify() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      const tree = load();
      for (const l of [...listeners]) {
        const value = read(tree, l.path);
        const json = JSON.stringify(value);
        if (json !== l.last) { l.last = json; l.cb(JSON.parse(json)); }
      }
    });
  }
  if (storage && typeof addEventListener === 'function') {
    addEventListener('storage', (e) => { if (e.key === key) notify(); });
  }

  let pushCount = 0;
  function backend(uid) {
    const apply = async (values) => {
      const tree = load();
      for (const [p, v] of Object.entries(values)) write(tree, p, v);
      save(tree);
      notify();
    };
    return {
      uid,
      get: async (path) => read(load(), path),
      set: (path, value) => apply({ [path]: value }),
      update: apply,
      push: (path, value) => {
        pushCount += 1;
        const id = `${Date.now().toString(36).padStart(10, '0')}-${String(pushCount).padStart(6, '0')}`;
        return apply({ [`${path}/${id}`]: value });
      },
      onValue(path, cb) {
        const l = { path, cb, last: undefined };
        listeners.add(l);
        queueMicrotask(() => {
          if (!listeners.has(l) || l.last !== undefined) return;
          const value = read(load(), path);
          l.last = JSON.stringify(value);
          cb(value);
        });
        return () => listeners.delete(l);
      },
      onConnected(cb) { queueMicrotask(() => cb(true)); return () => {}; },
      onDisconnectSet(path, value) {
        if (typeof addEventListener === 'function') addEventListener('pagehide', () => apply({ [path]: value }));
      },
    };
  }
  return { backend, dump: load };
}
