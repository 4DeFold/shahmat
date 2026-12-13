import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {reconcileWatchCards} from '../pages/watch-list.js';

test('spectator polling preserves cards and their focus; new, removed and reordered games still update',async()=>{
 const dom=new JSDOM('<div id="list"></div>',{pretendToBeVisual:true}),doc=dom.window.document,list=doc.querySelector('#list');let changes=[];
 const observer=new dom.window.MutationObserver(records=>changes.push(...records));observer.observe(list,{childList:true});
 const opts={create:()=>doc.createElement('button'),update:(card,row)=>{if(card.textContent!==row.label)card.textContent=row.label;}};
 const render=rows=>reconcileWatchCards(list,rows,opts),flush=()=>new Promise(resolve=>dom.window.queueMicrotask(resolve));
 render([{id:'a',label:'A'},{id:'b',label:'B'}]);await flush();const [a,b]=list.children;a.focus();changes=[];
 for(let n=0;n<5;n++)render([{id:'a',label:'A'},{id:'b',label:'B'}]);await flush();
 assert.equal(changes.length,0);assert.equal(doc.activeElement,a);assert.equal(list.children[0],a);assert.equal(list.children[1],b);
 render([{id:'c',label:'C'},{id:'a',label:'A updated'},{id:'b',label:'B'}]);await flush();assert.deepEqual([...list.children].map(el=>el.dataset.gameId),['c','a','b']);assert.equal(list.children[1],a);assert.equal(a.textContent,'A updated');assert.equal(doc.activeElement,a);
 changes=[];render([{id:'b',label:'B'},{id:'a',label:'A updated'}]);await flush();assert.deepEqual([...list.children].map(el=>el.dataset.gameId),['b','a']);assert.equal(list.children[0],b);assert.equal(list.children[1],a);
 observer.disconnect();dom.window.close();
});
