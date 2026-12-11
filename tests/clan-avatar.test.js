import {test} from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {createClanAvatar,hydrateClanAvatars,invalidateClanAvatar} from '../pages/clan-avatar.js';
test('clan avatar hydration is bounded, cached, invalidatable and ignores removed rows',async()=>{
 const dom=new JSDOM('<main></main>'),doc=dom.window.document,main=doc.querySelector('main'),pending=[];let active=0,max=0,calls=0;
 const client={rpc(){calls++;active++;max=Math.max(max,active);return new Promise(resolve=>pending.push(data=>{active--;resolve({data})}))}};
 const entries=Array.from({length:6},(_,i)=>{const avatar=createClanAvatar(doc);main.append(avatar);return {clan:{id:String(i)},avatar}});
 const run=hydrateClanAvatars(client,entries);assert.equal(calls,4);entries[0].avatar.remove();pending.splice(0,4).forEach(resolve=>resolve({avatar_piece_set:'fantasy',avatar_palette:'forest'}));await new Promise(r=>setTimeout(r,0));assert.equal(calls,6);pending.splice(0).forEach(resolve=>resolve({avatar_piece_set:'mono',avatar_palette:'ocean'}));await run;
 assert.equal(max,4);assert.equal(entries[0].avatar.firstChild.getAttribute('src'),'/pieces/cburnett/wQ.svg');assert.equal(entries[1].avatar.firstChild.getAttribute('src'),'/pieces/fantasy/wQ.svg');
 await hydrateClanAvatars(client,[entries[1]]);assert.equal(calls,6);invalidateClanAvatar(client,'1');const refresh=hydrateClanAvatars(client,[entries[1]]);assert.equal(calls,7);pending.shift()({avatar_piece_set:'merida',avatar_palette:'gray'});await refresh;assert.equal(entries[1].avatar.firstChild.getAttribute('src'),'/pieces/merida/wQ.svg');dom.window.close();
});
