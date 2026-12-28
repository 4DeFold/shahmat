// Fischer Random (Chess960) on top of chess.js, which only knows the standard
// castling rules. chess.js validates and applies the ordinary moves; castling is
// generated and applied here so the king and rook always land on the standard
// squares (g1/c1 and f1/d1, mirrored for Black) whatever the shuffled back rank
// was. Castling rights are tracked separately because the FEN chess.js gets is
// loaded without any castling rights.
import { Chess } from 'chess.js';

const FILES = 'abcdefgh';
// a1 is a dark square, so odd file indexes (b, d, f, h) are light.
const LIGHT_FILES = [1, 3, 5, 7];
const DARK_FILES = [0, 2, 4, 6];

const fileIndex = square => FILES.indexOf(square[0]);
const rankOf = square => square.slice(1);
const span = (a, b) => {
  const out = [];
  for (let file = Math.min(a, b); file <= Math.max(a, b); file++) out.push(file);
  return out;
};

/**
 * One of the 960 legal back ranks (white's view, file a → h).
 * Two bishops on opposite colours, the king between the two rooks, pawns and
 * Black's mirrored rank are added by `backRankToFen`.
 */
export function generateBackRank(random = Math.random) {
  const slots = new Array(8).fill(null);
  const pick = list => list[Math.floor(random() * list.length)];
  const empty = () => slots.map((piece, file) => (piece ? -1 : file)).filter(file => file >= 0);
  const place = (piece, file) => { slots[file] = piece; };

  place('b', pick(LIGHT_FILES));
  place('b', pick(DARK_FILES));
  place('q', pick(empty()));

  const forKnights = empty();
  const firstKnight = Math.floor(random() * forKnights.length);
  place('n', forKnights[firstKnight]);
  const rest = empty();
  place('n', rest[Math.floor(random() * rest.length)]);

  // The three remaining files get rook, king, rook in file order.
  const [left, middle, right] = empty();
  place('r', left);
  place('k', middle);
  place('r', right);
  return slots.join('');
}

/** Full starting FEN: Black mirrors White on the same files, pawns untouched. */
export function backRankToFen(backRank) {
  return `${backRank}/pppppppp/8/8/8/8/PPPPPPPP/${backRank.toUpperCase()} w - - 0 1`;
}

/** Rook files (or null) that still count as castling rights for a back rank. */
export function startingRights(backRank) {
  const king = backRank.indexOf('k');
  let queenside = null, kingside = null;
  for (let file = 0; file < 8; file++) {
    if (backRank[file] !== 'r') continue;
    if (file < king) queenside = file; else kingside = file;
  }
  return { w: { k: kingside, q: queenside }, b: { k: kingside, q: queenside } };
}

const copyRights = rights => ({ w: { ...rights.w }, b: { ...rights.b } });

export class FischerGame {
  /**
   * @param {object} options
   * @param {string} [options.backRank] shuffled back rank; generated when absent
   * @param {string} [options.fen] mid-game FEN to restore (needs `rights`)
   * @param {object} [options.rights] castling rights that belong to `fen`
   * @param {Function} [options.random]
   */
  constructor({ backRank = null, fen = null, rights = null, random = Math.random } = {}) {
    this.backRank = backRank || generateBackRank(random);
    this.startFen = fen || backRankToFen(this.backRank);
    this.rights = rights ? copyRights(rights) : startingRights(this.backRank);
    this.chess = new Chess();
    this.chess.load(this.startFen);
    this.history = [];
  }

  get turn() { return this.chess.turn(); }
  fen() { return this.chess.fen(); }
  board() { return this.chess.board(); }
  moveNumber() { return this.chess.moveNumber(); }
  isCheck() { return this.chess.isCheck(); }
  isGameOver() { return this.isCheckmate() || this.isStalemate() || this.chess.isDraw(); }
  isDraw() { return this.chess.isDraw(); }
  isStalemate() { return this.chess.isStalemate() && !this.hasCastle(this.turn); }
  isCheckmate() { return this.chess.isCheckmate() && !this.hasCastle(this.turn); }

  kingSquare(color) {
    const found = this.chess.findPiece?.({ type: 'k', color });
    if (typeof found === 'string') return found;
    for (const row of this.chess.board()) for (const cell of row) if (cell && cell.type === 'k' && cell.color === color) return cell.square;
    return null;
  }

  hasCastle(color) {
    return Boolean(this.castleInfo(color, 'k') || this.castleInfo(color, 'q'));
  }

  /**
   * Everything castling needs on one side, or null when the castle is illegal.
   * The king may not start in check nor cross an attacked square; the rook has
   * no such restriction, but both destinations and every square in between must
   * be vacant (apart from the two pieces that move).
   */
  castleInfo(color, side) {
    const rookFile = this.rights[color]?.[side];
    if (rookFile == null) return null;
    const rank = color === 'w' ? 1 : 8;
    const kingSquare = this.kingSquare(color);
    if (!kingSquare || rankOf(kingSquare) !== String(rank)) return null;
    const kingFile = fileIndex(kingSquare);
    const rookSquare = FILES[rookFile] + rank;
    const kingPiece = this.chess.get(kingSquare), rookPiece = this.chess.get(rookSquare);
    if (kingPiece?.type !== 'k' || kingPiece.color !== color) return null;
    if (rookPiece?.type !== 'r' || rookPiece.color !== color) return null;

    const kingTo = `${side === 'k' ? 'g' : 'c'}${rank}`;
    const rookTo = `${side === 'k' ? 'f' : 'd'}${rank}`;
    const kingTarget = fileIndex(kingTo), rookTarget = fileIndex(rookTo);
    const movable = square => square === kingSquare || square === rookSquare;
    const vacant = file => { const piece = this.chess.get(FILES[file] + rank); return !piece || movable(FILES[file] + rank); };

    // Nothing but the king and the castling rook may sit between them or on the
    // squares either piece travels over (they may even pass each other).
    for (const file of span(kingFile, rookFile)) if (!vacant(file)) return null;
    for (const file of span(kingFile, kingTarget)) if (!vacant(file)) return null;
    for (const file of span(rookFile, rookTarget)) if (!vacant(file)) return null;

    const enemy = color === 'w' ? 'b' : 'w';
    if (this.chess.isAttacked(kingSquare, enemy)) return null;
    const removed = [];
    for (const square of [kingSquare, rookSquare]) removed.push({ square, piece: this.chess.remove(square) });
    let safe = true;
    try {
      for (const file of span(kingFile, kingTarget)) {
        if (this.chess.isAttacked(FILES[file] + rank, enemy)) { safe = false; break; }
      }
    } finally {
      this.chess.put(kingPiece, kingSquare);
      this.chess.put(rookPiece, rookSquare);
    }
    if (!safe) return null;
    return { color, side, kingFrom: kingSquare, rookFrom: rookSquare, kingTo, rookTo, kingFile, rookFile, kingTarget, rookTarget };
  }

  /** Castling side a king move `from → to` asks for, or null. */
  castleSide(from, to) {
    const piece = this.chess.get(from);
    if (piece?.type !== 'k') return null;
    const rank = rankOf(from);
    for (const side of ['k', 'q']) {
      const info = this.castleInfo(piece.color, side);
      if (!info) continue;
      if (info.kingFrom !== from) continue;
      // Castling can be asked for by moving onto the king's target square or by
      // dropping the king onto the rook, the way 960 boards accept it.
      if (to === info.kingTo || to === info.rookFrom) return side;
    }
    return null;
  }

  /**
   * Castling destinations for the side to move. In 960 the king often stands on
   * its castling square already, so a castle replaces the ordinary king move to
   * the same square instead of being added next to it.
   */
  castleTargets(color, from) {
    const out = [];
    for (const side of ['k', 'q']) {
      const info = this.castleInfo(color, side);
      if (!info || info.kingFrom !== from) continue;
      out.push({ from, to: info.kingTo, promotion: null, castle: side });
      if (info.rookFrom !== info.kingTo && info.rookFrom !== from) out.push({ from, to: info.rookFrom, promotion: null, castle: side });
    }
    return out;
  }

  /** Legal destinations for the piece on `square`, castling included. */
  moves(square) {
    const piece = this.chess.get(square);
    if (!piece || piece.color !== this.turn) return [];
    const castles = piece.type === 'k' ? this.castleTargets(piece.color, square) : [];
    const targets = this.chess.moves({ square, verbose: true })
      .map(move => ({ from: move.from, to: move.to, promotion: move.promotion || null, castle: null }))
      .filter(move => !castles.some(castle => castle.to === move.to));
    return [...targets, ...castles];
  }

  /** Every legal move for the side to move (castling included). */
  allMoves() {
    const color = this.turn;
    const moves = this.chess.moves({ verbose: true })
      .map(move => ({ from: move.from, to: move.to, promotion: move.promotion || null, castle: null, san: move.san }));
    const castles = [];
    for (const side of ['k', 'q']) {
      const info = this.castleInfo(color, side);
      if (info) castles.push({ from: info.kingFrom, to: info.kingTo, promotion: null, castle: side, san: side === 'k' ? 'O-O' : 'O-O-O' });
    }
    return [...moves.filter(move => !castles.some(castle => castle.from === move.from && castle.to === move.to)), ...castles];
  }

  move({ from, to, promotion = null } = {}) {
    const piece = this.chess.get(from);
    if (!piece || piece.color !== this.turn) return null;
    const snapshot = { fen: this.chess.fen(), rights: copyRights(this.rights) };

    const side = this.castleSide(from, to);
    if (side) {
      const info = this.castleInfo(piece.color, side);
      if (!info) return null;
      this.chess.remove(info.kingFrom);
      this.chess.remove(info.rookFrom);
      this.chess.put({ type: 'k', color: piece.color }, info.kingTo);
      this.chess.put({ type: 'r', color: piece.color }, info.rookTo);
      this.chess.setTurn(piece.color === 'w' ? 'b' : 'w');
      this.rights[piece.color] = { k: null, q: null };
      const san = info.side === 'k' ? 'O-O' : 'O-O-O';
      this.history.push({ ...snapshot, san, castle: info.side });
      return { from: info.kingFrom, to: info.kingTo, san, castle: info.side, color: piece.color, promotion: null };
    }

    let moved;
    try { moved = this.chess.move({ from, to, promotion: promotion || undefined }); } catch { return null; }
    if (!moved) return null;
    this.touchRights(from, to, piece);
    this.history.push({ ...snapshot, san: moved.san, castle: null });
    return moved;
  }

  /** Castling rights follow the pieces: moved or captured rooks stop counting. */
  touchRights(from, to, piece) {
    const color = piece.color, enemy = color === 'w' ? 'b' : 'w';
    const rank = color === 'w' ? 1 : 8;
    if (piece.type === 'k') this.rights[color] = { k: null, q: null };
    if (piece.type === 'r') {
      for (const side of ['k', 'q']) if (this.rights[color]?.[side] === fileIndex(from)) this.rights[color][side] = null;
    }
    const capturedRank = rankOf(to), capturedFile = fileIndex(to);
    if (capturedRank === String(color === 'w' ? 8 : 1)) {
      for (const side of ['k', 'q']) if (this.rights[enemy]?.[side] === capturedFile) this.rights[enemy][side] = null;
    }
    if (rank !== rankOf(from)) return;
  }

  undo() {
    const last = this.history.pop();
    if (!last) return null;
    this.chess.load(last.fen);
    this.rights = copyRights(last.rights);
    return last;
  }

  /** SAN of every move played, castling included. */
  sanHistory() { return this.history.map(entry => entry.san); }
}
