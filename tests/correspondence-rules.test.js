import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  applyAction, createGame, settle, claimableDraw, MOVE_LIMIT_MS, RuleError,
} from '../supabase/functions/_shared/correspondence-rules.js';

const T0 = 1_000_000;
const start = () => createGame({ whiteId: 'w-user', blackId: 'b-user', now: T0 });
// A custom starting position: base_fen is what repetition checks replay from.
const custom = fen => ({ ...start(), base_fen: fen, fen, turn: fen.split(' ')[1], moves: [] });
const move = (g, san, color, now = T0) => applyAction(g, { type: 'move', color, san }, now, Chess);
const play = (g, sans, now = T0) => sans.reduce((game, san, i) => move(game, san, i % 2 ? 'b' : 'w', now), g);

test('a game is one week per move and needs two different players', () => {
  const g = start();
  assert.equal(g.deadline_ms - T0, MOVE_LIMIT_MS);
  assert.equal(MOVE_LIMIT_MS, 7 * 24 * 60 * 60 * 1000);
  assert.throws(() => createGame({ whiteId: 'a', blackId: 'a', now: T0 }), RuleError);
});

test('only the side to move may record a move, and moves must be legal FIDE moves', () => {
  const g = start();
  assert.throws(() => move(g, 'e5', 'b'), /ход соперника/);
  assert.throws(() => move(g, 'e5', 'w'), RuleError); // illegal pawn move
  assert.throws(() => move(g, 'Nf6', 'w'), RuleError); // knight cannot reach f6
  const after = move(g, 'e4', 'w');
  assert.deepEqual(after.moves, ['e4']);
  assert.equal(after.turn, 'b');
  assert.equal(after.version, 1);
});

test('the deadline resets after each move and a late move loses on time', () => {
  const g = start();
  const later = move(g, 'e4', 'w', T0 + 3600_000);
  assert.equal(later.deadline_ms, T0 + 3600_000 + MOVE_LIMIT_MS);
  const expired = settle(later, later.deadline_ms + 1);
  assert.equal(expired.status, 'finished');
  assert.equal(expired.result, 'white_win');
  assert.equal(expired.reason, 'timeout');
  // A late move does not get recorded: the settled, finished game is returned instead.
  const late = move(later, 'e5', 'b', later.deadline_ms + 1);
  assert.equal(late.status, 'finished');
  assert.equal(late.moves.length, 1);
});

test('an overdue move by a player is refused and the game is settled as a loss on time', () => {
  const g = start();
  const late = move(g, 'e4', 'w', g.deadline_ms + 1);
  assert.equal(late.status, 'finished');
  assert.equal(late.reason, 'timeout');
  assert.deepEqual(late.moves, []);
  assert.equal(settle(g, g.deadline_ms).status, 'active');
});

test("fool's mate is checkmate for Black", () => {
  const g = play(start(), ['f3', 'e5', 'g4', 'Qh4']);
  assert.equal(g.status, 'finished');
  assert.equal(g.result, 'black_win');
  assert.equal(g.reason, 'checkmate');
});

test('stalemate and insufficient material are automatic draws', () => {
  // Black to move is stalemated in this position.
  const alive = applyAction(custom('7k/8/6K1/8/8/8/8/5Q2 b - - 0 1'), { type: 'move', color: 'b', san: 'Kg8' }, T0, Chess);
  assert.equal(alive.status, 'active');
  // White's Qf7 leaves Black's king on h8 with no legal move and no check.
  const stalemate = custom('7k/8/4Q1K1/8/8/8/8/8 w - - 0 1');
  const done = applyAction(stalemate, { type: 'move', color: 'w', san: 'Qf7' }, T0, Chess);
  assert.equal(done.status, 'finished');
  assert.equal(done.result, 'draw');
  assert.equal(done.reason, 'stalemate');
  const kings = custom('8/8/4k3/8/8/4K3/4N3/8 w - - 0 1');
  const bare = applyAction(kings, { type: 'move', color: 'w', san: 'Kd3' }, T0, Chess);
  assert.equal(bare.status, 'finished');
  assert.equal(bare.reason, 'material');
});

test('threefold repetition is not automatic but can be claimed by the player to move', () => {
  // Knights shuffle: start position recurs after every 4 plies.
  // Start position occurs for the third time after eight plies.
  const shuffle = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
  let g = play(start(), [...shuffle, ...shuffle]);
  assert.equal(g.status, 'active');                 // not automatic
  assert.equal(claimableDraw(g, Chess), 'threefold');
  assert.throws(() => applyAction(g, { type: 'claim_draw', color: 'b' }, T0, Chess), /свой ход/);
  const claimed = applyAction(g, { type: 'claim_draw', color: 'w' }, T0, Chess);
  assert.equal(claimed.status, 'finished');
  assert.equal(claimed.result, 'draw');
  assert.equal(claimed.reason, 'threefold');
});

test('a claim with no qualifying condition is rejected', () => {
  const g = play(start(), ['e4']);
  assert.throws(() => applyAction(g, { type: 'claim_draw', color: 'b' }, T0, Chess), /Условий/);
});

test('fifty-move rule: claimable after 100 half-moves, automatic at 150', () => {
  const claimable = custom('4k3/8/8/8/8/8/8/R3K3 w - - 100 80');
  assert.equal(claimableDraw(claimable, Chess), 'fifty');
  const auto = applyAction(custom('4k3/8/8/8/8/8/8/R3K3 w - - 149 90'),
    { type: 'move', color: 'w', san: 'Ra2' }, T0, Chess);
  assert.equal(auto.status, 'finished');
  assert.equal(auto.reason, 'seventy_five_moves');
});

test('a draw by agreement needs an offer and an acceptance by the other player', () => {
  let g = play(start(), ['e4']);
  g = applyAction(g, { type: 'offer_draw', color: 'b' }, T0, Chess);
  assert.equal(g.status, 'active');
  assert.throws(() => applyAction(g, { type: 'accept_draw', color: 'b' }, T0, Chess), /не предлагал/);
  const done = applyAction(g, { type: 'accept_draw', color: 'w' }, T0, Chess);
  assert.equal(done.result, 'draw');
  assert.equal(done.reason, 'agreement');
});

test('a move withdraws a pending draw offer; a declined offer is cleared', () => {
  let g = play(start(), ['e4']);
  g = applyAction(g, { type: 'offer_draw', color: 'b' }, T0, Chess);
  g = applyAction(g, { type: 'decline_draw', color: 'w' }, T0, Chess);
  assert.equal(g.draw_offer, null);
  g = applyAction(g, { type: 'offer_draw', color: 'b' }, T0, Chess);
  g = move(g, 'e5', 'b');
  assert.equal(g.draw_offer, null);
});

test('resignation ends the game for the resigning side', () => {
  const g = applyAction(play(start(), ['e4']), { type: 'resign', color: 'b' }, T0, Chess);
  assert.equal(g.result, 'white_win');
  assert.equal(g.reason, 'resignation');
});

test('moves are recorded in standard algebraic notation with promotion', () => {
  const g = custom('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
  const promoted = move(g, 'a8=Q', 'w');
  assert.deepEqual(promoted.moves, ['a8=Q+']); // chess.js records check in SAN
});
