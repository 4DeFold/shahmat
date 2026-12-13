import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
const server=await createServer({configFile:false,server:{middlewareMode:true},appType:'custom',logLevel:'silent'});
const engine=await server.ssrLoadModule('/pages/vendor/quadchess/engine/gameState.ts');
const {setPiece}=await server.ssrLoadModule('/pages/vendor/quadchess/engine/board.ts');
const {makePiece}=await server.ssrLoadModule('/pages/vendor/quadchess/engine/pieces.ts');
const {promotionLine}=await server.ssrLoadModule('/pages/vendor/quadchess/engine/coordinates.ts');
const {quadProfile:p}=await server.ssrLoadModule('/pages/custom-game.js');
after(()=>server.close());

test('turn order, legal moves and elimination until the highest score wins',()=>{
 let g=engine.createGame(p);assert.deepEqual(g.active,['red','blue','yellow','green']);
 for(let i=0;i<40&&!g.result;i++){
  const moves=engine.legalMovesForCurrent(g,p);assert.ok(moves.length);const move=moves[(i*17)%moves.length],out=engine.applyMove(g,p,{from:move.from,to:move.to,promotion:move.promotion});assert.ok(out.ok,out.detail);g=out.state;
 }
 for(const color of [...g.active].slice(0,-1)){const out=engine.resign(g,p,color);assert.ok(out.ok);g=out.state;}
 assert.ok(g.result);assert.ok(g.result.winners.length);const highest=Math.max(...Object.values(g.scores));for(const color of g.result.winners)assert.equal(g.scores[color],highest);
 assert.equal(engine.applyMove(g,p,{from:{r:1,c:3},to:{r:2,c:3}}).ok,false);
});

test('all four promotion lines, capture points, and automatic queen promotion',()=>{
 let g=engine.createGame(p),board=g.board;
 board=setPiece(board,{r:12,c:3},null);board=setPiece(board,{r:7,c:3},makePiece('P','red'));board=setPiece(board,{r:6,c:3},null);board=setPiece(board,{r:6,c:4},makePiece('P','blue'));
 g={...g,board};const candidates=engine.legalDestinations(g,p,{r:7,c:3}),promotion=candidates.find(m=>m.to.r===6&&m.to.c===3);
 assert.ok(promotion);const out=engine.applyMove(g,p,{from:{r:7,c:3},to:{r:6,c:3},promotion:promotion.promotion});assert.ok(out.ok,out.detail);assert.equal(out.state.board[6*14+3].type,'Q');
 const capture=candidates.find(m=>m.to.r===6&&m.to.c===4);assert.ok(capture);const captured=engine.applyMove(g,p,{from:{r:7,c:3},to:{r:6,c:4},promotion:capture.promotion});assert.ok(captured.ok);assert.equal(captured.state.scores.red,1);assert.equal(captured.state.board[6*14+4].type,'Q');
 assert.deepEqual(['bottom','left','top','right'].map(seat=>promotionLine(seat,'eighthRank').index),[6,7,7,6]);
});
