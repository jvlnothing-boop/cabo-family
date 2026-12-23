# Cabo family table

A phone-browser version of Cabo for 2 to 8 players. Static files, no build step.

## Set up

1. **Publish:** GitHub repository, Settings, Pages, Deploy from a branch, `main`, `/ (root)`.
2. **Firebase** (free Spark plan), at console.firebase.google.com:
   - Create a project.
   - Build, Realtime Database, Create database (locked mode).
   - Realtime Database, Rules: paste all of `database.rules.json`, Publish.
   - Build, Authentication, Get started, Sign-in method, Anonymous, Enable.
   - Project settings, Your apps, Web. Copy `firebaseConfig` into `js/config.js`.
     Do this after creating the database, so that it includes `databaseURL`.
3. Open the site and tap **Check setup**. Every line should have a tick.

## Layout

| Part | Files |
|---|---|
| Rules engine (pure) | `js/engine.js` |
| Connection layer | `js/room.js` over `js/net-firebase.js` or `js/net-local.js` |
| User interface | `js/main.js`, `js/ui.js`, `js/rules.js`, `css/style.css` |
| Database security | `database.rules.json` |

## Rules used

Where published descriptions of Cabo disagree, the choice is a switch under "House rules".

- 52 cards: two 0s, two 13s, four each of 1 to 12. Four each, look at two.
- 7/8 peek, 9/10 spy, 11/12 blind swap. Only when drawn from the deck and discarded.
- Matching exchange: all leave. Wrong match: keep them plus the drawn card.
- Empty draw pile: reshuffle the discards except the top one.
- Cabo: everyone else gets one turn.
- Lowest scores 0, ties included. Wrong call: hand plus 5.
- Kamikaze (12, 12, 13, 13): 0, everyone else 50.
- Exactly 100 becomes 50. Over 100 ends the game.

## Limits

- The host's phone runs the game. If it sleeps, play pauses until it returns.
- The host's phone holds the whole deck, so a determined host could peek using developer tools.
- Seats are tied to the browser. Rejoin in the same browser, or ask the host to hand the seat over.

## Testing

- `npm test`: rules and room tests (needs only Node).
- `tests/*.cjs` and `tests/rules.emulator.mjs`: need Playwright, `firebase`,
  `@firebase/rules-unit-testing`, the Firebase emulators
  (`firebase emulators:start --project demo-cabo --only auth,database`) and a
  local web server on port 8080.
- On a computer, `http://127.0.0.1:8080/?local=1` runs without Firebase (one tab per player).

Third-party code in `vendor/`: Firebase JS SDK (Apache-2.0), qrcode-generator (MIT).
