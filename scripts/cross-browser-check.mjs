// Run against a local dev or production preview server. No real Supabase writes.
// BROWSERS=chromium,firefox,webkit npm run test:cross-browser
// Optional: CHROMIUM_EXECUTABLE_PATH / FIREFOX_EXECUTABLE_PATH / WEBKIT_EXECUTABLE_PATH.
import assert from 'node:assert/strict';
import {chromium, firefox, webkit} from 'playwright';
import {Chess} from 'chess.js';

const base=process.env.RESPONSIVE_BASE_URL||'http://127.0.0.1:4270';
const requested=(process.env.BROWSERS||'chromium,firefox,webkit').split(',').map(x=>x.trim()).filter(Boolean);
const engines={chromium,firefox,webkit};
const id='12345678-1234-1234-1234-123456789012';
const user={id,aud:'authenticated',role:'authenticated',user_metadata:{palette:'forest'}};
const token=['e30',Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url'),'x'].join('.');
const session={access_token:token,token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,refresh_token:'mock',user};
const game={id:'fixture',white_name:'Alice',black_name:'Bob',mode:'blitz',moves:['e4','d5','exd5','Qxd5','Nf3'],turn:'b',version:5,status:'active',white_ms:150000,black_ms:155000,white_yar:1100,black_yar:1200};
const board=new Chess();for(const move of game.moves)board.move(move);
for(const name of requested){
 assert.ok(engines[name],`Unknown browser: ${name}`);
 const executablePath=process.env[`${name.toUpperCase()}_EXECUTABLE_PATH`];
 const args=name==='chromium' && process.env.CHROMIUM_EXTRA_ARGS ? process.env.CHROMIUM_EXTRA_ARGS.split(' ') : [];
 const browser=await engines[name].launch({headless:true,...(executablePath?{executablePath}:{}),args});
 try{
  for(const viewport of [{width:1440,height:900},{width:390,height:844},{width:320,height:568},{width:844,height:390}]){
   const touch=viewport.width<=700 && name!=='firefox';
   const context=await browser.newContext({viewport,hasTouch:touch,reducedMotion:'reduce'}),page=await context.newPage(),errors=[];
   const press=locator=>touch?locator.tap():locator.click();
   async function checkBoardLayout(root,label){
    const geometry=await root.locator('#board').evaluate(board=>{
     const frame=board.closest('.board-frame'),wrap=frame.closest('.board-wrap, .board-section');
     const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
     const avatars=[...wrap.querySelectorAll('.player-row .avatar')];
     const rows=[...wrap.querySelectorAll('.player-row')];return {board:rect(board),frame:rect(frame),avatars:avatars.map(rect),info:rows.map(row=>({name:rect(row.querySelector('.player-info > :first-child')), captures:rect(row.querySelector('.captured-pieces'))})),border:getComputedStyle(board).borderTopWidth,padding:getComputedStyle(frame).paddingTop,radius:avatars.map(a=>getComputedStyle(a).borderRadius),avatarBorders:avatars.map(a=>getComputedStyle(a).borderTopWidth),outlines:avatars.map(a=>getComputedStyle(a,'::after').content)};
    });
    const {board,frame,avatars,info,border,padding,radius,avatarBorders,outlines}=geometry;
    assert.equal(border,'0px',`${name} ${label} border`);assert.equal(padding,'0px',`${name} ${label} frame padding`);
    assert.equal(avatars.length,2,`${name} ${label} avatars`);
    assert.ok(radius.every(r=>r==='0px')&&avatarBorders.every(x=>x==='0px')&&outlines.every(x=>x==='none'),`${name} ${label} avatar corners and border`);
    avatars.forEach(avatar=>assert.ok(Math.abs(avatar.width-frame.width/13)<1&&Math.abs(avatar.height-frame.width/13)<1,`${name} ${label} avatar 1/13 of board ${JSON.stringify(geometry)}`));
    info.forEach((part,i)=>{const middle=(avatars[i].top+avatars[i].bottom)/2;assert.ok(part.name.bottom<=middle+1&&part.captures.top>=middle-1,`${name} ${label} two-line layout ${JSON.stringify(geometry)}`);});
    assert.ok(Math.abs(frame.width-board.width)<1,`${name} ${label} board fills frame`);
    assert.ok(Math.abs(avatars[0].left-frame.left)<1&&Math.abs(avatars[1].left-frame.left)<1,`${name} ${label} aligned edges ${JSON.stringify(geometry)}`);
    assert.ok(Math.abs(avatars[0].bottom-frame.top)<1&&Math.abs(avatars[1].top-frame.bottom)<1,`${name} ${label} flush avatars ${JSON.stringify(geometry)}`);
   }
   page.on('pageerror',error=>errors.push({route:new URL(page.url()).pathname,message:error.message,stack:error.stack}));
   await page.addInitScript(session=>{
    localStorage.setItem('sb-eswyxbyddkajysogtglp-auth-token',JSON.stringify(session));
    Math.random=()=>.1;
    // Exercise the Safari-compatible UUID fallback, not just the native API.
    Object.defineProperty(Crypto.prototype,'randomUUID',{value:undefined,configurable:true});
    // Deterministic engine fixtures; the real worker is exercised separately.
    window.Worker=class{postMessage(m){if(m && typeof m==='object'){setTimeout(()=>this.onmessage?.({data:{line:['e7e5'],cp:0}}),0);return}if(m==='uci')setTimeout(()=>this.onmessage?.({data:'uciok'}),0);if(m==='isready')setTimeout(()=>this.onmessage?.({data:'readyok'}),0);if(typeof m==='string'&&m.startsWith('go '))setTimeout(()=>this.onmessage?.({data:'bestmove e7e5'}),0);}terminate(){}};
   },session);
   await page.route('https://eswyxbyddkajysogtglp.supabase.co/**',route=>{
    const p=new URL(route.request().url()).pathname, method=route.request().method();
    const fulfill=options=>route.fulfill({...options,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS',...options.headers}});
    if(method==='OPTIONS')return fulfill({status:204,body:''});
    if(p==='/auth/v1/user')return fulfill({json:user});
    if(p==='/rest/v1/profiles')return fulfill({json:{username:'Alice',bio:'Hello',palette:'forest'}});
    if(p.endsWith('/play_lobby_online_counts'))return fulfill({json:[{game_kind:'rated',mode:'blitz',time_control:'3',online:7}]});
    if(p.endsWith('/play_demo_games'))return fulfill({json:[{moves:['f3','e5','g4','Qh4#']}]});
    if(p.endsWith('/profile_public'))return fulfill({json:{username:route.request().postDataJSON().p_name,bio:'Hello',palette:'forest',theme:'light',ratings:{overall:1100},games:{bot:1}}});
    if(p.endsWith('/rank_leaderboard_unit'))return fulfill({json:[{username:'Alice',yar:1100,elo:1000},{username:'Bob',yar:1000,elo:1000}]});
    if(p.endsWith('/rank_my_position_unit'))return fulfill({json:[{username:'Alice',yar:1100,elo:1000,place:1}]});
    if(p.endsWith('/profile_piece_sets'))return fulfill({json:[{username:'Bob',piece_set:'chessnut'}]});
    if(p.endsWith('/my_archive_stats'))return fulfill({json:{bullet:2,blitz:16,rapid:4,classical:1,bot:1}});
    if(p.endsWith('/my_archive_all'))return fulfill({json:[{id:'a',mode:'bot',level:1,my_color:'w',moves:['e4','e5'],result:'draw'}]});
    if(p.endsWith('/spectator_modes'))return fulfill({json:[{mode:'blitz',game_count:1}]});
    if(p.endsWith('/spectator_games_sorted'))return fulfill({json:[{...game,fen:board.fen(),move_count:5}]});
    if(p.endsWith('/spectator_game'))return fulfill({json:game});
    if(p==='/rest/v1/profile_media'||p==='/rest/v1/profile_rewards')return fulfill({json:null});
    if(p==='/functions/v1/matchplay'){const body=route.request().postDataJSON();if(body?.action==='current')return fulfill({status:503,json:{error:'offline'}});return fulfill({json:{game:null}});}
    if(method!=='GET' && p==='/rest/v1/bot_games')return fulfill({status:201,json:null});
    return fulfill({json:[]});
   });
   await page.goto(`${base}/home`);await page.locator('#dashboard-home').waitFor({state:'visible'});
   assert.equal(await page.locator('#dashboard-home a[data-page]').count(),6);
   assert.equal(await page.locator('.home-poster').getAttribute('href'),'/clans');
   await page.waitForFunction(()=>document.querySelector('.home-poster img')?.naturalWidth>0);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name} home: horizontal overflow`);
   const homeFit=await page.evaluate(()=>({scroll:document.documentElement.scrollHeight,height:innerHeight,rects:[...document.querySelectorAll('#dashboard-home a[data-page], #dashboard-home h2, .home-poster')].map(el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}})}));
   assert.ok(homeFit.scroll<=homeFit.height+1 && homeFit.rects.every(r=>r.top>=0&&r.bottom<=homeFit.height+1&&r.left>=0&&r.right<=viewport.width+1),`${name} ${viewport.width} home fit ${JSON.stringify(homeFit)}`);
   assert.equal(await page.locator('.home-poster').evaluate(el=>getComputedStyle(el).animationName),'none',`${name} reduced motion`);
   await page.locator('#dashboard-home [data-page=rating]').click(); await page.locator('#page-rating:not([hidden])').waitFor(); assert.equal(new URL(page.url()).pathname,'/rating');
   // World hit targets fill the visible gaps; country and tile selection stay local.
   let worldStarts=0;
   await page.route('**/functions/v1/world-game',async route=>{
    const request=route.request();if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST, OPTIONS'}});
    const body=request.postDataJSON(),moves=body.action==='move'?(body.from==='g1'?['e4','e5','Nf3','Nc6']:['e4','e5']):[];if(body.action==='start')worldStarts++;
    return route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify({game:{id:'12345678-1234-1234-1234-123456789abc',moves,version:moves.length/2,status:'active'}})});
   });
   await page.goto(`${base}/world`);await page.locator('#page-world').waitFor({state:'visible'});
   assert.equal(await page.locator('.world-cell').count(),1981,`${name} world land cells`);
   assert.equal(await page.locator('.world-map path').count(),0,`${name} no borders or geographic outline`);
   assert.equal(await page.locator('.world-frame').evaluate(el=>getComputedStyle(el).borderTopWidth),'1px');
   const worldCell=page.locator('.world-cell').first(),cellBox=await worldCell.boundingBox();
   assert.ok(Math.abs(cellBox.width-cellBox.height)<.15,`${name} ${viewport.width}: square map cell`);
   const country=page.locator('.world-country[data-country="398"]'),worldHit=country.locator('.world-hit').first(),map=page.locator('.world-map');
   const fullBox=await map.getAttribute('viewBox');
   if(!touch && viewport.width===1440){
    await worldHit.hover();
    assert.equal(await country.evaluate(el=>el.matches(':hover')),true,`${name} whole country hovered`);
    assert.equal(await page.locator('.world-country:not(:hover)').first().evaluate(el=>getComputedStyle(el).opacity),'0.55',`${name} other countries fade`);
    // The hit target also covers the gap outside the painted square.
    const gap=await worldHit.evaluate(hit=>{const visible=hit.previousElementSibling,hr=hit.getBoundingClientRect(),vr=visible.getBoundingClientRect();return {x:(hr.left+vr.left)/2,y:(hr.top+hr.bottom)/2}});
    await page.mouse.move(gap.x,gap.y);
    assert.equal(await country.evaluate(el=>el.matches(':hover')),true,`${name} country hovered in the gap`);
    // Physical trackpad-style press, with a small movement while held.
    // The shared press effect must not scale the SVG country (which used
    // to move the hit target away from a held trackpad click).
    await page.emulateMedia({reducedMotion:'no-preference'});
    const point=await worldHit.boundingBox(), countryBefore=await country.boundingBox();
    await page.mouse.move(point.x+point.width/2,point.y+point.height/2);
    await page.mouse.down();await page.waitForTimeout(180);
    const countryPressed=await country.boundingBox();
    assert.ok(Math.abs(countryPressed.x-countryBefore.x)<.1&&Math.abs(countryPressed.width-countryBefore.width)<.1,`${name} country must not wobble while pressed`);
    await page.mouse.move(point.x+point.width/2+3,point.y+point.height/2+2);await page.mouse.up();
    await page.emulateMedia({reducedMotion:'reduce'});
   } else {
    await worldHit.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
   }
   assert.equal(await page.locator('#page-world').getAttribute('data-world-country'),'398');
   await page.waitForFunction(original=>document.querySelector('.world-map').getAttribute('viewBox')!==original,fullBox);
   assert.notEqual(await map.getAttribute('viewBox'),fullBox,`${name} country zoom`);
   assert.equal(await page.locator('.world-country:not(.is-selected)').first().evaluate(el=>getComputedStyle(el).opacity),'0.27');
   assert.equal(await page.locator('.world-country:not(.is-selected) .world-hit').first().evaluate(el=>getComputedStyle(el).pointerEvents),'all',`${name} neighboring countries remain clickable`);
   if(!touch && viewport.width===1440){
    await worldHit.hover();
    assert.equal(await country.locator('.world-tile:not(:hover)').first().evaluate(el=>getComputedStyle(el).opacity),'0.55',`${name} other tiles fade`);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>{window.__worldFrames=[];window.__worldCapture=true;function capture(){if(!window.__worldCapture)return;const map=document.querySelector('.world-map'),game=document.querySelector('.world-game'),cell=document.querySelector('.world-tile.is-chosen .world-cell');if(!game.hidden&&cell&&map.style.transform){const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};window.__worldFrames.push({cell:rect(cell),board:rect(game.querySelector('.board')),opacity:+getComputedStyle(map).opacity,boardOpacity:+getComputedStyle(game.querySelector('.world-game-board-wrap')).opacity,matrix:getComputedStyle(map).transform});}requestAnimationFrame(capture)}requestAnimationFrame(capture)});
    await worldHit.click();
    await page.waitForTimeout(120);
    const flight=await page.evaluate(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};return {cell:rect(document.querySelector('.world-tile.is-chosen .world-cell')),board:rect(document.querySelector('.world-game .board')),opacity:+getComputedStyle(document.querySelector('.world-map')).opacity,rail:document.querySelector('.world-game-rail').style.clipPath}});
    assert.ok(Math.abs(flight.cell.x-flight.board.x)<2&&Math.abs(flight.cell.y-flight.board.y)<2&&Math.abs(flight.cell.width-flight.board.width)<2,`${name} board follows selected map cell ${JSON.stringify(flight)}`);
    assert.ok(flight.opacity<1&&flight.opacity>0&&flight.rail.includes('inset'),`${name} coordinated map fade and rail reveal`);
    await page.waitForTimeout(1000);
    const samples=await page.evaluate(()=>{window.__worldCapture=false;return window.__worldFrames.filter(f=>f.opacity>.05&&f.opacity<.95)});
    assert.ok(samples.length>1,`${name} captures intermediate world frames`);
    for(const f of samples){assert.ok(f.boardOpacity>0&&f.boardOpacity<1&&Math.abs(f.boardOpacity+f.opacity-1)<.01,`${name} board fades in with the map ${JSON.stringify(f)}`);const matrix=f.matrix.match(/^matrix\(([^)]+)\)$/)?.[1].split(',').map(Number);assert.ok(matrix&&Math.abs(matrix[0]-matrix[3])<.0001,`${name} map has uniform scale ${f.matrix}`);for(const k of ['x','y','width','height'])assert.ok(Math.abs(f.cell[k]-f.board[k])<1.5,`${name} cell and board stay aligned ${JSON.stringify(f)}`);assert.ok(Math.abs(f.cell.width-f.cell.height)<1,`${name} cell stays square ${JSON.stringify(f)}`);}
    await page.emulateMedia({reducedMotion:'reduce'});
   }else await worldHit.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
   assert.equal(await worldHit.getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('.world-tile.is-chosen').count(),1);
   await page.locator('.world-game:not([hidden]) .square').first().waitFor();
   assert.equal(await map.evaluate(el=>getComputedStyle(el).opacity),'0',`${name} map fades away`);
   assert.equal(await page.locator('.world-game-back').isVisible(),true);
   assert.equal(await page.locator('.world-game-board-wrap').evaluate(el=>getComputedStyle(el).opacity),'1',`${name} board remains visible after entry`);
   assert.equal(await page.locator('.world-header').evaluate(el=>getComputedStyle(el).opacity),'0',`${name} world heading hidden during a game`);
   // Check ordinary motion too: a filled page-entrance transform can turn the
   // fixed frame into a child of the padded page and clip it at the viewport.
   await page.emulateMedia({reducedMotion:'no-preference'});
   const layout=await page.evaluate(()=>{const r=el=>{const x=el.getBoundingClientRect();return {left:x.left,right:x.right,top:x.top,bottom:x.bottom,width:x.width,height:x.height}};const q=s=>r(document.querySelector(s));return {sidebar:q('.app-sidebar'),frame:q('.world-frame'),area:q('.world-game-board-area'),board:q('.world-game .board'),rail:q('.world-game-rail'),avatars:[...document.querySelectorAll('.world-game-avatar')].map(r),width:innerWidth,height:innerHeight}});
   const {frame:worldFrame,board:worldBoard,rail:worldRail,area:worldArea,avatars}=layout;
   const mobile=viewport.width<=700;
   assert.ok(Math.abs(worldFrame.left-(mobile?0:layout.sidebar.right))<2&&Math.abs(worldFrame.right-layout.width)<2&&Math.abs(worldFrame.top-(mobile?68:0))<2&&Math.abs(worldFrame.bottom-layout.height)<2,`${name} ${viewport.width} world frame fits viewport ${JSON.stringify(layout)}`);
   assert.ok(Math.abs(worldBoard.width-worldBoard.height)<1&&worldBoard.left>=worldArea.left-1&&worldBoard.right<=worldArea.right+1&&worldBoard.top>=worldArea.top-1&&worldBoard.bottom<=worldArea.bottom+1,`${name} ${viewport.width} world board fits its area ${JSON.stringify(layout)}`);
   assert.ok(avatars.every(a=>a.left>=worldFrame.left-1&&a.right<=worldFrame.right+1&&a.top>=worldFrame.top-1&&a.bottom<=worldFrame.bottom+1)&&Math.abs(avatars[0].bottom-worldBoard.top)<1&&Math.abs(avatars[1].top-worldBoard.bottom)<1,`${name} ${viewport.width} avatars are not clipped ${JSON.stringify(layout)}`);
   assert.ok(mobile?worldBoard.bottom<=worldRail.top+1:worldBoard.right<=worldRail.left+1,`${name} ${viewport.width} board avoids rail ${JSON.stringify(layout)}`);
   await page.emulateMedia({reducedMotion:'reduce'});
   assert.equal(worldStarts,0,`${name} no game starts before button`);
   await press(page.locator('.world-game-start'));
   await page.waitForFunction(()=>document.querySelector('.world-game-status')?.textContent==='Ваш ход.');
   assert.equal(worldStarts,1);
   if(!touch&&viewport.width===1440){
    const square=async name=>{const r=await page.locator(`.world-game [data-square="${name}"]`).boundingBox();return {x:r.x+r.width/2,y:r.y+r.height/2}};
    let a=await square('e2'),b=await square('e4');await page.mouse.move(a.x,a.y);await page.mouse.down({button:'right'});await page.mouse.move(b.x,b.y);await page.mouse.up({button:'right'});assert.equal(await page.locator('.world-game .annotation-item').count(),1,`${name} board arrows`);
    await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:6});await page.mouse.up();
    assert.equal(await page.locator('.world-game [data-square="e4"] .piece').count(),1,`${name} optimistic drag move`);
    await press(page.locator('.world-game [data-square="g1"]'));await press(page.locator('.world-game [data-square="f3"]'));assert.ok(await page.locator('.world-game [data-square="f3"]').evaluate(el=>el.classList.contains('premove')),`${name} premove queued`);
    await page.waitForFunction(()=>document.querySelector('.world-game-moves')?.textContent.includes('c6'));assert.equal(await page.locator('.world-game [data-square="f3"] .piece').count(),1);
    await page.emulateMedia({reducedMotion:'no-preference'});await press(page.locator('.world-game [data-history="prev"]'));
    assert.ok(await page.locator('.world-game .history-marker').evaluate(el=>getComputedStyle(el).display!=='none'&&el.getAnimations().length>0),`${name} history highlight animates`);
    await page.emulateMedia({reducedMotion:'reduce'});await press(page.locator('.world-game [data-history="first"]'));assert.equal(await page.locator('.world-game [data-square="e2"] .piece').count(),1);await press(page.locator('.world-game [data-history="last"]'));
    await page.emulateMedia({reducedMotion:'no-preference'});await press(page.locator('.world-game-back'));await page.waitForFunction(()=>{const map=document.querySelector('.world-map');return !document.querySelector('.world-game').hidden&&+getComputedStyle(map).opacity>.001;});
    const reverse=await page.evaluate(()=>({visible:!document.querySelector('.world-game').hidden,opacity:+getComputedStyle(document.querySelector('.world-map')).opacity,boardOpacity:+getComputedStyle(document.querySelector('.world-game-board-wrap')).opacity,transform:document.querySelector('.world-game-board-wrap').style.transform}));assert.ok(reverse.visible&&reverse.opacity>0&&reverse.opacity<1&&reverse.boardOpacity<1&&reverse.boardOpacity>0&&Math.abs(reverse.opacity+reverse.boardOpacity-1)<.01&&reverse.transform.includes('scale'),`${name} return animates board and map ${JSON.stringify(reverse)}`);
    await page.locator('.world-game').waitFor({state:'hidden'});await page.emulateMedia({reducedMotion:'reduce'});
   }else{
    await press(page.locator('.world-game [data-square="e2"]'));await press(page.locator('.world-game [data-square="e4"]'));
    await page.waitForFunction(()=>document.querySelector('.world-game-moves')?.textContent.includes('e5'));await press(page.locator('.world-game-back'));
   }
   await page.locator('.world-back').evaluate(el=>el.click());
   await page.waitForFunction(original=>document.querySelector('.world-map').getAttribute('viewBox')===original,fullBox);
   assert.equal(await map.getAttribute('viewBox'),fullBox);
   await page.unroute('**/functions/v1/world-game');
   await press(page.locator('button[data-world-mode=clans]'));
   assert.equal(await page.locator('button[data-world-mode=clans]').getAttribute('aria-pressed'),'true');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name} world horizontal overflow`);
   for(const route of ['rating','profile','settings','help']){
    await page.goto(`${base}/${route}`);await page.locator(`#page-${route}`).waitFor({state:'visible'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name} ${viewport.width} ${route}: horizontal overflow`);
    if(route==='rating'){
     await page.locator('.rating-row').first().waitFor();await page.waitForFunction(()=>document.querySelectorAll('.rating-row .rating-avatar')[1]?.getAttribute('src')==='/pieces/chessnut/wN.svg');
     for(const image of await page.locator('.rating-row .rating-avatar').all()) {const box=await image.boundingBox();const expected=viewport.width<=700?38:46;assert.ok(Math.abs(box.width-expected)<1&&Math.abs(box.height-expected)<1,`${name}: avatar ${JSON.stringify(box)}`);}
     // Do not abort pending mocked avatar fetches during navigation in WebKit.
     await page.waitForLoadState('networkidle');
    }
    if(route==='profile'){await page.locator('#profile-display-name').getByText('Alice').waitFor();await page.waitForLoadState('networkidle');}
   }
   await page.goto(`${base}/game`);let f=page.frameLocator('#member-game-frame');
   await f.locator('#lobby-stage .kind-card').first().waitFor();
   assert.equal(await f.locator('#lobby-stage .kind-card').count(),2);
   assert.equal(await f.locator('#lobby-site-online').isVisible(),true);
   assert.equal(await f.locator('.kind-card strong').first().evaluate(el=>getComputedStyle(el.parentElement).textAlign),'center');
   const siteBox=await f.locator('#lobby-site-online').boundingBox(); assert.ok(siteBox.y+siteBox.height<=viewport.height+1,`${name} online counter fits`);
   const rects=await f.locator('#lobby-stage .kind-card').evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:innerHeight,width:innerWidth}}));
   for(const r of rects)assert.ok(r.top>=0&&r.left>=0&&r.bottom<=r.height+1&&r.right<=r.width+1,`${name} lobby overflow ${JSON.stringify(rects)}`);
   if(viewport.width<=700)assert.ok(rects[0].bottom<=rects[1].top+1,`${name} mobile cards stacked`);
   await f.locator('#lobby-stage [data-kind=rated] .lobby-online-value').getByText('7').waitFor();
   await press(f.locator('#lobby-stage [data-kind=rated]'));assert.equal(await f.locator('#lobby-stage .choice-card').count(),5);assert.equal(await f.locator('#lobby-site-online').isVisible(),false);assert.equal(await f.locator('#lobby-stage [data-mode=custom]').isEnabled(),true);
   const checkLobbyFit=async()=>{const boxes=await f.locator('#lobby-stage .choice-card, #lobby-back').evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:innerHeight,width:innerWidth}}));for(const r of boxes)assert.ok(r.top>=0&&r.left>=0&&r.bottom<=r.height+1&&r.right<=r.width+1,`${name} choice overflow ${JSON.stringify(boxes)}`);assert.ok(boxes.at(-1).top>=Math.max(...boxes.slice(0,-1).map(b=>b.bottom))-1,'back below cards');};
   await checkLobbyFit();assert.equal(await f.locator('#lobby-stage .choice-icon .choice-symbol').count(),4);assert.equal(await f.locator('#lobby-stage .choice-icon svg').count(),1);
   if(viewport.width===1440){
    await press(f.locator('[data-mode=custom]'));assert.equal(await f.locator('[data-custom]').count(),4);
    await press(f.locator('[data-custom=ultra]'));await f.locator('.custom-game:not([hidden])').waitFor();
    assert.match(await f.locator('.custom-local').textContent(),/без рейтинга/);await press(f.locator('.custom-rail .new-game'));
    await press(f.locator('.custom-board [data-square=e2]'));await press(f.locator('.custom-board [data-square=e4]'));
    assert.equal(await f.locator('.custom-board [data-square=e4] .piece').count(),1);await press(f.locator('.custom-rail .lobby-change'));
    await press(f.locator('[data-custom=daily]'));assert.equal(await f.locator('.custom-clock strong').first().textContent(),'24:00:00');await press(f.locator('.custom-rail .new-game'));
    for(const [from,to] of [['f2','f3'],['e7','e5'],['g2','g4'],['d8','h4']]){await press(f.locator(`.custom-board [data-square=${from}]`));await press(f.locator(`.custom-board [data-square=${to}]`));}
    assert.match(await f.locator('.custom-status').textContent(),/Чёрные.*мат/);await press(f.locator('.custom-rail .lobby-change'));
    await press(f.locator('[data-custom=bughouse]'));assert.equal(await f.locator('.custom-board').count(),2);await press(f.locator('.custom-rail .new-game'));
    const first=f.locator('.custom-board').nth(0),second=f.locator('.custom-board').nth(1);
    for(const [board,from,to] of [[first,'e2','e4'],[first,'d7','d5'],[first,'e4','d5'],[second,'e2','e4']]){await press(board.locator(`[data-square=${from}]`));await press(board.locator(`[data-square=${to}]`));}
    const pocket=f.locator('.custom-board-box').nth(1).locator('.custom-pocket-piece');assert.equal(await pocket.count(),1);await press(pocket);await press(second.locator('[data-square=e6]'));assert.equal(await second.locator('[data-square=e6] .piece').count(),1);
    await press(f.locator('.custom-rail .lobby-change'));await press(f.locator('[data-custom=four]'));assert.equal(await f.locator('.custom-quad .square').count(),160);await press(f.locator('.custom-rail .new-game'));
    await press(f.locator('.custom-quad [data-coord=\"12,3\"]'));await press(f.locator('.custom-quad [data-coord=\"10,3\"]'));assert.match(await f.locator('.custom-status').textContent(),/Синие/);
    for(const color of ['Красные','Синие','Жёлтые']){await press(f.locator('.custom-actions summary'));await press(f.locator('.custom-resign').filter({hasText:color}));}
    assert.match(await f.locator('.custom-status').textContent(),/Зелёные.*победа по очкам/);
    await press(f.locator('.custom-rail .lobby-change'));await press(f.locator('#lobby-back'));
   } else {
    await press(f.locator('[data-mode=custom]'));
    for(const [id,board,count] of [['ultra','.custom-board',1],['daily','.custom-board',1],['bughouse','.custom-board',2],['four','.custom-quad',1]]){
     await press(f.locator(`[data-custom=${id}]`));await f.locator('.custom-game:not([hidden])').waitFor({state:'visible'});
     assert.equal(await f.locator(board).count(),count,`${name} ${viewport.width} ${id} opens without matchmaking`);
     for(const node of await f.locator(board).all()){const box=await node.boundingBox();assert.ok(box?.width>0&&box?.height>0,`${name} ${viewport.width} ${id} visible board`);}
     await press(f.locator('.custom-rail .lobby-change'));
    }
    await press(f.locator('#lobby-back'));
   }
   await press(f.locator('#lobby-stage .choice-card').nth(1));assert.equal(await f.locator('#lobby-stage .time-card').count(),4);await checkLobbyFit();assert.equal(await f.locator('#lobby-stage .time-card .choice-icon').count(),0);await f.locator('#lobby-stage .time-card').first().locator('.lobby-online-value').getByText('7').waitFor();await press(f.locator('#lobby-stage .time-card').nth(0));
   await f.locator('#board .square').first().waitFor({state:'visible'});assert.equal(await f.locator('#board .square').count(),64);await checkBoardLayout(f,'online');
   await page.goto(`${base}/archive`);f=page.frameLocator('#archive-frame');await f.locator('[data-count=total]').getByText('24').waitFor();assert.equal(await f.locator('#archive-app > .archive-loading-overlay #archive-status').count(),1);assert.equal(await f.locator('[data-count=blitz]').textContent(),'16');await f.locator('.archive-card').first().click();assert.equal(await f.locator('#archive-stats').isVisible(),false);await f.locator('#archive-detail').waitFor({state:'visible'});assert.equal(await f.locator('#board .square').count(),64);await checkBoardLayout(f,'archive');assert.equal(await f.locator('#black-name').textContent(),'Бот 1 уровень');assert.match(await f.locator('#archive-top-avatar').getAttribute('src'),/bP\.svg$/);
   await page.goto(`${base}/watch`);f=page.frameLocator('#watch-frame');await f.locator('[data-game-id=fixture]').click();await f.locator('#white-name').getByText('Alice').waitFor();await checkBoardLayout(f,'watch');assert.equal(await f.locator('#white-captured img').count(),1);assert.equal(await f.locator('#black-captured img').count(),1);await f.locator('#history-prev').click();assert.equal(await f.locator('[data-square=g1] .piece').count(),1);
   await page.goto(`${base}/bot`);f=page.frameLocator('#bot-game-frame');await press(f.locator('#bot-play:not([disabled])'));await f.locator('#bot-app[data-phase=playing]').waitFor();await checkBoardLayout(f,'bot');assert.equal(await f.locator('#game-bot-name').textContent(),'Бот 1 уровень');assert.match(await f.locator('#game-bot-piece').getAttribute('src'),/bP\.svg$/);await press(f.locator('[data-square=e2]'));await press(f.locator('[data-square=e4]'));await f.locator('[data-square=e5] .piece').waitFor();
   await page.goto(`${base}/play`);await page.locator('#board .piece').first().waitFor();await checkBoardLayout(page,'guest');await press(page.locator('[data-square=e2]'));await press(page.locator('[data-square=e4]'));await page.locator('[data-square=e4] .piece').waitFor();
   if(errors.length) console.error('BROWSER_ERRORS_JSON',JSON.stringify(errors));
   assert.deepEqual(errors,[],`${name} ${viewport.width} browser errors`);
   await context.close();
   console.log(`✓ ${name} ${viewport.width}×${viewport.height}: home, rating, profile, settings, help, online, archive, watch, bot and guest`);
  }
 } finally {await browser.close();}
}
