import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';

const server=await createServer({configFile:false,server:{middlewareMode:true},appType:'custom',logLevel:'silent'});
const {createCustomGame}=await server.ssrLoadModule('/pages/custom-game.js');
after(()=>server.close());
function setup(){
 const dom=new JSDOM('<div id="member-game"></div>',{url:'https://example.test',pretendToBeVisual:true});
 const {window:w}=dom;w.Audio=undefined;w.matchMedia=()=>({matches:true});let interval;w.setInterval=fn=>(interval=fn,1);w.clearInterval=()=>{};
 const game=createCustomGame(w.document);const root=w.document;
 return {w,root,game,tick:()=>interval?.(),cleanup(){game.destroy();w.close();}};
}
function click(root,selector){const el=root.querySelector(selector);assert.ok(el,`missing ${selector}`);el.click();}
function move(root,from,to,index=0){click(root,`.custom-board:nth-child(${index+1}) [data-square=${from}]`);click(root,`.custom-board:nth-child(${index+1}) [data-square=${to}]`);}
function boardMove(root,from,to,index=0){const b=()=>root.querySelectorAll('.custom-board')[index];assert.ok(b());b().querySelector(`[data-square=${from}]`).click();b().querySelector(`[data-square=${to}]`).click();}
function start(x,mode){x.game.open(mode);click(x.root,'.custom-rail .new-game');}
function status(x){return x.root.querySelector('.custom-status').textContent;}

test('ultra and daily: complete checkmate, no further moves, reset and restored game',()=>{
 for(const mode of ['ultra','daily']){
  const x=setup();try{
   start(x,mode);for(const [a,b] of [['f2','f3'],['e7','e5'],['g2','g4'],['d8','h4']])boardMove(x.root,a,b);
   assert.match(status(x),/Чёрные.*мат/);assert.equal(x.root.querySelectorAll('.custom-history li').length,4);
   boardMove(x.root,'e2','e4');assert.equal(x.root.querySelectorAll('.custom-history li').length,4);
   x.game.close();x.game.open(mode);assert.match(status(x),/мат/);
   click(x.root,'.custom-rail .new-game');assert.match(status(x),/Готово/);assert.equal(x.root.querySelectorAll('.custom-history li').length,0);
  }finally{x.cleanup();}
 }
});

test('clocks continue across reload; flag produces result rather than allowing a move',()=>{
 const x=setup();try{
  start(x,'ultra');x.game.close();const key='shahmat.custom.local.v1.ultra',save=JSON.parse(x.w.localStorage.getItem(key));save.lastTime-=16000;x.w.localStorage.setItem(key,JSON.stringify(save));
  x.game.open('ultra');assert.match(status(x),/Чёрные.*времени/);boardMove(x.root,'e2','e4');assert.equal(x.root.querySelectorAll('.custom-history li').length,0);
  start(x,'daily');x.game.close();const dk='shahmat.custom.local.v1.daily',daily=JSON.parse(x.w.localStorage.getItem(dk));daily.lastTime-=3600_000;x.w.localStorage.setItem(dk,JSON.stringify(daily));x.game.open('daily');
  assert.equal([...x.root.querySelectorAll('.custom-clock strong')].at(-1).textContent,'23:00:00');
 }finally{x.cleanup();}
});

test('bughouse: transfer, drop, restore, then mate on either board ends the match',()=>{
 const x=setup();try{
  start(x,'bughouse');for(const [a,b,i] of [['e2','e4',0],['d7','d5',0],['e4','d5',0],['e2','e4',1]])boardMove(x.root,a,b,i);
  assert.equal(x.root.querySelectorAll('.custom-pocket-piece').length,1);click(x.root,'.custom-pocket-piece');click(x.root,'.custom-board-box:nth-child(2) [data-square=e6]');
  assert.ok(x.root.querySelector('.custom-board-box:nth-child(2) [data-square=e6] .piece'));
  x.game.close();x.game.open('bughouse');assert.ok(x.root.querySelector('.custom-board-box:nth-child(2) [data-square=e6] .piece'));assert.equal(x.root.querySelectorAll('.custom-history li').length,5);
  click(x.root,'.custom-rail .new-game');click(x.root,'.custom-rail .new-game');
  for(const [a,b] of [['f2','f3'],['e7','e5'],['g2','g4'],['d8','h4']])boardMove(x.root,a,b,1);
  assert.match(status(x),/Команда 1.*Мат/);boardMove(x.root,'e2','e4',0);assert.equal(x.root.querySelectorAll('.custom-history li').length,4);
 }finally{x.cleanup();}
});

test('four-player: moves, resignations, scores and game end survive reopening',()=>{
 const x=setup();try{
  start(x,'four');click(x.root,'[data-coord="12,3"]');click(x.root,'[data-coord="10,3"]');assert.match(status(x),/Синие/);
  for(const color of ['Красные','Синие','Жёлтые']){
   const action=[...x.root.querySelectorAll('.custom-resign')].find(el=>el.textContent.includes(color));assert.ok(action);action.click();
  }
  assert.match(status(x),/Зелёные.*победа по очкам/);assert.equal(x.root.querySelectorAll('.custom-score.is-out').length,3);
  x.game.close();x.game.open('four');assert.match(status(x),/Зелёные.*победа/);assert.equal(x.root.querySelectorAll('.custom-history li').length,4);
 }finally{x.cleanup();}
});

test('resignation can be made by either team, draw ends game',()=>{
 const x=setup();try{
  start(x,'bughouse');const resign=[...x.root.querySelectorAll('.custom-resign')].find(el=>el.textContent.includes('Доска 2 · Чёрные'));resign.click();assert.match(status(x),/Команда 2.*сдача/);
  start(x,'daily');click(x.root,'.custom-draw');assert.match(status(x),/Ничья.*соглашению/);
 }finally{x.cleanup();}
});

test('promotion selection commits only a legal piece and can end in check',()=>{
 const x=setup();try{
  start(x,'daily');for(const [a,b] of [['a2','a4'],['h7','h5'],['a4','a5'],['h5','h4'],['a5','a6'],['h4','h3'],['a6','b7'],['h3','g2'],['b7','a8']])boardMove(x.root,a,b);
  assert.ok(x.root.querySelector('.custom-promotion'));assert.ok(x.root.querySelector('[data-square=b7] .piece'));
  click(x.root,'.custom-promotion button[aria-label="Конь"]');assert.equal(x.root.querySelector('[data-square=a8] .piece').dataset.boardType,'N');assert.match(status(x),/Чёрные/);
 }finally{x.cleanup();}
});

test('on bughouse the other board continues during promotion selection',()=>{
 const x=setup();try{
  start(x,'bughouse');for(const [a,b] of [['a2','a4'],['h7','h5'],['a4','a5'],['h5','h4'],['a5','a6'],['h4','h3'],['a6','b7'],['h3','g2'],['b7','a8']])boardMove(x.root,a,b,0);
  assert.ok(x.root.querySelector('.custom-promotion'));boardMove(x.root,'e2','e4',1);assert.ok(x.root.querySelectorAll('.custom-board')[1].querySelector('[data-square=e4] .piece'));
  assert.ok(x.root.querySelector('.custom-promotion'));click(x.root,'.custom-promotion button[aria-label="Ферзь"]');assert.equal(x.root.querySelectorAll('.custom-board')[0].querySelector('[data-square=a8] .piece').dataset.boardType,'Q');
 }finally{x.cleanup();}
});

test('a damaged saved game falls back to an open fresh board',()=>{
 const x=setup();try{
  x.game.open('four');x.game.close();const key='shahmat.custom.local.v1.four',saved=JSON.parse(x.w.localStorage.getItem(key));saved.quad.scores=null;x.w.localStorage.setItem(key,JSON.stringify(saved));
  x.game.open('four');assert.equal(x.root.querySelector('.custom-game').hidden,false);assert.equal(x.root.querySelectorAll('.custom-quad .square').length,160);assert.match(status(x),/Готово/);
 }finally{x.cleanup();}
});
