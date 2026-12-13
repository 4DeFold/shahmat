import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LocalBughouse} from '../pages/custom-chess.js';

test('captures go to opposite-colour partner on the other board and can be dropped',()=>{
 const g=new LocalBughouse();for(const m of ['e4','d5','exd5'])assert.ok(g.move(0,m));
 assert.deepEqual(g.pockets[1].b,['p']);assert.equal(g.legalDrops(1,'p').length,0);
 assert.ok(g.move(1,'e4'));assert.ok(g.legalDrops(1,'p').includes('e6'));assert.ok(!g.legalDrops(1,'p').includes('e8'));
 assert.ok(g.drop(1,'p','e6'));assert.equal(g.boards[1].get('e6').color,'b');assert.equal(g.boards[1].turn(),'w');assert.deepEqual(g.pockets[1].b,[]);
});

test('rejects illegal moves and drops without altering state',()=>{
 const g=new LocalBughouse();const initial=g.boards[0].fen();assert.equal(g.move(0,'e5'),false);assert.equal(g.drop(0,'q','e4'),false);assert.equal(g.boards[0].fen(),initial);
});

test('capture of promoted piece transfers a pawn',()=>{
 const g=new LocalBughouse();g.boards[0].load('4k3/8/8/8/8/8/1Q6/1r2K3 b - - 0 1');g.promoted[0].add('b2');assert.ok(g.move(0,{from:'b1',to:'b2'}));assert.deepEqual(g.pockets[1].w,['p']);
});
