import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createWorldGame} from '../pages/world-game.js';
const html=await readFile('pages/world.html','utf8');
test('game board sends moves to the arbiter and never awards ownership locally',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});win.Audio=undefined;
 const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='123';root.append(tile);
 const calls=[];let changed=0;
 const client={functions:{invoke:async(name,{body})=>{calls.push(body);if(body.action==='start')return {data:{game:{id:'game',moves:[],version:0,status:'active'}}};return {data:{game:{id:'game',moves:['e4','e5'],version:1,status:'active'}}};}}};
 const game=createWorldGame(root,client,{onChange:()=>changed++});
 game.open(tile);assert.equal(root.querySelectorAll('.world-game .square').length,64);assert.equal(root.querySelector('.world-game').hidden,false);assert.equal(calls.length,0);root.querySelector('.world-game-start').click();await new Promise(resolve=>setTimeout(resolve,0));assert.equal(calls[0].action,'start');
 root.querySelector('[data-square=e2]').click();root.querySelector('[data-square=e4]').click();await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(calls[1].action,'move');assert.equal(calls[1].version,0);assert.equal(calls[1].from,'e2');assert.equal(calls[1].to,'e4');
 await new Promise(resolve=>setTimeout(resolve,550));assert.match(root.querySelector('.world-game-moves').textContent,/e4.*e5/);assert.equal(changed,0);
 assert.equal(game.close(),true);assert.equal(root.querySelector('.world-game').hidden,true);game.destroy();dom.window.close();
});

test('closing during game startup prevents a late response from reopening it',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});win.Audio=undefined;const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='1';root.append(tile);
 let resolve;const client={functions:{invoke:()=>new Promise(r=>{resolve=r})}};const game=createWorldGame(root,client);
 game.open(tile);root.querySelector('.world-game-start').click();game.close();resolve({data:{game:{id:'game',moves:[],version:0,status:'active'}}});await new Promise(r=>setTimeout(r,0));assert.equal(root.querySelector('.world-game').hidden,true);game.destroy();dom.window.close();
});

test('black side is flipped, can move after the bot opening, and occupied cells cannot start',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});win.Audio=undefined;const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='7';root.append(tile);const calls=[];
 const client={functions:{invoke:async(_,{body})=>{calls.push(body);return {data:{game:{id:'game',player_color:'b',moves:body.action==='start'?['e4']:['e4','e5','Nf3'],version:body.action==='start'?1:2,status:'active'}}}}}};
 const view=createWorldGame(root,client);view.open(tile,{occupied:true});assert.equal(root.querySelector('.world-game-start').hidden,true);assert.equal(calls.length,0);view.close();view.open(tile);root.querySelector('.world-game-start').click();await new Promise(r=>setTimeout(r,0));assert.equal(root.querySelector('.board').classList.contains('black'),true);root.querySelector('[data-square=e7]').click();root.querySelector('[data-square=e5]').click();await new Promise(r=>setTimeout(r,0));assert.equal(calls[1].from,'e7');assert.equal(calls[1].to,'e5');view.destroy();win.close();
});

test('premove is projected during bot delay and submitted only after a legal reply',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});win.Audio=undefined;const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='1';root.append(tile);let calls=[];
 const client={functions:{invoke:async(_,{body})=>{calls.push(body);const moves=body.action==='start'?[]:body.from==='e2'?['e4','e5']:['e4','e5','Nf3','Nc6'];return {data:{game:{id:'game',player_color:'w',moves,version:body.action==='start'?0:body.from==='e2'?1:2,status:'active'}}};}}};
 const view=createWorldGame(root,client);view.open(tile);root.querySelector('.world-game-start').click();await new Promise(r=>setTimeout(r,0));
 const click=s=>root.querySelector(`[data-square=${s}]`).click();click('e2');click('e4');assert.equal(root.querySelector('[data-square=e4] .piece')!==null,true);click('g1');click('f3');assert.equal(calls.length,2);assert.equal(root.querySelector('[data-square=f3]').classList.contains('premove'),true);
 await new Promise(r=>setTimeout(r,600));assert.equal(calls.length,3);assert.equal(calls[2].version,1);assert.equal(calls[2].from,'g1');assert.equal(calls[2].to,'f3');await new Promise(r=>setTimeout(r,550));assert.match(root.querySelector('.world-game-moves').textContent,/N?f3/);view.destroy();win.close();
});

test('failed move can be retried with the original version and closing cancels pending replies',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});win.Audio=undefined;const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='1';root.append(tile);let calls=[],moves=0;
 const client={functions:{invoke:async(_,{body})=>{calls.push(body);if(body.action==='start')return {data:{game:{id:'g',moves:[],version:0,status:'active'}}};if(!moves++)return {error:{}};return {data:{game:{id:'g',moves:['e4','e5'],version:1,status:'active'}}};}}};
 const view=createWorldGame(root,client);view.open(tile);root.querySelector('.world-game-start').click();await new Promise(r=>setTimeout(r,0));root.querySelector('[data-square=e2]').click();root.querySelector('[data-square=e4]').click();await new Promise(r=>setTimeout(r,0));assert.equal(root.querySelector('.world-game-retry').hidden,false);root.querySelector('.world-game-retry').click();assert.deepEqual(calls[1],calls[2]);view.close(true);await new Promise(r=>setTimeout(r,550));assert.equal(root.querySelector('.world-game').hidden,true);view.destroy();win.close();
});

test('promotion displays themed figures and sends the selected underpromotion',async()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});win.Audio=undefined;const root=win.document.querySelector('#page-world'),tile=win.document.createElement('div');tile.dataset.cellId='1';root.append(tile);let sent;
 const moves=['a4','h5','a5','h4','a6','h3','axb7','hxg2'];const client={functions:{invoke:async(_,{body})=>{if(body.action==='start')return {data:{game:{id:'g',moves,version:4,status:'active',player_color:'w'}}};sent=body;return {data:{game:{id:'g',moves:[...moves,'bxa8=N','gxh1=Q'],version:5,status:'active',player_color:'w'}}};}}};
 const view=createWorldGame(root,client);view.open(tile,{mode:'clans'});root.querySelector('.world-game-start').click();await new Promise(r=>setTimeout(r,0));root.querySelector('[data-square=b7]').click();root.querySelector('[data-square=a8]').click();const picker=root.querySelector('.world-promotion');assert.equal(picker.hidden,false);assert.equal(picker.querySelectorAll('button img').length,4);assert.equal(picker.querySelector('[data-promote=n] img').dataset.boardType,'N');assert.equal(picker.querySelector('[data-promote=n] img').dataset.boardColor,'w');picker.querySelector('[data-promote=n]').click();assert.equal(sent.promotion,'n');assert.equal(sent.from,'b7');assert.equal(sent.to,'a8');view.destroy();win.close();
});
