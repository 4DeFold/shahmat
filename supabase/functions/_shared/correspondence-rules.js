// Pure rules for correspondence (postal-style) chess. Used by the browser page
// and by the Supabase arbiter, so it has no imports: the Chess class is passed in
// (chess.js 1.x), which lets each runtime load its own copy.
//
// FIDE Laws of Chess that are applied here:
//  - legality of every move, pawn promotion and check/mate/stalemate (chess.js);
//  - checkmate wins; stalemate and insufficient material are draws;
//  - threefold repetition and the 50-move rule are draws only when claimed (Art. 9.2–9.3);
//  - fivefold repetition and the 75-move rule are automatic (Art. 9.6);
//  - draws by agreement need an offer and an acceptance by the other player (Art. 9.1);
//  - resignation ends the game.
// Product rule (not a FIDE rule): every move must be played within MOVE_LIMIT_MS of the
// previous one (or of the game start). Missing it loses on time.

export const MOVE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export class RuleError extends Error {}

const positionKey = fen => fen.split(' ').slice(0, 4).join(' ');

/** Replays the game from its start and returns each position key (for repetition checks). */
function positionKeys(game, Chess) {
  const chess = new Chess(game.base_fen || START_FEN);
  const keys = [positionKey(chess.fen())];
  for (const san of game.moves) {
    chess.move(san);
    keys.push(positionKey(chess.fen()));
  }
  return keys;
}

function count(keys, key) {
  return keys.reduce((n, k) => (k === key ? n + 1 : n), 0);
}

export function createGame({ whiteId, blackId, now }) {
  if (!whiteId || !blackId || whiteId === blackId) throw new RuleError('Нужны два разных игрока.');
  return {
    white_id: whiteId,
    black_id: blackId,
    status: 'active',
    result: null,
    reason: null,
    moves: [],
    base_fen: START_FEN,
    fen: START_FEN,
    turn: 'w',
    deadline_ms: now + MOVE_LIMIT_MS,
    draw_offer: null,
    version: 0,
  };
}

function finish(game, result, reason, now) {
  return { ...game, status: 'finished', result, reason, draw_offer: null, finished_ms: now, version: game.version + 1 };
}

/**
 * Applies the passage of time: if the side to move has exceeded its deadline,
 * it loses on time. Returns the same object when nothing changes.
 */
export function settle(game, now) {
  if (game.status !== 'active' || now <= game.deadline_ms) return game;
  const result = game.turn === 'w' ? 'black_win' : 'white_win';
  return finish(game, result, 'timeout', game.deadline_ms);
}

/** Positions that the player to move may claim as a draw right now (FIDE Art. 9.2–9.3). */
export function claimableDraw(game, Chess) {
  if (game.status !== 'active') return null;
  const chess = new Chess(game.fen);
  if (chess.isCheckmate() || chess.isStalemate()) return null;
  if (Number(game.fen.split(' ')[4]) >= 100) return 'fifty';
  const keys = positionKeys(game, Chess);
  if (count(keys, positionKey(game.fen)) >= 3) return 'threefold';
  return null;
}

/**
 * Applies one action. Actions: { type:'move', color, san } | { type:'resign', color } |
 * { type:'offer_draw', color } | { type:'accept_draw', color } | { type:'decline_draw', color } |
 * { type:'claim_draw', color }. Throws RuleError with a player-facing message.
 */
export function applyAction(game, action, now, Chess) {
  const current = settle(game, now);
  if (current !== game) return current;
  if (game.status !== 'active') throw new RuleError('Партия уже завершена.');
  const color = action?.color;
  if (color !== 'w' && color !== 'b') throw new RuleError('Неизвестный игрок.');
  const other = color === 'w' ? 'b' : 'w';

  switch (action.type) {
    case 'move': {
      if (color !== game.turn) throw new RuleError('Сейчас ход соперника.');
      if (typeof action.san !== 'string' || action.san.length === 0 || action.san.length > 12) {
        throw new RuleError('Запишите ход в шахматной нотации, например e4 или Nf3.');
      }
      const chess = new Chess(game.fen);
      let move;
      try {
        move = chess.move(action.san.trim());
      } catch {
        throw new RuleError(`Ход «${action.san}» недопустим или неоднозначен.`);
      }
      const next = {
        ...game,
        moves: [...game.moves, move.san],
        fen: chess.fen(),
        turn: chess.turn(),
        deadline_ms: now + MOVE_LIMIT_MS,
        draw_offer: null,
        version: game.version + 1,
      };
      if (chess.isCheckmate()) return finish(next, color === 'w' ? 'white_win' : 'black_win', 'checkmate', now);
      if (chess.isStalemate()) return finish(next, 'draw', 'stalemate', now);
      if (chess.isInsufficientMaterial()) return finish(next, 'draw', 'material', now);
      if (Number(chess.fen().split(' ')[4]) >= 150) return finish(next, 'draw', 'seventy_five_moves', now);
      const keys = positionKeys(next, Chess);
      if (count(keys, positionKey(next.fen)) >= 5) return finish(next, 'draw', 'fivefold', now);
      return next;
    }
    case 'resign':
      if (color !== 'w' && color !== 'b') throw new RuleError('Неизвестный игрок.');
      return finish(game, other === 'w' ? 'white_win' : 'black_win', 'resignation', now);
    case 'offer_draw':
      if (game.draw_offer === other) return finish(game, 'draw', 'agreement', now);
      return { ...game, draw_offer: color, version: game.version + 1 };
    case 'accept_draw':
      if (game.draw_offer !== other) throw new RuleError('Соперник не предлагал ничью.');
      return finish(game, 'draw', 'agreement', now);
    case 'decline_draw':
      if (game.draw_offer !== other) throw new RuleError('Соперник не предлагал ничью.');
      return { ...game, draw_offer: null, version: game.version + 1 };
    case 'claim_draw': {
      if (color !== game.turn) throw new RuleError('Заявить ничью можно только в свой ход.');
      const reason = claimableDraw(game, Chess);
      if (!reason) throw new RuleError('Условий для заявки ничьи пока нет.');
      return finish(game, 'draw', reason === 'fifty' ? 'fifty_moves' : 'threefold', now);
    }
    default:
      throw new RuleError('Неизвестное действие.');
  }
}

/** Human-readable reason, used by the page. */
export const REASON_TEXT = {
  checkmate: 'мат',
  stalemate: 'пат',
  material: 'недостаточно материала',
  seventy_five_moves: 'правило 75 ходов',
  fivefold: 'пятикратное повторение',
  threefold: 'трёхкратное повторение (по заявке)',
  fifty_moves: 'правило 50 ходов (по заявке)',
  agreement: 'соглашение сторон',
  resignation: 'сдача',
  timeout: 'время на ход истекло',
};
