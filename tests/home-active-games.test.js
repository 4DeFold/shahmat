import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createHomeActiveGames} from '../pages/home-active-games.js';

test('active game polling checks each second but keeps the existing card and board for unchanged data or temporary errors',async()=>{
 const dom=new JSDOM('<main><section id="home-active-games" hidden></section></main>'),{window}=dom;
 const oldDocument=globalThis.document,oldInterval=globalThis.setInterval,oldClear=globalThis.clearInterval;
 let tick,requests=0,fail=false;
 const user={id:'player'};
 const client={auth:{async getUser(){return {data:{user}}}},functions:{async invoke(){requests++;return fail?{error:Error('temporary')}:{data:{game:{id:'g1',moves:[],mode:'blitz',white_id:'player',black_name:'Opponent'}}}}},from(){return {select(){return this},eq(){return this},order(){return this},limit(){return Promise.resolve({data:[],error:null})}}}};
 globalThis.document=window.document;Object.defineProperty(window.document,'hidden',{value:false});globalThis.setInterval=fn=>(tick=fn,1);globalThis.clearInterval=()=>{};
 try{
  const stop=createHomeActiveGames(window.document.querySelector('main'),client);
  await new Promise(resolve=>setTimeout(resolve,0));
  const host=window.document.querySelector('#home-active-games');assert.equal(requests,1);const card=host.querySelector('.home-live-card');assert.ok(card);const board=card.querySelector('.home-live-board');
  await tick();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(requests,2);assert.equal(host.querySelector('.home-live-card'),card);assert.equal(card.querySelector('.home-live-board'),board);
  fail=true;await tick();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(requests,3);assert.equal(host.hidden,false);assert.equal(host.querySelector('.home-live-card'),card);
  stop();
 }finally{globalThis.document=oldDocument;globalThis.setInterval=oldInterval;globalThis.clearInterval=oldClear;window.close()}
});
