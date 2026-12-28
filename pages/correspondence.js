// Correspondence chess page. The server is the only authority: this page previews
// moves for convenience, but every move is recorded by the `correspondence` function.
import { createClient } from '@supabase/supabase-js';
import { Chess } from 'chess.js';
import { setBoardPiece } from './board-pieces.js';
import { REASON_TEXT, START_FEN } from '../supabase/functions/_shared/correspondence-rules.js';

const $ = id => document.getElementById(id);
const client = createClient('https://eswyxbyddkajysogtglp.supabase.co', 'sb_publishable_w9pinHWr8XK5F9CflsSJmQ_4KFMKzHS');
const FILES = 'abcdefgh';
const state = { games: [], players: {}, selected: null, busy: false, timer: null };

async function call(body) {
  const { data, error } = await client.functions.invoke('correspondence', { body, timeout: 12000 });
  if (error) {
    // Non-2xx replies carry the reason (and, on a conflict, the current game) in the body.
    let json = null;
    try { json = await error.context?.json(); } catch { /* network or non-JSON reply */ }
    throw Object.assign(new Error(json?.error || 'Не удалось выполнить запрос. Попробуйте ещё раз.'), { game: json?.game || null });
  }
  if (data?.error) throw Object.assign(new Error(data.error), { game: data.game });
  return data;
}

const notice = text => { $('corr-notice').textContent = text || ''; };

function left(ms) {
  if (ms <= 0) return 'время истекло';
  const day = 86400000, hour = 3600000, minute = 60000;
  const d = Math.floor(ms / day), h = Math.floor((ms % day) / hour), m = Math.floor((ms % hour) / minute);
  return d > 0 ? `${d} д ${h} ч` : h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
}

const nameOf = id => state.players[id] || 'Соперник';
const opponentId = game => (game.color === 'w' ? game.black_id : game.white_id);

function statusText(game) {
  if (game.status === 'finished') {
    const reason = REASON_TEXT[game.reason] || game.reason;
    if (game.result === 'draw') return `Ничья — ${reason}.`;
    const iWon = (game.result === 'white_win') === (game.color === 'w');
    return `${iWon ? 'Победа' : 'Поражение'} — ${reason}.`;
  }
  const mine = game.turn === game.color;
  return mine ? 'Ваш ход.' : `Ход соперника (${nameOf(opponentId(game))}).`;
}

function renderBoard(game) {
  const chess = new Chess(game.fen);
  const last = (() => {
    const replay = new Chess(START_FEN);
    try { for (const san of game.moves) replay.move(san); return replay.history({ verbose: true }).at(-1) || null; } catch { return null; }
  })();
  const flip = game.color === 'b';
  const board = $('corr-board');
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const rank = flip ? i + 1 : 8 - i, file = flip ? 7 - j : j;
    const square = FILES[file] + rank, piece = chess.get(square);
    const cell = document.createElement('span');
    cell.className = `square ${(rank + file) % 2 ? 'dark' : 'light'}`;
    cell.dataset.square = square;
    if (last && (last.from === square || last.to === square)) cell.classList.add('last-move');
    if (piece?.type === 'k' && piece.color === chess.turn() && chess.isCheck()) cell.classList.add('check');
    if (piece) {
      const img = document.createElement('img');
      img.alt = '';
      img.className = 'piece';
      setBoardPiece(img, piece.color, piece.type);
      cell.append(img);
    }
    frag.append(cell);
  }
  board.replaceChildren(frag);
  board.classList.toggle('flipped', flip);
}

function renderPlayers(game) {
  const top = game.color === 'w' ? game.black_id : game.white_id;
  const bottom = game.color === 'w' ? game.white_id : game.black_id;
  $('corr-top').replaceChildren(playerLine(nameOf(top), top === game.white_id ? 'белые' : 'чёрные', game.turn === (top === game.white_id ? 'w' : 'b') && game.status === 'active'));
  $('corr-bottom').replaceChildren(playerLine(`${nameOf(bottom)} (вы)`, bottom === game.white_id ? 'белые' : 'чёрные', game.turn === (bottom === game.white_id ? 'w' : 'b') && game.status === 'active'));
}

function playerLine(name, colour, toMove) {
  const row = document.createElement('div');
  row.className = 'corr-player' + (toMove ? ' is-turn' : '');
  const strong = document.createElement('strong');
  strong.textContent = name;
  const small = document.createElement('small');
  small.textContent = colour;
  row.append(strong, small);
  return row;
}

function renderMoves(game) {
  const list = $('corr-move-list');
  list.replaceChildren();
  $('corr-move-count').textContent = String(Math.ceil(game.moves.length / 2)).padStart(2, '0');
  $('corr-empty').hidden = game.moves.length > 0;
  for (let i = 0; i < game.moves.length; i += 2) {
    const li = document.createElement('li');
    li.textContent = `${i / 2 + 1}. ${game.moves[i]}${game.moves[i + 1] ? `  ${game.moves[i + 1]}` : ''}`;
    list.append(li);
  }
}

function button(text, onClick, className = 'corr-secondary') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function renderActions(game) {
  const box = $('corr-actions');
  box.replaceChildren();
  if (game.status !== 'active') { box.hidden = true; return; }
  box.hidden = false;
  const mine = game.turn === game.color;
  if (game.draw_offer && game.draw_offer !== game.color) {
    box.append(button('Принять ничью', () => act('accept_draw'), 'corr-primary'), button('Отклонить', () => act('decline_draw')));
  } else if (game.draw_offer === game.color) {
    const note = document.createElement('p');
    note.className = 'corr-hint';
    note.textContent = 'Вы предложили ничью. Ожидаем ответ соперника.';
    box.append(note);
  } else {
    box.append(button('Предложить ничью', () => act('offer_draw')));
  }
  if (mine && game.claimable_draw) {
    const why = game.claimable_draw === 'fifty' ? 'правило 50 ходов' : 'троекратное повторение';
    box.append(button(`Заявить ничью (${why})`, () => act('claim_draw')));
  }
  box.append(button('Сдаться', () => { if (window.confirm('Сдаться в этой партии?')) void act('resign'); }));
}

function renderGame(game) {
  state.selected = game;
  $('corr-status').textContent = statusText(game);
  renderPlayers(game);
  renderBoard(game);
  renderMoves(game);
  renderActions(game);
  const form = $('corr-move-form');
  form.hidden = game.status !== 'active';
  $('corr-san').disabled = game.turn !== game.color;
  form.querySelector('button').disabled = game.turn !== game.color;
  const clock = $('corr-clock');
  clock.hidden = game.status !== 'active';
  if (game.status === 'active') clock.textContent = `${game.turn === game.color ? 'Ваш' : 'Ход соперника'}: срок хода — ${left(new Date(game.deadline_at).getTime() - Date.now())}`;
  renderList();
}

function renderList() {
  const list = $('corr-list');
  list.replaceChildren();
  for (const game of state.games) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'corr-item' + (state.selected?.id === game.id ? ' is-selected' : '');
    b.setAttribute('aria-current', state.selected?.id === game.id ? 'true' : 'false');
    const title = document.createElement('strong');
    title.textContent = `${nameOf(opponentId(game))}`;
    const meta = document.createElement('small');
    meta.textContent = game.status === 'finished' ? (game.result === 'draw' ? 'Ничья' : ((game.result === 'white_win') === (game.color === 'w') ? 'Победа' : 'Поражение')) : (game.turn === game.color ? 'Ваш ход' : 'Ход соперника');
    b.append(title, meta);
    b.addEventListener('click', () => void select(game.id));
    li.append(b);
    list.append(li);
  }
  if (state.games.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'corr-hint';
    empty.textContent = 'Партий пока нет.';
    list.append(empty);
  }
}

async function refresh() {
  if (state.busy) return;
  try {
    const data = await call({ action: 'list' });
    state.games = data.games || [];
    state.players = { ...state.players, ...(data.players || {}) };
    if (state.selected) {
      const fresh = state.games.find(g => g.id === state.selected.id);
      if (fresh) renderGame(fresh); else { state.selected = null; $('corr-status').textContent = 'Выберите партию или начните новую.'; }
    }
    renderList();
    notice('');
  } catch (error) {
    notice(error.message);
  }
}

async function select(id) {
  state.busy = true;
  try {
    const data = await call({ action: 'get', gameId: id });
    state.players = { ...state.players, ...(data.players || {}) };
    renderGame(data.game);
  } catch (error) {
    notice(error.message);
  } finally {
    state.busy = false;
  }
}

async function act(type, san) {
  const game = state.selected;
  if (!game) return;
  state.busy = true;
  try {
    const data = await call({ action: type, gameId: game.id, version: game.version, ...(san ? { san } : {}) });
    upsert(data.game);
    renderGame(data.game);
    notice('');
  } catch (error) {
    if (error.game) { upsert(error.game); renderGame(error.game); }
    notice(error.message);
  } finally {
    state.busy = false;
  }
}

function upsert(game) {
  const index = state.games.findIndex(g => g.id === game.id);
  if (index >= 0) state.games[index] = game; else state.games.unshift(game);
}

$('corr-move-form').addEventListener('submit', event => {
  event.preventDefault();
  const game = state.selected;
  const input = $('corr-san');
  const san = input.value.trim();
  if (!game || !san) return;
  // Local preview: catch obvious mistakes before the round trip.
  try { new Chess(game.fen).move(san); } catch { notice(`Ход «${san}» недопустим в этой позиции.`); return; }
  input.value = '';
  void act('move', san);
});

$('corr-new').addEventListener('submit', async event => {
  event.preventDefault();
  const name = $('corr-opponent').value.trim();
  if (!name) return;
  state.busy = true;
  try {
    const data = await call({ action: 'create', opponent: name });
    state.players = { ...state.players, ...(data.players || {}) };
    upsert(data.game);
    $('corr-opponent').value = '';
    renderGame(data.game);
    notice('Партия начата. Ход за белыми.');
  } catch (error) {
    notice(error.message);
  } finally {
    state.busy = false;
  }
});

$('corr-refresh').addEventListener('click', () => void refresh());
// Before a game is chosen, show the starting position so the board is never blank.
renderBoard({ fen: START_FEN, moves: [], color: 'w' });
// Refresh regularly so a received move, a timeout or a draw offer appears without reload.
state.timer = setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
void refresh();
