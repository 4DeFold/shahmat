import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {Chess} from 'chess.js';
const source=(await readFile('supabase/functions/world-game/index.ts','utf8')).replace(/^import .*;$/gm,'');
const id='12345678-1234-1234-1234-123456789abc',user='user-1';
function setup(snapshot){
 let handler,commits=[];const db={auth:{getUser:async token=>token==='valid'?{data:{user:{id:user}}}:{data:{user:null},error:{}}},rpc:async(name,args)=>{
  if(name==='world_game_snapshot')return {data:args.p_user===user?snapshot:null};
  if(name==='world_game_start_color')return {data:snapshot};
  if(name==='world_game_commit'){commits.push(args);return {data:{...snapshot,moves:args.p_moves,status:args.p_status,version:snapshot.version+1}};}
  throw Error('unexpected RPC');
 }};
 runInNewContext(source,{Chess,createClient:()=>db,Deno:{env:{get:()=> 'set'},serve:fn=>{handler=fn}},Response,Math,console});
 const call=(body,token='valid')=>handler(new Request('https://example.test',{method:'POST',headers:{Authorization:`Bearer ${token}`},body:JSON.stringify(body)}));
 return {call,commits};
}
test('the arbiter rejects unauthorized and illegal moves and records only real checkmate',async()=>{
 const snap={id,moves:['e4','e5','Qh5','Nc6','Bc4','Nf6'],version:3,status:'active'}, {call,commits}=setup(snap);
 assert.equal((await call({action:'move',gameId:id,version:3,from:'h5',to:'f7'},'bad')).status,401);
 assert.equal((await call({action:'move',gameId:id,version:3,from:'h5',to:'h8'})).status,400);assert.equal(commits.length,0);
 const result=await (await call({action:'move',gameId:id,version:3,from:'h5',to:'f7'})).json();assert.equal(result.game.status,'won');assert.equal(commits[0].p_status,'won');assert.equal(commits[0].p_moves.at(-1),'Qxf7#');
});
test('the arbiter itself chooses a legal reply and rejects stale versions',async()=>{
 const snap={id,moves:[],version:0,status:'active'}, {call,commits}=setup(snap);
 const stale=await (await call({action:'move',gameId:id,version:10,from:'e2',to:'e4'})).json();assert.equal(stale.game.version,0);assert.equal(commits.length,0);
 for(let i=0;i<20;i++){
  const result=await (await call({action:'move',gameId:id,version:0,from:'e2',to:'e4'})).json();
  const chess=new Chess();for(const san of result.game.moves)chess.move(san);assert.equal(result.game.moves.length,2);assert.equal(chess.turn(),'w');
 }
});

test('black player receives a legal white opening and is credited for black mate',async()=>{
 const fresh={id,player_color:'b',moves:[],version:0,status:'active'}, initial=setup(fresh);
 const started=await (await initial.call({action:'start',cell:5})).json();assert.equal(started.game.moves.length,1);assert.equal(new Chess().move(started.game.moves[0]).color,'w');assert.equal(initial.commits[0].p_status,'active');
 const snap={id,player_color:'b',moves:['f3','e5','g4'],version:2,status:'active'}, {call,commits}=setup(snap);
 const res=await (await call({action:'move',gameId:id,version:2,from:'d8',to:'h4'})).json();assert.equal(res.game.status,'won');assert.equal(commits[0].p_moves.at(-1),'Qh4#');
});
