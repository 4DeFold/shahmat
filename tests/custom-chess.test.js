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

test('a reserve drop may block what would otherwise be checkmate',()=>{
 const g=new LocalBughouse();g.boards[0].load('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
 assert.equal(g.boards[0].isCheckmate(),true);g.pockets[0].w.push('n');g._finish(0);assert.equal(g.result,null);
 assert.ok(g.legalDrops(0,'n').includes('g3'));assert.ok(!g.legalDrops(0,'n').includes('a3'));
 assert.ok(g.drop(0,'n','g3'));assert.equal(g.boards[0].isCheck(),false);assert.equal(g.boards[0].turn(),'b');
});

test('en passant captures transfer the pawn; a dropped rook cannot regain castling rights',()=>{
 const g=new LocalBughouse();for(const m of ['e4','a6','e5','d5','exd6'])assert.ok(g.move(0,m));assert.deepEqual(g.pockets[1].b,['p']);assert.equal(g.boards[0].get('d5'),undefined);
 const h=new LocalBughouse();h.boards[0].load('4k3/8/8/8/8/8/8/4K3 w - - 0 1');h.pockets[0].w.push('r');assert.ok(h.drop(0,'r','h1'));
 assert.equal(h.boards[0].fen().split(' ')[2],'-');
});

test('mate on either board ends both boards and prevents more drops',()=>{
 const g=new LocalBughouse();for(const m of ['f3','e5','g4','Qh4#'])assert.ok(g.move(1,m));
 assert.deepEqual(g.result,{winner:0,reason:'Мат'});assert.equal(g.move(0,'e4'),false);g.pockets[0].w.push('n');assert.equal(g.drop(0,'n','e4'),false);
});
