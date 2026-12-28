import '../smooth-scroll.js';
import './game-theme.js';
import { Chess } from 'chess.js';
import { createFischerPosition } from './fischer960.js';
import { createMemberBoard } from './member-board.js';
import { createBoardAnnotations } from './board-annotations.js';
import { renderCaptures, renderThreats, cancelCaptureFlights } from './board-insights.js';
import { createMoveHistory, historyTransition, historyKeyTarget, historySoundMove } from './move-history.js';
import { createRollingClock } from './rolling-clock.js';
import { createGameSound } from './game-sound.js';
import { setBoardPiece } from './board-pieces.js';

const DEFAULT_TIME_MS = 10 * 60 * 1000; // 10+0
const names = { k: 'король', q: 'ферзь', r: 'ладья', b: 'слон', n: 'конь', p: 'пешка' };
const files = 'abcdefgh';

function formatClock(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const $ = id => document.getElementById(id);
const board = $('board');
const promotion = $('promotion');
const options = $('promotion-options');
const shuffleBtn = $('shuffle-button');
const newGameBtn = $('new-game');
const resignControl = $('resign-control');
const resignDialog = $('resign-dialog');

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const sound = createGameSound(window);
const clocks = {
  w: createRollingClock($('white-clock'), reducedMotion),
  b: createRollingClock($('black-clock'), reducedMotion),
};
const boardView = createMemberBoard({ document, board, reducedMotion });
const annotations = createBoardAnnotations({ document, board, enabled: () => true });
const renderMoves = createMoveHistory({ document, list: $('move-list'), count: $('move-count'), onSelect: showHistory });

let startPos = createFischerPosition();
let chess = new Chess(startPos.fen);
let latestMove = null;
let selected = null;
let pending = null;
let historyIndex = null;
let started = false;
let finished = false;
let statusMessage = '';
let threatKeys = new Set();
let drag = null;
let suppressClick = false;
let remaining = { w: DEFAULT_TIME_MS, b: DEFAULT_TIME_MS };
let lastTickAt = null;
let shuffling = false;

function setStatus(text, urgent = false) {
  statusMessage = text;
  const el = $('status');
  if (el.textContent !== text) el.textContent = text;
  el.parentElement.classList.toggle('urgent', urgent);
}

function updateControls() {
  shuffleBtn.hidden = started || finished;
  shuffleBtn.disabled = shuffling;
  newGameBtn.hidden = !finished;
  resignControl.hidden = !started || finished;
}

function drawClocks() {
  const activeTurn = started && !finished ? chess.turn() : null;
  for (const color of ['w', 'b']) {
    const card = $(color === 'w' ? 'white-clock-card' : 'black-clock-card');
    const ms = remaining[color];
    card.classList.toggle('running', activeTurn === color);
    card.classList.toggle('low', activeTurn === color && ms <= 30000);
    clocks[color].update(formatClock(ms));
  }
}

function updateStatus() {
  if (finished) return;
  const turnLabel = chess.turn() === 'w' ? 'Ход белых.' : 'Ход чёрных.';
  if (chess.isCheck()) {
    setStatus(`Шах! ${turnLabel}`, true);
  } else {
    setStatus(turnLabel, false);
  }
}

function checkGameEnd() {
  if (chess.isCheckmate()) {
    finished = true;
    const winner = chess.turn() === 'w' ? 'Чёрные' : 'Белые';
    setStatus(`Мат. ${winner} победили.`, true);
  } else if (chess.isStalemate()) {
    finished = true;
    setStatus('Пат. Ничья.', true);
  } else if (chess.isThreefoldRepetition() || chess.isInsufficientMaterial() || chess.isDraw()) {
    finished = true;
    setStatus('Ничья.', true);
  }
  updateControls();
  drawClocks();
}

function displayChess() {
  if (historyIndex === null) return chess;
  const pos = new Chess(startPos.fen);
  chess.history().slice(0, historyIndex).forEach(move => pos.move(move));
  return pos;
}

function renderHistory() {
  const count = chess.history().length;
  const index = historyIndex ?? count;
  renderMoves(chess, historyIndex);
  $('history-first').disabled = $('history-prev').disabled = index === 0;
  $('history-next').disabled = $('history-last').disabled = index === count;
}

function showHistory(index) {
  const count = chess.history().length;
  const old = historyIndex ?? count;
  historyIndex = index >= count ? null : Math.max(0, index);
  const target = historyIndex ?? count;
  const transitions = historyTransition(chess, old, target);
  annotations.clear();
  selected = null;
  renderBoard(null, transitions, Math.abs(target - old) === 1 ? chess.history({ verbose: true })[Math.max(old, target) - 1] : null, target === old - 1 ? 'backward' : 'forward');
  renderHistory();
  const move = historySoundMove(chess, old, target);
  if (move) sound.play(move);
  if (historyIndex !== null) setStatus(`Позиция: ход ${historyIndex} из ${count}.`);
  else if (finished) setStatus(statusMessage, true);
  else updateStatus();
}

function renderBoard(animatedMove = null, transitions = [], captureMove = animatedMove, direction = 'forward') {
  cancelCaptureFlights($('white-captured'), $('black-captured'));
  const shown = historyIndex === null ? chess : displayChess();
  const legal = selected && historyIndex === null ? chess.moves({ square: selected, verbose: true }).map(m => m.to) : [];
  const last = historyIndex === null ? latestMove : shown.history({ verbose: true }).at(-1);
  boardView.render({
    shown,
    selected,
    legal,
    last,
    premoves: [],
    actual: null,
    premoveMode: false,
    transitions,
    animatedMove: historyIndex === null ? animatedMove : null,
  });
  renderThreats(shown, chess.turn(), boardView, threatKeys);
  renderCaptures(shown, 'w', $('white-captured'), $('black-captured'), { board, move: captureMove, direction });
}

// Smooth FLIP animation for back-rank pieces shuffling to a new Chess960 setup.
function animateRankShuffle(oldRank, newRank) {
  if (reducedMotion()) return Promise.resolve();
  // Map each piece type occurrence in oldRank -> list of source file indices.
  const oldPositions = {};
  oldRank.forEach((p, i) => {
    (oldPositions[p] ||= []).push(i);
  });
  const animations = [];
  for (const rankNum of [1, 8]) {
    const used = {};
    for (let toFile = 0; toFile < 8; toFile++) {
      const piece = newRank[toFile];
      const idx = (used[piece] = (used[piece] || 0) + 1) - 1;
      const fromFile = oldPositions[piece]?.[idx] ?? toFile;
      if (fromFile === toFile) continue;
      const squareEl = board.querySelector(`[data-square="${files[toFile]}${rankNum}"]`);
      const img = squareEl?.querySelector('.piece');
      if (!img?.animate) continue;
      const dx = (fromFile - toFile) * 100;
      const lift = rankNum === 1 ? -14 : 14;
      img.classList.add('is-shuffling');
      const anim = img.animate(
        [
          { transform: `translate3d(${dx}%, 0, 0) scale(1.04)`, filter: 'drop-shadow(0 4px 6px #0002)', offset: 0 },
          { transform: `translate3d(${dx * 0.4}%, ${lift}%, 0) scale(1.12)`, filter: 'drop-shadow(0 12px 14px #0003)', offset: 0.45 },
          { transform: 'translate3d(0, 0, 0) scale(1)', filter: 'drop-shadow(0 0 0 transparent)', offset: 1 },
        ],
        { duration: 640, delay: toFile * 22, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' },
      );
      anim.onfinish = () => {
        img.classList.remove('is-shuffling');
        anim.cancel();
      };
      animations.push(anim.finished.catch(() => {}));
    }
  }
  return Promise.all(animations);
}

async function shufflePosition(steps = 1) {
  if (shuffling || started || finished) return;
  shuffling = true;
  updateControls();
  selected = null;
  pending = null;
  promotion.hidden = true;
  annotations.clear();
  for (let i = 0; i < steps; i++) {
    const prevRank = startPos.backRank;
    let next = createFischerPosition();
    // Ensure a visibly different arrangement.
    for (let tries = 0; tries < 5 && next.backRank.join('') === prevRank.join(''); tries++) {
      next = createFischerPosition();
    }
    startPos = next;
    chess = new Chess(startPos.fen);
    renderBoard();
    await animateRankShuffle(prevRank, startPos.backRank);
  }
  shuffling = false;
  updateControls();
  renderHistory();
  updateStatus();
}

function resetGame() {
  started = false;
  finished = false;
  latestMove = null;
  selected = null;
  pending = null;
  historyIndex = null;
  promotion.hidden = true;
  annotations.clear();
  remaining = { w: DEFAULT_TIME_MS, b: DEFAULT_TIME_MS };
  lastTickAt = null;
  drawClocks();
  updateControls();
  void shufflePosition(1);
}

function commitMove(from, to, promo = null, animate = true) {
  if (finished || shuffling || historyIndex !== null) return false;
  let move;
  try {
    move = chess.move({ from, to, ...(promo ? { promotion: promo } : {}) });
  } catch {
    return false;
  }
  if (!started) {
    started = true;
    lastTickAt = performance.now();
  } else {
    lastTickAt = performance.now();
  }
  latestMove = move;
  selected = null;
  pending = null;
  promotion.hidden = true;
  renderBoard(animate ? move : null, [], move);
  renderHistory();
  sound.play(move);
  checkGameEnd();
  if (!finished) updateStatus();
  updateControls();
  drawClocks();
  return true;
}

function attempt(from, to, animate = true) {
  if (finished || shuffling || pending || historyIndex !== null || !from || !to) return false;
  const choices = chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!choices.length) return false;
  if (choices.some(m => m.promotion)) {
    pending = { from, to };
    promotion.hidden = false;
    options.replaceChildren();
    setStatus('Выберите фигуру для превращения.', true);
    const color = chess.turn();
    for (const type of ['q', 'r', 'b', 'n']) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', names[type]);
      const img = document.createElement('img');
      setBoardPiece(img, color, type);
      img.alt = '';
      btn.append(img);
      btn.addEventListener('click', () => {
        if (!pending) return;
        const c = pending;
        pending = null;
        promotion.hidden = true;
        commitMove(c.from, c.to, type, true);
      });
      options.append(btn);
    }
    options.firstChild?.focus();
    return true;
  }
  return commitMove(from, to, null, animate);
}

function choose(square) {
  if (!square || finished || shuffling || pending || historyIndex !== null) return;
  if (selected && attempt(selected, square)) return;
  const piece = chess.get(square);
  selected = piece?.color === chess.turn() && selected !== square ? square : null;
  renderBoard();
  board.querySelector(`[data-square="${square}"]`)?.focus();
}

// Pointer drag-and-drop mirroring member-game.js
function moveGhost(d) {
  if (!d.ghost) return;
  d.ghost.style.transform = `translate3d(${d.xNow}px, ${d.yNow}px, 0) translate(-50%, -50%)`;
  d.raf = null;
}
function cancelDrag() {
  if (!drag) return;
  if (drag.raf != null) cancelAnimationFrame(drag.raf);
  drag.cell.classList.remove('dragging');
  drag.ghost?.remove();
  drag = null;
}

board.addEventListener('click', event => {
  sound.prime();
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  choose(event.target.closest('[data-square]')?.dataset.square);
});
board.addEventListener('pointerdown', event => {
  sound.prime();
  if (event.button !== 0 || finished || shuffling || pending || historyIndex !== null) return;
  const cell = event.target.closest('[data-square]');
  const square = cell?.dataset.square;
  const piece = square && chess.get(square);
  if (!piece || piece.color !== chess.turn()) return;
  drag = { from: square, x: event.clientX, y: event.clientY, xNow: event.clientX, yNow: event.clientY, pointer: event.pointerId, cell, ghost: null, raf: null };
});
board.addEventListener('pointermove', event => {
  if (!drag || drag.pointer !== event.pointerId) return;
  drag.xNow = event.clientX;
  drag.yNow = event.clientY;
  if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 5) {
    board.setPointerCapture?.(event.pointerId);
    const size = drag.cell.getBoundingClientRect().width;
    selected = drag.from;
    renderBoard();
    drag.ghost = document.createElement('img');
    drag.ghost.className = 'drag-ghost';
    drag.ghost.alt = '';
    const p = chess.get(drag.from);
    if (p) setBoardPiece(drag.ghost, p.color, p.type);
    drag.ghost.style.setProperty('--drag-size', `${size}px`);
    drag.cell.classList.add('dragging');
    document.body.append(drag.ghost);
    moveGhost(drag);
  }
  if (drag.ghost && drag.raf == null) {
    drag.raf = requestAnimationFrame(() => { if (drag) moveGhost(drag); });
  }
});
board.addEventListener('pointerup', event => {
  if (!drag || drag.pointer !== event.pointerId) return;
  const d = drag;
  if (!d.ghost) { drag = null; return; }
  const target = document.elementFromPoint?.(event.clientX, event.clientY)?.closest('[data-square]')?.dataset.square;
  cancelDrag();
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  if (!target || !attempt(d.from, target)) { selected = null; renderBoard(); }
});
board.addEventListener('pointercancel', event => {
  if (drag?.pointer !== event.pointerId) return;
  cancelDrag();
  selected = null;
  renderBoard();
});

// Controls
let fischerOriginRect = null;
function rectTransform(from, to) {
  const dx = to.left + to.width / 2 - from.left - from.width / 2;
  const dy = to.top + to.height / 2 - from.top - from.height / 2;
  return `translate(${dx}px, ${dy}px) scale(${to.width / Math.max(from.width, 1)}, ${to.height / Math.max(from.height, 1)})`;
}
if (!reducedMotion()) {
  try {
    const raw = window.sessionStorage?.getItem('shahmat.fischer.originRect');
    if (raw) {
      fischerOriginRect = JSON.parse(raw);
      window.sessionStorage.removeItem('shahmat.fischer.originRect');
      const boardArea = document.querySelector('#fischer-game > .board-area');
      const rail = document.querySelector('#fischer-game > .game-rail');
      const ease = 'cubic-bezier(.22,1,.36,1)';
      if (boardArea?.animate) {
        const end = boardArea.getBoundingClientRect();
        boardArea.style.animation = 'none';
        boardArea.animate(
          [{ transform: rectTransform(end, fischerOriginRect), opacity: 0, filter: 'blur(12px)' }, { transform: 'none', opacity: 1, filter: 'blur(0px)' }],
          { duration: 620, delay: 75, easing: ease, fill: 'both' },
        );
      }
      if (rail?.animate) {
        rail.style.animation = 'none';
        rail.animate(
          [{ opacity: 0, transform: 'translateX(12px)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }],
          { duration: 480, delay: 180, easing: ease, fill: 'both' },
        );
      }
    }
  } catch { /* ignore storage errors */ }
}

$('back-to-lobby').addEventListener('click', () => {
  const target = window.parent !== window ? '/pages/game.html?screen=custom' : '/game';
  if (reducedMotion() || window.parent === window) {
    window.location.href = target;
    return;
  }
  const boardArea = document.querySelector('#fischer-game > .board-area');
  const rail = document.querySelector('#fischer-game > .game-rail');
  const rect = boardArea?.getBoundingClientRect();
  try {
    if (rect) window.sessionStorage?.setItem('shahmat.fischer.returnRect', JSON.stringify({ left: rect.left, top: rect.top, width: rect.width, height: rect.height }));
  } catch {}
  const ease = 'cubic-bezier(.22,1,.36,1)';
  if (rail?.animate) rail.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(12px)', filter: 'blur(6px)' }], { duration: 280, easing: ease, fill: 'forwards' });
  if (boardArea?.animate && rect) {
    const to = fischerOriginRect ? rectTransform(rect, fischerOriginRect) : 'scale(.72)';
    boardArea.animate(
      [{ transform: 'none', opacity: 1, filter: 'blur(0px)' }, { transform: to, opacity: 0, filter: 'blur(12px)' }],
      { duration: 390, easing: ease, fill: 'forwards' },
    );
    window.setTimeout(() => { window.location.href = target; }, 220);
  } else {
    window.location.href = target;
  }
});
shuffleBtn.addEventListener('click', () => {
  sound.prime();
  void shufflePosition(1);
});
newGameBtn.addEventListener('click', () => {
  sound.prime();
  resetGame();
});
$('resign-button').addEventListener('click', () => {
  if (!started || finished) return;
  if (typeof resignDialog.showModal === 'function') resignDialog.showModal();
  else resignDialog.setAttribute('open', '');
  $('resign-cancel').focus();
});
$('resign-cancel').addEventListener('click', () => resignDialog.close?.());
$('resign-confirm').addEventListener('click', () => {
  resignDialog.close?.();
  if (!started || finished) return;
  finished = true;
  const winner = chess.turn() === 'w' ? 'Чёрные' : 'Белые';
  setStatus(`Сдача. ${winner} победили.`, true);
  updateControls();
  drawClocks();
});

$('toggle-moves').addEventListener('click', () => {
  const toggle = $('toggle-moves');
  const content = $('history-content');
  const expanded = toggle.getAttribute('aria-expanded') !== 'true';
  toggle.setAttribute('aria-expanded', String(expanded));
  content.classList.toggle('is-collapsed', !expanded);
  content.inert = !expanded;
  content.setAttribute('aria-hidden', String(!expanded));
});
$('history-first').addEventListener('click', () => showHistory(0));
$('history-prev').addEventListener('click', () => showHistory((historyIndex ?? chess.history().length) - 1));
$('history-next').addEventListener('click', () => showHistory((historyIndex ?? chess.history().length) + 1));
$('history-last').addEventListener('click', () => showHistory(chess.history().length));

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || pending || document.querySelector('dialog[open]')) return;
  if (['KeyQ', 'KeyE'].includes(event.code)) {
    threatKeys.add(event.code);
    renderBoard();
    return;
  }
  const length = chess.history().length;
  const target = historyKeyTarget(event.key, event.code, historyIndex ?? length, length);
  if (target !== null) {
    event.preventDefault();
    showHistory(target);
  }
});
document.addEventListener('keyup', event => {
  if (threatKeys.delete(event.code)) renderBoard();
});
window.addEventListener('blur', () => {
  if (threatKeys.size) { threatKeys.clear(); renderBoard(); }
});

// Clock loop (10+0)
const clockInterval = setInterval(() => {
  if (!started || finished || lastTickAt === null) return;
  const now = performance.now();
  const dt = Math.max(0, now - lastTickAt);
  lastTickAt = now;
  const side = chess.turn();
  remaining[side] = Math.max(0, remaining[side] - dt);
  if (remaining[side] <= 0) {
    finished = true;
    const winner = side === 'w' ? 'Чёрные' : 'Белые';
    setStatus(`Время вышло. ${winner} победили.`, true);
    updateControls();
  }
  drawClocks();
}, 200);

window.addEventListener('beforeunload', () => {
  clearInterval(clockInterval);
  annotations.destroy();
  clocks.w.destroy();
  clocks.b.destroy();
  sound.destroy();
});

// Initial render + entrance shuffle animation
renderBoard();
renderHistory();
drawClocks();
updateControls();
updateStatus();
if (!reducedMotion()) {
  const initialRank = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  setTimeout(() => { void animateRankShuffle(initialRank, startPos.backRank); }, 80);
}
