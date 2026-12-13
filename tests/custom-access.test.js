import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createMemberGame} from '../pages/member-game.js';
const html=await readFile('pages/game.html','utf8');

function setup(api,onGameSnapshot=()=>{}){
 const dom=new JSDOM(html,{url:'https://example.test',pretendToBeVisual:true});
 const {window:w}=dom;w.matchMedia=()=>({matches:true});w.Audio=undefined;
 const ui=createMemberGame({document:w.document,api,onGameSnapshot});return {ui,w,close(){ui.destroy();w.close();}};
}
test('custom boards are accessible without a current-game response',async()=>{
 const x=setup(async()=>{throw Error('offline')});try{assert.equal(x.ui.canOpenCustom(),true);await x.ui.open('local-user');assert.equal(x.ui.canOpenCustom(),true);}finally{x.close();}
});
test('a restored active online game blocks opening local boards and takes priority',async()=>{
 const snapshot={id:'test',status:'active',mode:'blitz',moves:[],white_id:'local-user',black_id:'other',version:0,turn:'w',white_ms:180000,black_ms:180000};
 let release;const pending=new Promise(resolve=>release=resolve);let received=false;
 const x=setup(async()=>pending,()=>{received=true});try{const opened=x.ui.open('local-user');assert.equal(x.ui.canOpenCustom(),true);release({game:snapshot});await opened;assert.equal(received,true);assert.equal(x.ui.canOpenCustom(),false);}finally{x.close();}
});
