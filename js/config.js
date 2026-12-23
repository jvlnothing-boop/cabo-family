// ================================================================
//  FIREBASE SETTINGS: the only file you need to edit.
//  Paste the values from: Firebase console > Project settings >
//  Your apps > Web app > "firebaseConfig".
//
//  These values are public identifiers, not passwords. Your data is
//  protected by the rules in database.rules.json.
// ================================================================
export const firebaseConfig = {
  apiKey: '',
  authDomain: '',
  databaseURL: '',   // must be filled in, e.g. https://xxxx-default-rtdb.firebaseio.com
  projectId: '',
  appId: '',
};

export const isConfigured = () => Boolean(firebaseConfig.apiKey && firebaseConfig.databaseURL);
