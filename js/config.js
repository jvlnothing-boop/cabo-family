// ================================================================
//  FIREBASE SETTINGS: the only file you need to edit.
//  Paste the values from: Firebase console > Project settings >
//  Your apps > Web app > "firebaseConfig".
//
//  These values are public identifiers, not passwords. Your data is
//  protected by the rules in database.rules.json.
// ================================================================
export const firebaseConfig = {
  apiKey: 'AIzaSyDQPXj3oVNGuThS9wkO2N_VzrQmO62ZVm0',
  authDomain: 'cabo-family.firebaseapp.com',
  databaseURL: 'https://cabo-family-default-rtdb.firebaseio.com',
  projectId: 'cabo-family',
  appId: '1:151265730735:web:d72bd00b3de13972e2345a',
};

export const isConfigured = () => Boolean(firebaseConfig.apiKey && firebaseConfig.databaseURL);
