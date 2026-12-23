// Firebase version of the connection layer. Same shape as net-local.js.
import { initializeApp } from '../vendor/firebase/firebase-app.js';
import {
  getAuth, signInAnonymously, connectAuthEmulator,
} from '../vendor/firebase/firebase-auth.js';
import {
  getDatabase, ref, get, set, update, push, onValue, onDisconnect, connectDatabaseEmulator,
} from '../vendor/firebase/firebase-database.js';

export async function createFirebaseBackend(config, { emulator = null } = {}) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getDatabase(app);
  if (emulator) {
    connectAuthEmulator(auth, `http://${emulator.host}:${emulator.authPort}`, { disableWarnings: true });
    connectDatabaseEmulator(db, emulator.host, emulator.dbPort);
  }
  await auth.authStateReady();                       // reuse the identity this phone already has
  const user = auth.currentUser || (await signInAnonymously(auth)).user;
  const at = (path) => ref(db, path);

  return {
    uid: user.uid,
    get: async (path) => (await get(at(path))).val(),
    set: (path, value) => set(at(path), value),
    update: (values) => update(ref(db), values),     // all-or-nothing across paths
    push: (path, value) => push(at(path), value),
    onValue: (path, cb, onError) => onValue(at(path), (s) => cb(s.val()), onError),
    onConnected: (cb) => onValue(at('.info/connected'), (s) => cb(s.val() === true)),
    onDisconnectSet: (path, value) => onDisconnect(at(path)).set(value),
  };
}
