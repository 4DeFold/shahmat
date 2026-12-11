import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createRatingView } from '../pages/rating.js';
const html = await readFile('pages/rating.html','utf8');
const tick = () => new Promise(resolve => setTimeout(resolve,0));
test('rating switches modes, escapes names, and ignores stale requests', async () => {
  const dom=new JSDOM(html); const root=dom.window.document.querySelector('section');
  const requests=[]; const client={rpc:(fn,args)=>(fn==='profile_avatars'||fn==='profile_avatar_themes'||fn==='profile_piece_sets')?Promise.resolve({data:[]}):new Promise(resolve=>requests.push({fn,args,resolve}))};
  const view=createRatingView(root,client); const first=view.refresh();
  root.querySelector('[data-rating-mode="rapid"]').click();
  await Promise.resolve();
  assert.deepEqual(requests.map(r=>r.args.p_mode),['overall','rapid']);
  requests[1].resolve({data:[{username:'<b>Player</b>',yar:1234.5,ranked:true},{username:'New',yar:1000,ranked:false}],error:null}); await tick();
  requests[0].resolve({data:[{username:'stale',yar:20,ranked:true}],error:null}); await first;
  assert.equal(root.querySelector('[data-rating-mode="rapid"]').getAttribute('aria-pressed'),'true');
  assert.equal(root.querySelector('.rating-player').textContent,'<b>Player</b>');
  assert.equal(root.querySelector('.rating-player b'),null);
  assert.equal(root.querySelector('.rating-score').textContent.replace(/\s/g,''),'1235');
  assert.equal(root.querySelector('.rating-avatar').getAttribute('src'),'/pieces/cburnett/wN.svg');
  assert.equal(root.querySelectorAll('.rating-row')[1].querySelector('.rating-place').textContent,'2');
  assert.equal(root.querySelector('.rating-board').getAttribute('aria-busy'),'false');
  root.querySelector('[data-rating-mode="blitz"]').click(); await Promise.resolve(); requests[2].resolve({error:'unavailable'}); await tick();
  assert.equal(root.querySelector('.rating-retry').hidden,false);
  root.querySelector('.rating-retry').click(); await Promise.resolve(); requests[3].resolve({data:[],error:null}); await tick();
  assert.equal(root.querySelector('.rating-status').textContent,'Пока нет игроков');
  dom.window.close();
});

test('fresh cached modes avoid duplicate requests and pending requests are shared', async () => {
  const dom=new JSDOM(html); const root=dom.window.document.querySelector('section');
  const requests=[]; const client={rpc:(fn,args)=>(fn==='profile_avatars'||fn==='profile_avatar_themes'||fn==='profile_piece_sets')?Promise.resolve({data:[]}):new Promise(resolve=>requests.push({fn,args,resolve}))};
  const view=createRatingView(root,client);
  const first=view.refresh(); const duplicate=view.refresh(); await Promise.resolve();
  assert.equal(requests.length,1);
  requests[0].resolve({data:[{username:'First',yar:1001,ranked:true}],error:null});
  await Promise.all([first,duplicate]);
  root.querySelector('[data-rating-mode="rapid"]').click(); await Promise.resolve();
  requests[1].resolve({data:[{username:'Rapid',yar:1200,ranked:true}],error:null}); await tick();
  root.querySelector('[data-rating-mode="overall"]').click(); await tick();
  assert.equal(requests.length,2); assert.equal(root.querySelector('.rating-player').textContent,'First');
  root.querySelector('[data-rating-mode="rapid"]').click(); await tick();
  assert.equal(requests.length,2); assert.equal(root.querySelector('.rating-player').textContent,'Rapid');
  assert.equal(root.querySelector('.rating-board').getAttribute('aria-busy'),'false');
  view.destroy(); dom.window.close();
});

test('synchronous errors can be retried; destroying ignores an outstanding result', async () => {
  const dom=new JSDOM(html); const root=dom.window.document.querySelector('section');
  let count=0, finish; const client={rpc:()=>{ count++; if(count===1) throw new Error('offline'); return new Promise(resolve=>{finish=resolve;}); }};
  const view=createRatingView(root,client); await view.refresh();
  assert.equal(root.querySelector('.rating-retry').hidden,false);
  root.querySelector('.rating-retry').click(); await Promise.resolve();
  assert.equal(count,2); view.destroy(); finish({data:[{username:'After',yar:1000,ranked:true}],error:null}); await tick();
  assert.equal(root.querySelector('.rating-player'),null); dom.window.close();
});

test('personal position stays visible outside the top 100 and stale mode replies are ignored', async () => {
  const dom=new JSDOM(html); const root=dom.window.document.querySelector('section');
  const requests=[]; const client={rpc:(fn,args)=>(fn==='profile_avatars'||fn==='profile_avatar_themes'||fn==='profile_piece_sets')?Promise.resolve({data:[]}):new Promise(resolve=>requests.push({fn,args,resolve}))};
  const view=createRatingView(root,client,{showSelf:true});
  const first=view.refresh(); await tick();
  root.querySelector('[data-rating-mode="rapid"]').click(); await tick();
  const find=(fn,mode)=>requests.find(r=>r.fn===fn && r.args.p_mode===mode);
  find('rank_my_position_unit','rapid').resolve({data:[{username:'<me>',yar:1234.5,ranked:true,place:125}]});
  find('rank_leaderboard_unit','rapid').resolve({data:[{username:'<me>',yar:1234.5,ranked:true}]}); await tick();
  find('rank_my_position_unit','overall').resolve({data:[{username:'stale',yar:0,ranked:true,place:1}]});
  find('rank_leaderboard_unit','overall').resolve({data:[]}); await first; await tick();
  assert.equal(root.querySelector('.rating-self').hidden,false);
  assert.equal(root.querySelector('.rating-self-place').textContent,'125');
  assert.equal(root.querySelector('.rating-self-name').textContent,'<me>');
  assert.equal(root.querySelector('.rating-row').classList.contains('rating-row-self'),true);
  view.destroy(); dom.window.close();
});

test('switching units reloads ranking, scores and the personal place for that unit', async () => {
  const dom = new JSDOM(html), root = dom.window.document.querySelector('section'); let calls=[];
  const players=[{username:'Alice',yar:1200,elo:980,ranked:true},{username:'Bob',yar:1100,elo:1300,ranked:true}];
  const client = {rpc:async (fn,args) => {if(fn.startsWith('profile_'))return {data:[]};calls.push([fn,args]);const sorted=[...players].sort((a,b)=>b[args.p_unit]-a[args.p_unit]);return {data:fn==='rank_my_position_unit' ? [{...players[0],place:sorted.findIndex(p=>p.username==='Alice')+1}] : sorted};}};
  const view = createRatingView(root,client,{showSelf:true}); await view.refresh(); await tick();
  view.setUnit('elo'); await tick();
  assert.deepEqual([...root.querySelectorAll('.rating-player')].map(el=>el.textContent),['Bob','Alice']);
  assert.deepEqual([...root.querySelectorAll('.rating-score')].map(el=>Number(el.textContent.replace(/\D/g,''))),[1300,980]);
  assert.equal(root.querySelector('.rating-self-score').textContent,'980');assert.equal(root.querySelector('.rating-self-place').textContent,'2'); assert.equal(root.querySelector('.rating-unit').textContent,'ЭЛО');
  assert.ok(calls.some(([fn,args])=>fn==='rank_leaderboard_unit'&&args.p_unit==='elo'));view.setUnit('yar');await tick();assert.equal(root.querySelector('.rating-self-score').textContent.replace(/\D/g,''),'1200');assert.equal(root.querySelector('.rating-self-place').textContent,'1');
  view.destroy(); dom.window.close();
});


test('calibrating players are numbered and identical forced refresh preserves rows', async () => {
  const dom=new JSDOM(html), root=dom.window.document.querySelector('section');
  const data=[{username:'First',yar:1005,ranked:false},{username:'Second',yar:1000,ranked:true}];
  const view=createRatingView(root,{rpc:async fn=>({data:fn==='rank_my_position_unit' ? [{...data[0],place:1}] : data})},{showSelf:true});
  await view.refresh(); await tick();
  assert.deepEqual([...root.querySelectorAll('.rating-place')].map(el=>el.textContent),['1','2']);
  assert.equal(root.querySelector('.rating-self-place').textContent,'1');
  const row=root.querySelector('.rating-row');
  await view.refresh({force:true});
  assert.equal(root.querySelector('.rating-row'),row);
  view.destroy(); dom.window.close();
});

test('mode changes reuse and reorder player elements', async () => {
 const dom=new JSDOM(html),root=dom.window.document.querySelector('section');
 const data={overall:[{username:'Alice',yar:1300},{username:'Bob',yar:1200}],rapid:[{username:'Bob',yar:1400},{username:'Alice',yar:1100}]};
 const client={rpc:async (fn,args)=>({data:fn==='rank_leaderboard_unit'?data[args.p_mode]:[]})};
 const view=createRatingView(root,client);await view.refresh();const alice=root.querySelectorAll('.rating-row')[0],bob=root.querySelectorAll('.rating-row')[1];
 root.querySelector('[data-rating-mode="rapid"]').click();await tick();assert.equal(root.querySelectorAll('.rating-row')[0],bob);assert.equal(root.querySelectorAll('.rating-row')[1],alice);assert.equal(alice.querySelector('.rating-place').textContent,'2');view.destroy();dom.window.close();
});

test('online dots follow presence changes and survive leaderboard rendering', async () => {
  const dom=new JSDOM(html); const root=dom.window.document.querySelector('section');
  const client={rpc:async fn=>({data:fn==='rank_leaderboard_unit'?[{username:'Alice',yar:1000},{username:'Bob',yar:900}]:[]})};
  const view=createRatingView(root,client);
  view.setOnlineNames(new Set(['Alice'])); await view.refresh();
  assert.equal(root.querySelectorAll('.rating-online').length,1);
  assert.equal(root.querySelector('.rating-online').closest('.rating-person').dataset.profileName,'Alice');
  view.setOnlineNames(new Set(['Bob'])); assert.equal(root.querySelector('.rating-online').closest('.rating-person').dataset.profileName,'Bob');
  view.setOnlineNames(null); assert.equal(root.querySelector('.rating-online'),null);
  view.destroy(); dom.window.close();
});

test('puzzle category switches scores and ordering by unit',async()=>{
 const dom=new JSDOM(html),root=dom.window.document.querySelector('section'),calls=[];
 const client={rpc:async (fn,args)=>{calls.push([fn,args]);if(args?.p_mode==='puzzle'&&fn==='rank_leaderboard_unit')return {data:[{username:'Puzzle',yar:1735,elo:1600,ranked:true}]};if(args?.p_mode==='puzzle'&&fn==='rank_my_position_unit')return {data:[{username:'Puzzle',yar:1735,elo:1600,ranked:true,place:1}]};return {data:[]}}};
 const view=createRatingView(root,client,{showSelf:true});await view.refresh();root.querySelector('[data-rating-mode=puzzle]').click();await tick();assert.equal(root.querySelector('.rating-score').textContent.replace(/\s/g,''),'1735');view.setUnit('elo');await tick();assert.equal(root.querySelector('.rating-score').textContent.replace(/\s/g,''),'1600');assert.equal(root.querySelector('.rating-unit').textContent,'ЭЛО');assert.ok(calls.some(([fn,args])=>fn==='rank_leaderboard_unit'&&args.p_mode==='puzzle'&&args.p_unit==='elo'));view.destroy();dom.window.close();
});

test('clan ranking shows averaged ЯР without player profile actions',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true});const root=dom.window.document.querySelector('#page-rating');const calls=[];
 const client={async rpc(name,args){calls.push(name);if(name==='social_clans_snapshot')return {data:{clans:[{name:'<Knights>',members:5,rating:1234}]}};if(name==='rank_leaderboard_unit')return {data:[]};if(name==='rank_my_position_unit')return {data:[]};return {data:[]}}};
 const view=createRatingView(root,client,{showSelf:true});await view.refresh();root.querySelector('[data-rating-mode=clans]').click();await new Promise(r=>setTimeout(r,0));
 assert.equal(root.querySelector('.rating-player').textContent,'<Knights>');assert.equal(root.querySelector('.rating-score').textContent.replace(/\s/g,''),'1234');assert.equal(root.querySelector('.rating-profile-trigger'),null);assert.equal(root.querySelector('.rating-self').hidden,true);assert.ok(calls.includes('social_clans_snapshot'));
 view.destroy();dom.window.close();
});


test('late ЯР request cannot replace the chosen Elo ranking or place',async()=>{
 const dom=new JSDOM(html),root=dom.window.document.querySelector('section'),pending=[];
 const client={rpc:(fn,args)=>fn.startsWith('profile_')?Promise.resolve({data:[]}):new Promise(resolve=>pending.push({fn,args,resolve}))};
 const view=createRatingView(root,client,{showSelf:true});const initial=view.refresh();await tick();view.setUnit('elo');await tick();
 for(const p of pending.filter(p=>p.args.p_unit==='elo'))p.resolve({data:p.fn==='rank_my_position_unit'?[{username:'Me',yar:1100,elo:900,place:2}]:[{username:'Other',yar:900,elo:1300},{username:'Me',yar:1100,elo:900}]});await tick();
 for(const p of pending.filter(p=>p.args.p_unit==='yar'))p.resolve({data:p.fn==='rank_my_position_unit'?[{username:'Me',yar:1100,elo:900,place:1}]:[{username:'Me',yar:1100,elo:900}]});await initial;await tick();
 assert.deepEqual([...root.querySelectorAll('.rating-player')].map(x=>x.textContent),['Other','Me']);assert.equal(root.querySelector('.rating-self-place').textContent,'2');assert.equal(root.querySelector('.rating-unit').textContent,'ЭЛО');view.destroy();dom.window.close();
});

test('clan leaderboard displays the saved queen and palette, with a safe default',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),root=dom.window.document.querySelector('#page-rating');
 const client={async rpc(name,args){if(name==='social_clans_snapshot')return {data:{clans:[{id:'one',name:'First',rating:1500},{id:'two',name:'Second',rating:1200}]}};if(name==='social_clan_detail')return args.p_clan==='one'?{data:{avatar_piece_set:'fantasy',avatar_palette:'forest'}}:{error:'offline'};return {data:[]}}};
 const view=createRatingView(root,client);await view.refresh();root.querySelector('[data-rating-mode=clans]').click();await tick();await tick();
 const avatars=root.querySelectorAll('.clan-list-avatar');assert.equal(avatars.length,2);assert.equal(avatars[0].querySelector('img').getAttribute('src'),'/pieces/fantasy/wQ.svg');assert.equal(avatars[0].style.backgroundColor,'rgb(118, 150, 86)');assert.equal(avatars[1].querySelector('img').getAttribute('src'),'/pieces/cburnett/wQ.svg');assert.ok(avatars[0].querySelector('img').hasAttribute('data-piece-fixed'));
 view.destroy();dom.window.close();
});

test('own clan appears below the clan ranking and both rows open its profile',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),root=dom.window.document.querySelector('#page-rating'),opened=[];
 const clans=[{id:'a',name:'Alpha',rating:1200,rating_elo:1800},{id:'b',name:'Beta',rating:1500,rating_elo:900}];let myClan='a';
 const client={async rpc(name){if(name==='social_clans_snapshot')return {data:{clans:clans.map(c=>({...c})),my_clan:myClan}};if(name==='social_clan_detail')return {data:{avatar_piece_set:'fantasy',avatar_palette:'forest'}};if(name==='rank_leaderboard_unit')return {data:[{username:'Player',yar:1000}]};if(name==='rank_my_position_unit')return {data:[{username:'Player',yar:1000,place:5}]};return {data:[]}}};
 const view=createRatingView(root,client,{showSelf:true,onOpenClan:id=>opened.push(id)});await view.refresh();await tick();root.querySelector('[data-rating-mode=clans]').click();await tick();await tick();
 const own=root.querySelector('.rating-clan-self');assert.equal(own.hidden,false);assert.equal(root.querySelector('.rating-self:not(.rating-clan-self)').hidden,true);assert.equal(own.querySelector('.rating-self-name').textContent,'Alpha');assert.equal(own.querySelector('.rating-self-place').textContent,'2');assert.equal(own.querySelector('.rating-self-score').textContent.replace(/\s/g,''),'1200');assert.equal(own.querySelector('img').getAttribute('src'),'/pieces/fantasy/wQ.svg');assert.ok(root.querySelector('[data-clan-id="a"].rating-row-self'));
 root.querySelector('[data-clan-id="b"]').click();root.querySelector('[data-clan-id="a"]').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));own.click();assert.deepEqual(opened,['b','a','a']);
 view.setUnit('elo');await tick();await tick();assert.equal(own.querySelector('.rating-self-place').textContent,'1');assert.equal(own.querySelector('.rating-self-score').textContent.replace(/\s/g,''),'1800');
 myClan=null;await view.refresh({force:true});assert.equal(own.hidden,true);root.querySelector('[data-rating-mode=overall]').click();await tick();assert.equal(own.hidden,true);assert.equal(root.querySelector('.rating-self:not(.rating-clan-self)').hidden,false);view.destroy();dom.window.close();
});

test('clan names and scores use the shared rating animation and respect reduced motion',async()=>{
 for(const reduced of [false,true]){
  const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window,root=win.document.querySelector('#page-rating');
  win.matchMedia=()=>({matches:reduced,addEventListener(){},removeEventListener(){}});win.HTMLElement.prototype.getBoundingClientRect=()=>({left:0,top:0,right:100,bottom:30,width:100,height:30});
  const client={async rpc(name){if(name==='social_clans_snapshot')return {data:{clans:[{id:'a',name:'Alpha',rating:1500}],my_clan:'a'}};if(name==='rank_leaderboard_unit')return {data:[{username:'Player',yar:1000}]};return {data:[]}}};
  const view=createRatingView(root,client,{showSelf:true});await view.refresh();root.querySelector('[data-rating-mode=clans]').click();await tick();
  assert.equal(root.querySelector('.rating-player').classList.contains('rating-animating'),!reduced);assert.equal(root.querySelector('.rating-score').classList.contains('rating-animating'),!reduced);assert.equal(root.querySelector('.rating-clan-self .rating-self-name').classList.contains('rating-animating'),!reduced);view.destroy();dom.window.close();
 }
});
