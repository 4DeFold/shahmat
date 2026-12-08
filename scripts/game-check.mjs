// Browser checks against a running Vite preview. No account or backend is required.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.RESPONSIVE_BASE_URL || 'http://127.0.0.1:4174';
const options = {
  headless: true,
  ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
  ...(process.env.CHROMIUM_EXTRA_ARGS ? { args: process.env.CHROMIUM_EXTRA_ARGS.split(' ') } : {}),
};
for (const width of [280, 390, 1440]) {
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
    await page.addInitScript(() => { Math.random = () => .1; });
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => requests.push(request.url()));
    await page.goto(base);
    await page.locator('#play').click();
    await page.locator('#board').waitFor({ state: 'visible' });
    assert.equal(new URL(page.url()).pathname, '/play');
    await page.locator('#board .square').first().waitFor();
    assert.equal(await page.locator('.square').count(), 64);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}: horizontal overflow`);
    assert.equal(await page.locator('#status').textContent(), 'Ваш ход.');
    await page.locator('[data-square=e2]').click();
    assert.equal(await page.locator('[data-square=e4]').evaluate(el => el.classList.contains('possible')), true);
    await page.locator('[data-square=e4]').click();
    // Refresh immediately, potentially before the bot has replied.
    await page.reload();
    await page.locator('#board').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-square=e4] .piece').count(), 1);
    await page.waitForFunction(() => document.querySelector('#move-list li strong:last-child')?.textContent !== '—');
    assert.match(await page.locator('#move-list').innerText(), /e4/);
    assert.match(await page.locator('#status').innerText(), /Ваш ход/);
    const history = await page.locator('#move-list').innerText();
    await page.reload();
    await page.locator('#board').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#move-list').innerText(), history);
    if (width === 390) await page.screenshot({ path: 'responsive-evidence/game-phone.png', fullPage: true });
    if (width === 1440) await page.screenshot({ path: 'responsive-evidence/game-desktop.png', fullPage: true });
    assert.equal(requests.some(url => url.includes('supabase.co')), false, 'guest game must not contact Supabase');
    await page.locator('#new-game').click();
    await page.locator('#auth-screen').waitFor({ state: 'visible' });
    assert.equal(new URL(page.url()).searchParams.get('mode'), 'signup');
    assert.equal(await page.locator('#tab-signup').getAttribute('aria-pressed'), 'true');
    await page.goBack();
    await page.locator('#board').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#move-list').innerText(), history, 'registration must not erase the game');
    if (width === 390) {
      await page.evaluate(() => localStorage.setItem('shahmat.guest-game.v1', JSON.stringify({ version: 1, moves: ['f3', 'e5', 'g4', 'Qh4#'] })));
      await page.reload();
      await page.locator('#board').waitFor({ state: 'visible' });
      assert.match(await page.locator('#status').innerText(), /Мат/);
      assert.equal(await page.locator('#new-game-countdown').isHidden(), true);
      await page.locator('#new-game').click();
      await page.locator('#auth-screen').waitFor({ state: 'visible' });
      await page.goBack();
      await page.locator('#board').waitFor({ state: 'visible' });
      assert.match(await page.locator('#new-game-countdown').innerText(), /^(60:00|59:\d{2}) до новой партии$/);
      assert.match(await page.locator('#status').innerText(), /Мат/);
      await page.evaluate(() => {
        const save = JSON.parse(localStorage.getItem('shahmat.guest-game.v1'));
        save.newGameAt = Date.now() - 1;
        localStorage.setItem('shahmat.guest-game.v1', JSON.stringify(save));
      });
      await page.reload();
      await page.locator('#board').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#status').innerText(), 'Ваш ход.');
      assert.equal(await page.locator('#new-game-countdown').isHidden(), true);
      assert.equal(await page.locator('#move-list li').count(), 0);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}
// Exercise the other random side in a real browser, including reload persistence.
{
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 850 }, reducedMotion: 'reduce' });
    await page.addInitScript(() => { Math.random = () => .9; });
    await page.goto(`${base}/play`);
    await page.locator('#board .square').first().waitFor();
    assert.equal(await page.locator('#player-color').textContent(), 'Чёрные');
    assert.equal(await page.locator('#board .square').first().getAttribute('data-square'), 'h1');
    assert.equal(await page.locator('.description').count(), 0);
    await page.locator('#status').filter({ hasText: 'Ваш ход' }).waitFor();
    await page.locator('[data-square=e7]').click();
    assert.equal(await page.locator('[data-square=e5]').evaluate(el => el.classList.contains('possible')), true);
    await page.locator('[data-square=e5]').click();
    await page.reload();
    await page.locator('#board .square').first().waitFor();
    assert.equal(await page.locator('#player-color').textContent(), 'Чёрные');
    assert.equal(await page.locator('[data-square=e5] .piece').count(), 1);
  } finally { await browser.close(); }
}
console.log('✓ Guest landing → game, legal move, bot reply, persistence and registration at 280/390/1440px');

// Real pointer gestures, including black orientation and a touch drag. The
// guest page must keep the captured board cells alive when it redraws.
for (const side of ['w', 'b']) {
  const browser = await chromium.launch(options);
  try {
    const context = await browser.newContext({ viewport:{width:900,height:850}, reducedMotion:'reduce' });
    const page = await context.newPage();
    const requests = [];
    page.on('request', req => requests.push(req.url()));
    await page.addInitScript(color => localStorage.setItem('shahmat.guest-game.v1', JSON.stringify({version:1,moves: color==='w'?[]:['e4'],playerColor:color})), side);
    await page.goto(`${base}/play`);
    await page.locator('#board .square').first().waitFor();
    const from=side==='w'?'e2':'e7', to=side==='w'?'e4':'e5';
    const centre=async sq=>{const r=await page.locator(`[data-square=${sq}]`).boundingBox();return {x:r.x+r.width/2,y:r.y+r.height/2};};
    const a=await centre(from), b=await centre(to);
    await page.mouse.move(a.x,a.y); await page.mouse.down({button:'right'});
    await page.mouse.move(b.x,b.y,{steps:8}); await page.mouse.up({button:'right'});
    assert.equal(await page.locator(`.annotation-item[data-annotation="${from}-${to}"]`).count(),1,`${side}: arrow`);
    await page.mouse.move(a.x,a.y); await page.mouse.down();
    await page.mouse.move(b.x,b.y,{steps:8});
    assert.equal(await page.locator('.drag-ghost').count(),1,`${side}: dragging feedback`);
    await page.mouse.up();
    await page.waitForFunction(square=>!!document.querySelector(`[data-square="${square}"] .piece`),to);
    assert.equal(await page.locator('.annotation-item').count(),0,`${side}: left click clears arrows`);
    await page.waitForFunction(color=>JSON.parse(localStorage.getItem('shahmat.guest-game.v1')).moves.length >= (color==='w'?2:3),side,{timeout:15000});
    assert.ok(requests.some(url=>url.includes('/engines/rafflesia-398a4c0.js')),'the same local worker as level 1 must load');
    assert.equal(requests.some(url=>url.includes('stockfish')),false,'guest must not load the large Stockfish engine');
    await context.close();
  } finally { await browser.close(); }
}
{
  const browser = await chromium.launch(options);
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
    const page=await context.newPage();
    await page.addInitScript(()=>localStorage.setItem('shahmat.guest-game.v1',JSON.stringify({version:1,moves:[],playerColor:'w'})));
    await page.goto(`${base}/play`); await page.locator('#board .square').first().waitFor();
    const from=await page.locator('[data-square=e2]').boundingBox(),to=await page.locator('[data-square=e4]').boundingBox();
    const session=await context.newCDPSession(page);
    const point=r=>({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)});
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point(from)]});
    await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point(to)]});
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('shahmat.guest-game.v1')).moves[0]==='e4');
    assert.equal(await page.locator('[data-square=e4] .piece').count(),1,'touch drag places piece');
    await context.close();
  } finally { await browser.close(); }
}
console.log('✓ Guest arrows, mouse drag on both sides, touch drag, and the real level-1 worker');
