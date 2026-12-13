import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createHomeActiveGames} from '../pages/home-active-games.js';

test('active game polling updates only the board of existing cards and adds new games without changing card labels',async()=>{
 const dom=new JSDOM('<main><section id="home-active-games" hidden></section></main>'),{window}=dom;
 const oldDocument=globalThis.document,oldInterval=globalThis.setInterval,oldClear=globalThis.clearInterval;
 let tick,intervalMs,requests=0,fail=false,game={id:'g1',moves:[],mode:'blitz',white_id:'player',black_name:'Opponent'},botGames=[];
 const user={id:'player'};
 const client={auth:{async getUser(){return {data:{user}}}},functions:{async invoke(){requests++;return fail?{error:Error('temporary')}:{data:{game}}}},from(){return {select(){return this},eq(){return this},order(){return this},limit(){return Promise.resolve({data:botGames,error:null})}}}};
 globalThis.document=window.document;Object.defineProperty(window.document,'hidden',{value:false});globalThis.setInterval=(fn,ms)=>(tick=fn,intervalMs=ms,1);globalThis.clearInterval=()=>{};
 try{
  const stop=createHomeActiveGames(window.document.querySelector('main'),client);
  await new Promise(resolve=>setTimeout(resolve,0));
  const host=window.document.querySelector('#home-active-games');assert.equal(requests,1);assert.equal(intervalMs,10000);const card=host.querySelector('.home-live-card');assert.ok(card);const board=card.querySelector('.home-live-board');
  game={...game,moves:['e4'],black_name:'Renamed opponent'};botGames=[{id:'g2',level:2,player_color:'w',moves:[],status:'active'}];
  await tick();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(requests,2);assert.equal(host.querySelector('.home-live-card'),card);assert.notEqual(card.querySelector('.home-live-board'),board);assert.match(card.textContent,/Opponent/);assert.doesNotMatch(card.textContent,/Renamed opponent/);
  const newCard=host.querySelectorAll('.home-live-card')[1];assert.ok(newCard);assert.match(newCard.textContent,/уровень 2/);
  fail=true;await tick();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(requests,3);assert.equal(host.hidden,false);assert.equal(host.querySelector('.home-live-card'),card);assert.equal(host.querySelectorAll('.home-live-card')[1],newCard);
  stop();
 }finally{globalThis.document=oldDocument;globalThis.setInterval=oldInterval;globalThis.clearInterval=oldClear;window.close()}
});
