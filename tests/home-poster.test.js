import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createHomePosterBanner} from '../pages/home-poster.js';

const markup = `<section id="dashboard-home"><div class="home-poster" data-poster-banner data-active="0">
  <img class="home-poster-slide home-poster-slide--club" data-poster-slide src="/images/chess-club.jpg" alt="Chess Club">
  <figure class="home-poster-slide home-poster-slide--meme" data-poster-slide inert aria-hidden="true"><img src="/images/chess-club-meme.png" alt="Мем"></figure>
  <a class="home-poster-link" data-poster-link href="/clans" data-page="clans" aria-label="Кланы"></a>
  <div class="home-poster-dots" data-poster-dots>
    <button type="button" class="home-poster-dot" data-poster-dot aria-current="true"></button>
    <button type="button" class="home-poster-dot" data-poster-dot aria-current="false"></button>
  </div>
</div></section>`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('home poster banner shifts between both posters, pauses while hovered or hidden, and exposes one at a time', async () => {
  const dom = new JSDOM(markup, {pretendToBeVisual: true}), {window} = dom;
  const root = window.document.querySelector('#dashboard-home');
  const banner = root.querySelector('[data-poster-banner]');
  const slides = banner.querySelectorAll('[data-poster-slide]');
  const dots = banner.querySelectorAll('[data-poster-dot]');
  const link = banner.querySelector('[data-poster-link]');
  const seen = [];
  const observer = new window.MutationObserver(() => seen.push(banner.dataset.active));
  observer.observe(banner, {attributes: true, attributeFilter: ['data-active']});
  const stop = createHomePosterBanner(root, {delay: 25});
  try {
    // Only the first poster is exposed until the banner shifts on its own.
    assert.equal(banner.dataset.active, '0');
    assert.equal(slides[0].hasAttribute('inert'), false);
    assert.equal(slides[1].hasAttribute('inert'), true);
    assert.equal(link.getAttribute('aria-hidden'), 'false');

    await sleep(200);
    assert.ok(seen.length >= 2, `banner keeps shifting (${seen.join(',')})`);
    assert.deepEqual([...new Set(seen)].sort(), ['0', '1'], 'both posters take turns');
    for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1], 'consecutive shifts alternate');

    // Whichever poster is up, exactly one slide is exposed and one is inert.
    const active = Number(banner.dataset.active);
    assert.equal(slides[active].getAttribute('aria-hidden'), 'false');
    assert.equal(slides[active].hasAttribute('inert'), false);
    assert.equal(slides[1 - active].getAttribute('aria-hidden'), 'true');
    assert.equal(slides[1 - active].hasAttribute('inert'), true);
    assert.equal(dots[active].getAttribute('aria-current'), 'true');
    assert.equal(link.hasAttribute('inert'), active !== 0, 'the clans link follows the poster it sits on');

    // Hovering freezes the rotation so the poster can be read.
    banner.dispatchEvent(new window.Event('pointerenter'));
    const frozen = seen.length;
    await sleep(150);
    assert.equal(seen.length, frozen, 'hover pauses the shift');
    banner.dispatchEvent(new window.Event('pointerleave'));

    // The dots switch posters by hand.
    dots[0].dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
    assert.equal(banner.dataset.active, '0');
    assert.equal(dots[0].getAttribute('aria-current'), 'true');
    assert.equal(link.hasAttribute('inert'), false);

    // Navigating away from the home view freezes the timer too.
    root.hidden = true;
    await sleep(30);
    const hiddenAt = seen.length;
    await sleep(150);
    assert.equal(seen.length, hiddenAt, 'a hidden view does not shift');
    root.hidden = false;
    await sleep(150);
    assert.ok(seen.length > hiddenAt, 'rotation resumes when the view returns');

    stop();
    const stoppedAt = seen.length;
    await sleep(150);
    assert.equal(seen.length, stoppedAt, 'destroy stops the rotation');
  } finally {
    stop();
    observer.disconnect();
    window.close();
  }
});

test('home poster banner stays inert when there is nothing to shift', () => {
  const dom = new JSDOM('<section id="dashboard-home"><div class="home-poster" data-poster-banner><img data-poster-slide src="/a.jpg" alt=""></div></section>');
  const root = dom.window.document.querySelector('#dashboard-home');
  const stop = createHomePosterBanner(root);
  assert.equal(typeof stop, 'function');
  stop();
  assert.equal(createHomePosterBanner(null)(), undefined);
  dom.window.close();
});
