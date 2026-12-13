import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createWorldGame} from '../pages/world-game.js';
const html=await readFile('pages/world.html','utf8');
test('game board sends moves to the arbiter and never awards ownership locally',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});
 const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='123';root.append(tile);
 const calls=[];let changed=0;
 const client={functions:{invoke:async(name,{body})=>{calls.push(body);if(body.action==='start')return {data:{game:{id:'game',moves:[],version:0,status:'active'}}};return {data:{game:{id:'game',moves:['e4','e5'],version:1,status:'active'}}};}}};
 const game=createWorldGame(root,client,{onChange:()=>changed++});
 await game.open(tile);assert.equal(root.querySelectorAll('.world-game .square').length,64);assert.equal(root.querySelector('.world-game').hidden,false);
 root.querySelector('[data-square=e2]').click();root.querySelector('[data-square=e4]').click();await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(calls[1].action,'move');assert.equal(calls[1].version,0);assert.equal(calls[1].from,'e2');assert.equal(calls[1].to,'e4');
 assert.match(root.querySelector('.world-game-moves').textContent,/e4\s+e5/);assert.equal(changed,0);
 assert.equal(game.close(),true);assert.equal(root.querySelector('.world-game').hidden,true);game.destroy();dom.window.close();
});

test('closing during game startup prevents a late response from reopening it',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='1';root.append(tile);
 let resolve;const client={functions:{invoke:()=>new Promise(r=>{resolve=r})}};const game=createWorldGame(root,client);
 const pending=game.open(tile);game.close();resolve({data:{game:{id:'game',moves:[],version:0,status:'active'}}});await pending;assert.equal(root.querySelector('.world-game').hidden,true);game.destroy();dom.window.close();
});
