// The "How to play" page.
import { h } from './ui.js';

const sections = [
  ['Goal', ['Finish with the LOWEST total. The game ends when someone goes over 100 points; lowest score wins.']],
  ['Cards', ['52 cards: two 0s, two 13s, and four each of 1 to 12.', 'Each player gets 4 face-down cards. Before the round, look at any 2 of yours, once.']],
  ['Your turn: pick one', [
    'Draw from the deck: swap it into your cards, or discard it (and use its power).',
    'Take the top discard: you must swap it into your cards. No power.',
    'Call CABO instead of drawing. Everyone else gets one more turn.']],
  ['Powers (only when drawn from the deck and discarded)', [
    '7 or 8, PEEK: look at one of your own cards.',
    "9 or 10, SPY: look at one of another player's cards.",
    "11 or 12, SWAP: trade one of your cards with another player's, without looking.",
    'Using a power is optional.']],
  ['Getting rid of extra cards', [
    'When you swap a new card in, you may replace 2 or more of your cards at once if they are the same number.',
    'If they match, they all go and the new card takes one place.',
    'If not, everyone sees them, you keep them and you also keep the new card.']],
  ['Scoring', [
    'Lowest hand scores 0. Everyone else adds up their cards.',
    'If you called CABO and are not the lowest, add your cards plus a penalty. A tie for lowest counts as lowest.',
    'Kamikaze: end with exactly two 12s and two 13s and you score 0, everyone else 50.',
    'Land on exactly 100 and you drop to 50.',
    'The host can change several of these under House rules.']],
];

export function rulesView() {
  return h('div', { class: 'rules' }, sections.map(([title, items]) =>
    h('section', {}, h('h2', {}, title), h('ul', {}, items.map((t) => h('li', {}, t))))));
}
