import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FischerGame, backRankToFen, generateBackRank, startingRights} from '../pages/chess960.js';

// Deterministic PRNG so the sampled positions are reproducible.
function seeded(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const pieces = square => square.split('');

test('generated back ranks follow all four Fischer Random setup rules', () => {
  const random = seeded(20261228);
  const seen = new Set();
  for (let i = 0; i < 3000; i++) {
    const rank = generateBackRank(random);
    seen.add(rank);
    assert.equal(rank.length, 8, rank);
    const counts = pieces(rank).reduce((acc, piece) => ({...acc, [piece]: (acc[piece] || 0) + 1}), {});
    assert.deepEqual(counts, {r: 2, k: 1, b: 2, q: 1, n: 2}, rank);
    const bishops = [...rank].map((piece, file) => (piece === 'b' ? file : -1)).filter(file => file >= 0);
    assert.notEqual(bishops[0] % 2, bishops[1] % 2, `bishops share a colour in ${rank}`);
    const king = rank.indexOf('k'), rooks = [...rank].map((piece, file) => (piece === 'r' ? file : -1)).filter(file => file >= 0);
    assert.ok(rooks[0] < king && king < rooks[1], `king is not between the rooks in ${rank}`);
  }
  // The algorithm reaches a large part of the 960 positions.
  assert.ok(seen.size > 700, `only ${seen.size} distinct ranks`);
});

test('the starting FEN keeps the pawns and mirrors Black on the same files', () => {
  const fen = backRankToFen('nrkbbqrn');
  const [board] = fen.split(' ');
  const [rank8, rank7, , , , , rank2, rank1] = board.split('/');
  assert.equal(rank1, 'NRKBBQRN');
  assert.equal(rank8, 'nrkbbqrn', 'Black mirrors White file by file');
  assert.equal(rank2, 'PPPPPPPP');
  assert.equal(rank7, 'pppppppp');
  assert.deepEqual(startingRights('nrkbbqrn'), {w: {k: 6, q: 1}, b: {k: 6, q: 1}}, 'rook files are stored 0-based (a1 = 0)');
});

test('castling moves the king and rook to the standard squares from a shuffled rank', () => {
  // King b1, rook a1: queenside castling must still land on c1 and d1.
  const game = new FischerGame({fen: '4k3/8/8/8/8/8/8/RK6 w - - 0 1', rights: {w: {k: null, q: 0}, b: {k: null, q: null}}});
  assert.ok(game.moves('b1').some(move => move.castle === 'q' && move.to === 'c1'));
  const played = game.move({from: 'b1', to: 'c1'});
  assert.equal(played.san, 'O-O-O');
  assert.equal(game.chess.get('c1').type, 'k');
  assert.equal(game.chess.get('d1').type, 'r');
  assert.equal(game.chess.get('a1'), undefined, 'the rook left a1');
  assert.equal(game.chess.get('b1'), undefined, 'the king left b1');
  assert.equal(game.turn, 'b');
  assert.deepEqual(game.rights.w, {k: null, q: null}, 'you may castle once per game');
});

test('kingside castling accepts dropping the king on its own rook', () => {
  const game = new FischerGame({fen: '4k3/8/8/8/8/8/8/6KR w - - 0 1', rights: {w: {k: 7, q: null}, b: {k: null, q: null}}});
  assert.equal(game.castleSide('g1', 'h1'), 'k', 'dropping the king onto the rook asks for castling');
  const played = game.move({from: 'g1', to: 'h1'});
  assert.equal(played.san, 'O-O');
  assert.equal(game.chess.get('g1').type, 'k');
  assert.equal(game.chess.get('f1').type, 'r');
});

test('castling is refused when the way is blocked or the king crosses an attacked square', () => {
  const rights = {w: {k: null, q: 0}, b: {k: null, q: null}};
  const blocked = new FischerGame({fen: '4k3/8/8/8/8/8/8/RQK5 w - - 0 1', rights});
  assert.equal(blocked.castleInfo('w', 'q'), null, 'a piece between king and rook blocks castling');

  const throughCheck = new FischerGame({fen: '2r1k3/8/8/8/8/8/8/RK6 w - - 0 1', rights});
  assert.equal(throughCheck.castleInfo('w', 'q'), null, 'the king may not cross the attacked c1');

  const rookOnlyAttacked = new FischerGame({fen: '3rk3/8/8/8/8/8/8/RK6 w - - 0 1', rights});
  assert.ok(rookOnlyAttacked.castleInfo('w', 'q'), 'the rook may cross attacked squares');

  const inCheck = new FischerGame({fen: '1r2k3/8/8/8/8/8/8/RK6 w - - 0 1', rights});
  assert.equal(inCheck.castleInfo('w', 'q'), null, 'no castling out of check');

  const destinationTaken = new FischerGame({fen: '4k3/8/8/8/8/8/8/RK1N4 w - - 0 1', rights});
  assert.equal(destinationTaken.castleInfo('w', 'q'), null, 'd1 must be free for the rook');
});

test('castling rights disappear when the king or a rook moves, or a rook is captured', () => {
  const moved = new FischerGame({backRank: 'rnbqkbnr'});
  for (const move of [{from: 'g1', to: 'f3'}, {from: 'g8', to: 'f6'}, {from: 'g2', to: 'g3'}, {from: 'g7', to: 'g6'}, {from: 'f1', to: 'g2'}, {from: 'f8', to: 'g7'}]) {
    assert.ok(moved.move(move), JSON.stringify(move));
  }
  assert.ok(moved.hasCastle('w'), 'kingside castling is legal once the path is clear');
  moved.move({from: 'h1', to: 'g1'});
  assert.deepEqual(moved.rights.w, {k: null, q: 0}, 'moving the h1 rook only drops kingside');
  assert.ok(moved.move({from: 'b8', to: 'c6'}), 'Black replies');
  assert.ok(moved.move({from: 'e1', to: 'f1'}), 'the king steps out');
  assert.deepEqual(moved.rights.w, {k: null, q: null}, 'a king move drops both sides');

  const captured = new FischerGame({fen: '4k3/8/r7/8/8/8/8/R3K2R b - - 0 1', rights: {w: {k: 7, q: 0}, b: {k: null, q: null}}});
  const taken = captured.chess.move({from: 'a6', to: 'a1'});
  captured.touchRights(taken.from, taken.to, taken.piece ? {type: 'r', color: 'b'} : {type: 'r', color: 'b'});
  assert.deepEqual(captured.rights.w, {k: 7, q: null}, 'a captured rook loses its castling right');
});

test('moves and history stay legal after castling and undo restores the rights', () => {
  const game = new FischerGame({fen: '4k3/8/8/8/8/8/8/RK6 w - - 0 1', rights: {w: {k: null, q: 0}, b: {k: null, q: null}}});
  assert.ok(game.moves('b1').some(move => move.castle === 'q'));
  assert.equal(game.moves('b1').filter(move => move.to === 'c1').length, 1, 'the castle replaces the plain king move to c1');
  const castled = game.move({from: 'b1', to: 'c1'});
  assert.equal(castled.san, 'O-O-O');
  assert.deepEqual(game.sanHistory(), ['O-O-O']);
  assert.equal(game.isCheck(), false);
  game.undo();
  assert.deepEqual(game.rights.w, {k: null, q: 0}, 'undo brings the right back');
  assert.equal(game.chess.get('b1').type, 'k');
  assert.equal(game.chess.get('a1').type, 'r');
  assert.equal(game.chess.get('d1'), undefined);
});

test('a shuffled black rank castles to the mirrored squares', () => {
  const game = new FischerGame({fen: 'rk6/8/8/8/8/8/8/4K3 b - - 0 1', rights: {w: {k: null, q: null}, b: {k: null, q: 0}}});
  const played = game.move({from: 'b8', to: 'c8'});
  assert.equal(played.san, 'O-O-O');
  assert.equal(game.chess.get('c8').type, 'k');
  assert.equal(game.chess.get('d8').type, 'r');
  assert.equal(game.turn, 'w');
});
