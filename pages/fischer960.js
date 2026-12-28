// Pure Chess960 (Fischer Random) starting position generator.
// Rules:
// - Opposite-colored bishops
// - King strictly between the two rooks
// - Queen and two knights occupy the remaining squares
// - Both ranks mirror each other on files a–h

export function generateFischerBackRank(random = Math.random) {
  const rank = new Array(8).fill(null);
  const pick = list => list[Math.floor(random() * list.length)];

  // 1. Place light-squared and dark-squared bishops.
  const darkSquares = [0, 2, 4, 6];
  const lightSquares = [1, 3, 5, 7];
  rank[pick(darkSquares)] = 'b';
  rank[pick(lightSquares)] = 'b';

  // 2. Place queen on one of the 6 empty squares.
  const emptyAfterBishops = () => rank.map((p, i) => (p === null ? i : -1)).filter(i => i >= 0);
  rank[pick(emptyAfterBishops())] = 'q';

  // 3. Place two knights on two of the 5 remaining squares.
  rank[pick(emptyAfterBishops())] = 'n';
  rank[pick(emptyAfterBishops())] = 'n';

  // 4. Remaining 3 squares must be rook, king, rook in left-to-right order.
  const lastThree = emptyAfterBishops();
  rank[lastThree[0]] = 'r';
  rank[lastThree[1]] = 'k';
  rank[lastThree[2]] = 'r';

  return rank;
}

export function fischerBackRankToFen(backRank) {
  const black = backRank.join('');
  const white = backRank.map(p => p.toUpperCase()).join('');
  // Castling flags omitted in standard FEN when using chess.js standard rules
  // (chess.js validates standard castling only from e1/a1/h1).
  return `${black}/pppppppp/8/8/8/8/PPPPPPPP/${white} w - - 0 1`;
}

export function createFischerPosition(random = Math.random) {
  const backRank = generateFischerBackRank(random);
  return { backRank, fen: fischerBackRankToFen(backRank) };
}
