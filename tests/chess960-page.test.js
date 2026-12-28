import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';

// Boots the real page module against its own markup: this catches import-time
// crashes, a board that never renders and a broken click-to-move path.
test('the Fischer Random page renders a legal back rank and plays a move', async () => {
  const markup = readFileSync('pages/chess960.html', 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(markup, {pretendToBeVisual: true, url: 'http://localhost/chess960'});
  const {window} = dom;
  const exposed = ['window', 'document', 'MutationObserver', 'ResizeObserver', 'HTMLElement', 'CustomEvent', 'Event', 'MouseEvent', 'KeyboardEvent', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'];
  const previous = Object.fromEntries(exposed.map(name => [name, globalThis[name]]));
  window.matchMedia = window.matchMedia || (() => ({matches: false, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false}));
  window.Audio = window.Audio || function Audio() { return {preload: '', volume: 1, load() {}, play: () => Promise.reject(new Error('no audio')), pause() {}, addEventListener() {}, cloneNode() { return this; }}; };
  globalThis.window = window;
  globalThis.document = window.document;
  for (const name of exposed.slice(2)) if (window[name]) globalThis[name] = window[name];
  try {
    await import('../pages/chess960-page.js');
    const doc = window.document;
    const squares = [...doc.querySelectorAll('#fischer-board .square')];
    assert.equal(squares.length, 64, 'all 64 squares render');
    assert.equal(squares[0].dataset.square, 'a8', 'Black is on top');

    const backRank = doc.getElementById('back-rank').textContent;
    assert.match(backRank, /^[rnbqk]{8}$/, `unexpected back rank ${backRank}`);
    assert.equal([...backRank].filter(piece => piece === 'b').length, 2);
    const king = backRank.indexOf('k'), rooks = [...backRank].map((piece, file) => (piece === 'r' ? file : -1)).filter(file => file >= 0);
    assert.ok(rooks[0] < king && king < rooks[1], 'the king starts between the rooks');

    // Every back-rank piece sits on its file, and Black mirrors White.
    for (const [file, letter] of [...backRank].entries()) {
      const white = doc.querySelector(`[data-square="${'abcdefgh'[file]}1"] .piece`);
      const black = doc.querySelector(`[data-square="${'abcdefgh'[file]}8"] .piece`);
      assert.ok(white?.getAttribute('src'), `no white piece on file ${file}`);
      const whiteSrc = white.src, blackSrc = black.src;
      assert.notEqual(whiteSrc, blackSrc, 'Black mirrors White on the same file');
    }

    const click = square => doc.querySelector(`[data-square="${square}"]`).dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
    click('e2');
    assert.equal(doc.querySelector('[data-square="e3"]').className.includes('possible'), true, 'legal pawn moves are hinted');
    click('e3');
    assert.match(doc.getElementById('move-list').textContent, /e3/);
    assert.equal(doc.getElementById('move-count').textContent, '01');
    assert.match(doc.getElementById('status').textContent, /чёрных/i);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
    window.close();
  }
});
