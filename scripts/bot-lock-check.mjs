// Browser regression: locked levels, forged Enter/click, suspended games,
// actual engine moves and absence of Stockfish downloads.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base=process.env.RESPONSIVE_BASE_URL||'http://127.0.0.1:4174';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--enable-unsafe-swiftshader']}: {})});
const uid='12345678-1234-1234-1234-123456789012', user={id:uid,aud:'authenticated',role:'authenticated',user_metadata:{}};
const token=['e30',Buffer.from(JSON.stringify({sub:uid,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url'),'x'].join('.');
const session={access_token:token,token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,refresh_token:'mock',user};
const old={id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',user_id:uid,level:3,moves:['e4','e5'],status:'active',started_at:new Date(Date.now()-61000).toISOString(),updated_at:new Date().toISOString()};
try {
 const page=await browser.newPage({reducedMotion:'reduce'}),requests=[],errors=[];
 page.on('request',r=>requests.push(r.url()));page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({session,old})=>{Math.random=()=>.1;localStorage.setItem('sb-eswyxbyddkajysogtglp-auth-token',JSON.stringify(session));localStorage.setItem('shahmat.bot-games.v1.'+session.user.id,JSON.stringify({current:old,pending:[]}));},{session,old});
 await page.route('https://eswyxbyddkajysogtglp.supabase.co/**',route=>{const path=new URL(route.request().url()).pathname;return route.fulfill({json:path==='/auth/v1/user'?user:path==='/rest/v1/profiles'?{username:'Alice',bio:'',palette:'forest'}:path==='/rest/v1/bot_games'?[]:{game:null}})});
 await page.goto(base+'/pages/bot-game.html');
 await page.locator('#bot-play:not([disabled])').waitFor();
 assert.equal(await page.locator('#bot-suspended').isVisible(),true);
 for(let i=1;i<6;i++){
  await page.locator('#bot-next').click();
  assert.equal(await page.locator('#bot-play').isDisabled(),true);
  assert.equal(await page.locator('#bot-locked').isVisible(),true);
  await page.locator('body').evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
  await page.locator('#bot-play').evaluate(b=>{b.disabled=false;b.click()});
  assert.equal(await page.locator('#bot-app').getAttribute('data-phase'),'choose');
 }
 for(let i=0;i<5;i++)await page.locator('#bot-prev').click();
 await page.locator('#bot-play').click();await page.locator('#bot-app[data-phase=playing]').waitFor();
 await page.locator('[data-square=e2]').click();await page.locator('[data-square=e4]').click();
 await page.locator('#status').getByText(/Ваш ход/).waitFor({timeout:15000});
 const saved=await page.evaluate(uid=>JSON.parse(localStorage.getItem('shahmat.bot-games.v1.'+uid)),uid);
 assert.equal(saved.suspended[0].id,old.id);assert.equal(saved.current.level,1);assert.equal(saved.current.moves.length,2);
 assert.ok(requests.some(u=>u.includes('/engines/rafflesia-398a4c0.js')));
 assert.equal(requests.some(u=>u.includes('/stockfish/')),false);
 assert.deepEqual(errors,[]);
 console.log('✓ Locked levels reject Enter and forged click; old game preserved; real move works without Stockfish requests');
} finally {await browser.close()}
