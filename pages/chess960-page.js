// Local Fischer Random (Chess960) table: two players share one board, no
// rating, no server. Rules and castling live in pages/chess960.js.
import {FischerGame} from './chess960.js';
import {setBoardPiece} from './board-pieces.js';
import {createGameSound} from './game-sound.js';
import './game-theme.js';

const $ = id => document.getElementById(id);
const board = $('fischer-board'), status = $('status'), moveList = $('move-list');
const promotion = $('promotion'), promotionOptions = $('promotion-options');
const names = { k: 'король', q: 'ферзь', r: 'ладья', b: 'слон', n: 'конь', p: 'пешка' };
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const sound = createGameSound(window);

let game = new FischerGame();
let selected = null, lastMove = null, pending = null;

function squareName(file, rank) { return FILES[file] + rank; }

function castlingLabel(color) {
  const rights = game.rights[color];
  const parts = [];
  if (rights.k != null) parts.push('0-0');
  if (rights.q != null) parts.push('0-0-0');
  return parts.length ? parts.join(' / ') : '—';
}

function render() {
  const selectedMoves = selected ? game.moves(selected) : [];
  const legal = selectedMoves.map(move => move.to);
  // Dropping the king on its own rook also castles — mark those rooks.
  const castleHints = selectedMoves.filter(move => move.castle && game.chess.get(move.to)?.type === 'r').map(move => move.to);
  const check = game.isCheck();
  for (let rank = 8; rank >= 1; rank--) {
    for (let file = 0; file < 8; file++) {
      const square = squareName(file, rank);
      let cell = board.querySelector(`[data-square="${square}"]`);
      if (!cell) {
        cell = document.createElement('button');
        cell.type = 'button';
        cell.dataset.square = square;
        board.append(cell);
      }
      cell.className = `square ${(rank + file) % 2 ? 'dark' : 'light'}`;
      const piece = game.chess.get(square);
      cell.classList.toggle('selected', selected === square);
      cell.classList.toggle('possible', legal.includes(square));
      cell.classList.toggle('last-move', Boolean(lastMove) && (lastMove.from === square || lastMove.to === square));
      cell.classList.toggle('castle-hint', castleHints.includes(square));
      cell.classList.toggle('check', Boolean(piece) && piece.type === 'k' && piece.color === game.turn && check);
      cell.setAttribute('aria-label', `${square}, ${piece ? (piece.color === 'w' ? 'белые, ' : 'чёрные, ') + names[piece.type] : 'пусто'}${legal.includes(square) ? ', возможный ход' : ''}`);
      cell.setAttribute('aria-pressed', String(selected === square));
      let icon = cell.querySelector('.piece');
      if (piece) {
        if (!icon) { icon = document.createElement('img'); icon.className = 'piece'; icon.alt = ''; icon.draggable = false; cell.prepend(icon); }
        setBoardPiece(icon, piece.color, piece.type);
      } else icon?.remove();
      let fileCoord = cell.querySelector('.coord.file'), rankCoord = cell.querySelector('.coord.rank');
      if (rank === 1) {
        if (!fileCoord) { fileCoord = document.createElement('span'); fileCoord.className = 'coord file'; cell.append(fileCoord); }
        fileCoord.textContent = FILES[file];
      } else fileCoord?.remove();
      if (file === 0) {
        if (!rankCoord) { rankCoord = document.createElement('span'); rankCoord.className = 'coord rank'; cell.append(rankCoord); }
        rankCoord.textContent = String(rank);
      } else rankCoord?.remove();
    }
  }

  $('back-rank').textContent = game.backRank;
  $('white-castling').textContent = `рокировки: ${castlingLabel('w')}`;
  $('black-castling').textContent = `рокировки: ${castlingLabel('b')}`;
  status.textContent = game.isCheckmate() ? `Мат. Победа ${game.turn === 'w' ? 'чёрных' : 'белых'}.`
    : game.isStalemate() ? 'Пат — ничья.'
    : game.isDraw() ? 'Ничья.'
    : `${game.turn === 'w' ? 'Ход белых' : 'Ход чёрных'}${check ? ' · шах' : ''}`;
  status.closest('.status-card')?.querySelector('.status-dot')?.classList.toggle('is-check', check);
  renderHistory();
}

function renderHistory() {
  const sans = game.sanHistory();
  moveList.replaceChildren();
  for (let i = 0; i < sans.length; i += 2) {
    const row = document.createElement('li');
    row.innerHTML = `<span class="move-number">${i / 2 + 1}.</span><span>${sans[i]}</span><span>${sans[i + 1] || ''}</span>`;
    moveList.append(row);
  }
  $('empty-moves').hidden = sans.length > 0;
  $('move-count').textContent = String(sans.length).padStart(2, '0');
}

function playSquare(from, to) {
  const options = game.moves(from);
  const choice = options.find(move => move.to === to);
  if (!choice) return false;
  if (choice.promotion) { askPromotion(from, to); return true; }
  const played = game.move({from, to});
  if (!played) return false;
  lastMove = {from: played.from ?? from, to: played.to ?? to};
  selected = null;
  sound.play(played);
  render();
  return true;
}

function askPromotion(from, to) {
  pending = {from, to};
  promotion.hidden = false;
  promotionOptions.replaceChildren();
  for (const type of ['q', 'r', 'b', 'n']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', names[type]);
    const icon = document.createElement('img');
    icon.alt = '';
    setBoardPiece(icon, game.turn, type);
    button.append(icon);
    button.addEventListener('click', () => {
      const played = game.move({from, to, promotion: type});
      pending = null; promotion.hidden = true; selected = null;
      if (played) { lastMove = {from, to}; render(); }
    });
    promotionOptions.append(button);
  }
  promotionOptions.querySelector('button')?.focus();
}

board.addEventListener('click', event => {
  const cell = event.target.closest('[data-square]');
  if (!cell || pending || game.isGameOver()) return;
  const square = cell.dataset.square;
  const piece = game.chess.get(square);
  if (selected && playSquare(selected, square)) return;
  selected = piece && piece.color === game.turn ? square : null;
  render();
});

board.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const current = event.target.closest('[data-square]')?.dataset.square;
  if (!current) return;
  event.preventDefault();
  const file = FILES.indexOf(current[0]), rank = Number(current[1]);
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
  const nextFile = Math.min(7, Math.max(0, file + step[0])), nextRank = Math.min(8, Math.max(1, rank + step[1]));
  board.querySelector(`[data-square="${FILES[nextFile]}${nextRank}"]`)?.focus();
});

$('new-position').addEventListener('click', () => {
  game = new FischerGame();
  selected = null; lastMove = null; pending = null;
  promotion.hidden = true;
  render();
});

$('undo-move').addEventListener('click', () => {
  if (!game.undo()) return;
  selected = null; lastMove = null; pending = null;
  promotion.hidden = true;
  render();
});

render();
