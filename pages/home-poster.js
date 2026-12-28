// Home poster banner ─ the Chess Club poster and the "you're excused" meme take
// turns in the same frame so the home hero never looks static.
// Auto-shifting pauses while the banner is hovered, focused, hidden or when the
// visitor asked for reduced motion; the dots switch posters by hand.
const SHIFT_DELAY = 6400;

export function createHomePosterBanner(root, { delay = SHIFT_DELAY } = {}) {
  const banner = root?.querySelector?.('[data-poster-banner]');
  if (!banner) return () => {};
  const slides = [...banner.querySelectorAll('[data-poster-slide]')];
  if (slides.length < 2) return () => {};
  const dotsHost = banner.querySelector('[data-poster-dots]');
  const dots = [...banner.querySelectorAll('[data-poster-dot]')];
  const link = banner.querySelector('[data-poster-link]');
  const doc = banner.ownerDocument, win = doc.defaultView;
  const reduce = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const wrap = value => ((value % slides.length) + slides.length) % slides.length;
  let index = wrap(Number(banner.dataset.active) || 0);
  let timer = 0, hovered = false, focused = false, destroyed = false;

  function show(next) {
    index = wrap(next);
    banner.dataset.active = String(index);
    slides.forEach((slide, i) => {
      const current = i === index;
      slide.classList.toggle('is-current', current);
      slide.setAttribute('aria-hidden', String(!current));
      // Keep the covered slide out of the tab order and the a11y tree.
      if (current) slide.removeAttribute('inert'); else slide.setAttribute('inert', '');
    });
    dots.forEach((dot, i) => dot.setAttribute('aria-current', String(i === index)));
    if (link) {
      const exposed = index === 0;
      if (exposed) link.removeAttribute('inert'); else link.setAttribute('inert', '');
      link.setAttribute('aria-hidden', String(!exposed));
    }
  }

  function playable() {
    return !destroyed && !hovered && !focused && !reduce?.matches && !doc.hidden && !banner.closest('[hidden]');
  }
  function stop() { if (timer) { win.clearTimeout(timer); timer = 0; } }
  function schedule() {
    if (timer || !playable()) return;
    timer = win.setTimeout(() => { timer = 0; show(index + 1); schedule(); }, delay);
  }
  function sync() { stop(); schedule(); }

  const onEnter = () => { hovered = true; sync(); };
  const onLeave = () => { hovered = false; sync(); };
  // Only keyboard focus pauses: a mouse click on a dot should keep the posters
  // rotating, while tabbing into the banner must stop them.
  const keyboardFocus = target => { try { return !!target?.matches?.(':focus-visible'); } catch { return false; } };
  const onFocusIn = event => { if (!keyboardFocus(event.target)) return; focused = true; sync(); };
  const onFocusOut = event => { if (!banner.contains(event.relatedTarget)) { focused = false; sync(); } };
  const onDotKey = event => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = wrap(index + step);
    show(next);
    dots[next]?.focus();
    sync();
  };

  banner.addEventListener('pointerenter', onEnter);
  banner.addEventListener('pointerleave', onLeave);
  banner.addEventListener('focusin', onFocusIn);
  banner.addEventListener('focusout', onFocusOut);
  dotsHost?.addEventListener('keydown', onDotKey);
  const dotHandlers = dots.map((dot, i) => {
    const handler = () => { show(i); sync(); };
    dot.addEventListener('click', handler);
    return () => dot.removeEventListener('click', handler);
  });
  doc.addEventListener('visibilitychange', sync);
  reduce?.addEventListener?.('change', sync);

  // Pause as soon as any ancestor gets the hidden attribute (view switching).
  const observer = new win.MutationObserver(sync);
  for (let el = banner; el; el = el.parentElement) observer.observe(el, { attributes: true, attributeFilter: ['hidden'] });

  show(index);
  schedule();

  return function destroy() {
    if (destroyed) return;
    destroyed = true;
    stop();
    observer.disconnect();
    banner.removeEventListener('pointerenter', onEnter);
    banner.removeEventListener('pointerleave', onLeave);
    banner.removeEventListener('focusin', onFocusIn);
    banner.removeEventListener('focusout', onFocusOut);
    dotsHost?.removeEventListener('keydown', onDotKey);
    for (const off of dotHandlers) off();
    doc.removeEventListener('visibilitychange', sync);
    reduce?.removeEventListener?.('change', sync);
  };
}
