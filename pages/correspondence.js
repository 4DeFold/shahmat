// Correspondence chess page. The server is the only authority: this page previews
// moves for convenience, but every move is recorded by the `correspondence` function.
import { createClient } from '@supabase/supabase-js';
import { Chess } from 'chess.js';
import { setBoardPiece } from './board-pieces.js';
// Same theme and piece-set setup as the game page: applies the account's palette and
// re-renders boards when the piece set changes or a downloaded set becomes ready.
import './game-theme.js';
import { REASON_TEXT, START_FEN } from '../supabase/functions/_shared/correspondence-rules.js';

const $ = id => document.getElementById(id);
const client = createClient('https://eswyxbyddkajysogtglp.supabase.co', 'sb_publishable_w9pinHWr8XK5F9CflsSJmQ_4KFMKzHS');
const FILES = 'abcdefgh';
const state = { games: [], players: {}, friends: [], selected: null, busy: false };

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
const nameOf = id => state.players[id] || 'Соперник';
const opponentId = game => (game.color === 'w' ? game.black_id : game.white_id);

function left(ms) {
  if (ms <= 0) return 'время вышло';
  const day = 86400000, hour = 3600000, minute = 60000;
  const d = Math.floor(ms / day), h = Math.floor((ms % day) / hour), m = Math.floor((ms % hour) / minute);
  return d > 0 ? `${d} д ${h} ч` : h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
}

function statusText(game) {
  if (game.status === 'finished') {
    const reason = REASON_TEXT[game.reason] || game.reason;
    if (game.result === 'draw') return `Ничья: ${reason}`;
    const iWon = (game.result === 'white_win') === (game.color === 'w');
    return `${iWon ? 'Победа' : 'Поражение'}: ${reason}`;
  }
  if (game.turn === game.color) return `Ваш ход · срок ${left(new Date(game.deadline_at).getTime() - Date.now())}`;
  return `Ход соперника · срок ${left(new Date(game.deadline_at).getTime() - Date.now())}`;
}

function renderBoard(game) {
  const chess = new Chess(game.fen);
  let last = null;
  try {
    const replay = new Chess(START_FEN);
    for (const san of game.moves) replay.move(san);
    last = replay.history({ verbose: true }).at(-1) || null;
  } catch { last = null; }
  const flip = game.color === 'b';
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
  $('corr-board').replaceChildren(frag);
  $('corr-board').classList.toggle('flipped', flip);
}

function renderPlayers(game) {
  const top = game.color === 'w' ? game.black_id : game.white_id;
  const bottom = game.color === 'w' ? game.white_id : game.black_id;
  $('corr-top-name').textContent = nameOf(top);
  $('corr-top-colour').textContent = top === game.white_id ? 'белые' : 'чёрные';
  $('corr-bottom-name').textContent = `${nameOf(bottom)} (вы)`;
  $('corr-bottom-colour').textContent = bottom === game.white_id ? 'белые' : 'чёрные';
}

function renderMoves(game) {
  const list = $('corr-move-list');
  list.replaceChildren();
  $('corr-move-count').textContent = String(Math.ceil(game.moves.length / 2)).padStart(2, '0');
  $('corr-moves').hidden = game.moves.length === 0;
  for (let i = 0; i < game.moves.length; i += 2) {
    const li = document.createElement('li');
    li.textContent = `${i / 2 + 1}. ${game.moves[i]}${game.moves[i + 1] ? `  ${game.moves[i + 1]}` : ''}`;
    list.append(li);
  }
}

// Shows only the controls that make sense for the current position.
function renderControls(game) {
  const active = game.status === 'active';
  const mine = game.turn === game.color;
  $('corr-move-form').hidden = !active;
  $('corr-san').disabled = !mine;
  $('corr-move-form').querySelector('button').disabled = !mine;
  $('corr-actions').hidden = !active;
  const offeredByOther = active && game.draw_offer && game.draw_offer !== game.color;
  const offeredByMe = active && game.draw_offer === game.color;
  $('corr-accept').hidden = !offeredByOther;
  $('corr-decline').hidden = !offeredByOther;
  $('corr-draw').hidden = !active || offeredByOther || offeredByMe;
  $('corr-draw').disabled = offeredByMe;
  $('corr-claim').hidden = !(active && mine && game.claimable_draw);
  $('corr-new').hidden = !(game.status === 'finished');
}

function renderGame(game) {
  state.selected = game;
  $('corr-status').textContent = statusText(game);
  $('corr-status-card').hidden = false;
  renderPlayers(game);
  renderBoard(game);
  renderMoves(game);
  renderControls(game);
  renderGameList();
}

// Options use the same radio-list markup as the game page's mode picker.
function option(list, { name, value, title, note, checked, onPick }) {
  const label = document.createElement('label');
  label.className = 'mode-option';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = name;
  input.value = value;
  input.checked = checked;
  input.addEventListener('change', () => onPick());
  const span = document.createElement('span');
  const strong = document.createElement('strong');
  strong.textContent = title;
  const small = document.createElement('small');
  small.textContent = note;
  span.append(strong, small);
  label.append(input, span);
  list.append(label);
}

function renderGameList() {
  const list = $('corr-games');
  list.replaceChildren();
  for (const game of state.games) {
    option(list, {
      name: 'corr-game', value: game.id, title: nameOf(opponentId(game)),
      note: game.status === 'finished' ? statusText(game) : (game.turn === game.color ? 'Ваш ход' : 'Ход соперника'),
      checked: state.selected?.id === game.id,
      onPick: () => void select(game.id),
    });
  }
  $('corr-games-picker').hidden = state.games.length === 0;
}

function renderFriends(filter = '') {
  const list = $('corr-friends');
  list.replaceChildren();
  const needle = filter.trim().toLowerCase();
  const shown = state.friends.filter(f => f.username.toLowerCase().includes(needle));
  for (const friend of shown) {
    option(list, {
      name: 'corr-friend', value: friend.username, title: friend.username, note: 'в друзьях',
      checked: false,
      onPick: () => { $('corr-start').disabled = false; },
    });
  }
  $('corr-start').disabled = true;
}

async function loadFriends() {
  try {
    const { data, error } = await client.rpc('social_friends_snapshot', { p_search: '' });
    if (error) throw error;
    state.friends = (data?.friends || []).filter(f => f.state === 'friend');
    renderFriends($('corr-search').value);
    notice(state.friends.length ? '' : 'В списке друзей пока никого.');
  } catch {
    notice('Не удалось загрузить друзей.');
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
      if (fresh) renderGame(fresh);
    }
    renderGameList();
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
    showPicker('games');
    notice('');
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

// Friend picker is shown while starting a game; the game list otherwise.
function showPicker(which) {
  const friends = which === 'friends';
  $('corr-picker').hidden = !friends;
  $('corr-start').hidden = !friends;
  // Always reachable from the game list, so a first game can be started.
  $('corr-new').hidden = friends;
  $('corr-games-picker').hidden = friends || state.games.length === 0;
  if (friends) renderFriends($('corr-search').value);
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

$('corr-draw').addEventListener('click', () => void act('offer_draw'));
$('corr-accept').addEventListener('click', () => void act('accept_draw'));
$('corr-decline').addEventListener('click', () => void act('decline_draw'));
$('corr-claim').addEventListener('click', () => void act('claim_draw'));
$('corr-resign').addEventListener('click', () => { if (window.confirm('Сдаться в этой партии?')) void act('resign'); });

$('corr-new').addEventListener('click', () => {
  state.selected = null;
  $('corr-status').textContent = '';
  $('corr-status-card').hidden = true;
  $('corr-actions').hidden = true;
  $('corr-move-form').hidden = true;
  showPicker('friends');
  void loadFriends();
});

$('corr-search').addEventListener('input', event => renderFriends(event.target.value));

$('corr-start').addEventListener('click', async () => {
  const picked = document.querySelector('input[name="corr-friend"]:checked');
  if (!picked) return;
  state.busy = true;
  $('corr-start').disabled = true;
  try {
    const data = await call({ action: 'create', opponent: picked.value });
    state.players = { ...state.players, ...(data.players || {}) };
    upsert(data.game);
    showPicker('games');
    renderGame(data.game);
    notice('');
  } catch (error) {
    notice(error.message);
    $('corr-start').disabled = false;
  } finally {
    state.busy = false;
  }
});

// The dashboard sends the account palette colours; apply them like the game page does.
window.addEventListener('message', event => {
  if (event.origin !== window.location.origin || event.data?.type !== 'shahmat-appearance') return;
  const names = { '--page-background': '--bg', '--foreground': '--ink', '--surface': '--surface', '--surface-raised': '--surface-alt', '--line': '--line', '--button-background': '--control', '--button-text': '--control-ink', '--accent': '--accent', '--board-light': '--board-light', '--board-dark': '--board-dark', '--clock-white': '--clock-white', '--clock-black': '--clock-black' };
  for (const [name, target] of Object.entries(names)) {
    const value = event.data.colors?.[name];
    if (typeof value === 'string' && value) document.documentElement.style.setProperty(target, value);
  }
});

// Refresh regularly so a received move, a timeout or a draw offer appears without reload.
setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
renderBoard({ fen: START_FEN, moves: [], color: 'w' });
showPicker('games');
void refresh();
