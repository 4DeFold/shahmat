// Server-authoritative world games. Only this function can award territory.
import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { Chess } from 'npm:chess.js@1.4.0';
const cors = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const reply = (body,status=200) => new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
const square = /^[a-h][1-8]$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const value = {p:1,n:3,b:3,r:5,q:9,k:0};
// Deliberately shallow and fallible: a beginner-level approximation, not a
// measured Elo. Legal moves and all randomness are generated server-side.
function botMove(chess) {
 const options=chess.moves({verbose:true});
 if (!options.length) return null;
 const scored=options.map(move=>{
  let score=(move.captured?value[move.captured]:0)+(move.promotion?8:0)+(move.san.includes('+')?.3:0);
  chess.move(move);
  if(chess.isCheckmate()) score+=100;
  else {
   const replies=chess.moves({verbose:true});
   const danger=replies.filter(reply=>reply.to===move.to && reply.captured).reduce((n,r)=>Math.max(n,value[r.captured || 'p']),0);
   score-=danger*.65;
  }
  chess.undo();
  return {move,score};
 });
 // Frequent unforced mistakes keep this opponent substantially weaker than a
 // full engine while preserving forced mates and basic captures.
 const mate=scored.find(item=>item.score>=90);
 if(mate) return mate.move;
 if(Math.random()<.42) return options[Math.floor(Math.random()*options.length)];
 scored.sort((a,b)=>b.score-a.score);
 const cutoff=scored[0].score-.4,shortlist=scored.filter(item=>item.score>=cutoff);
 return shortlist[Math.floor(Math.random()*shortlist.length)].move;
}
Deno.serve(async request=>{
 if(request.method==='OPTIONS') return new Response(null,{status:204,headers:cors});
 if(request.method!=='POST') return reply({error:'Метод не поддерживается.'},405);
 const token=request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
 const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!key) return reply({error:'Сервис недоступен.'},503);
 if(!token) return reply({error:'Необходимо войти.'},401);
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:auth,error:authError}=await db.auth.getUser(token);
 if(authError||!auth.user) return reply({error:'Необходимо войти.'},401);
 let body;try {body=await request.json()} catch {return reply({error:'Неверный запрос.'},400)}
 if(!body||typeof body!=='object')return reply({error:'Неверный запрос.'},400);
 const rpc=async(name,args)=>{const {data,error}=await db.rpc(name,args);if(error)throw error;return data};
 try {
  if(body.action==='start') {
   if(!Number.isSafeInteger(body.cell)||body.cell<0)return reply({error:'Неверная клетка.'},400);
   const mode=body.mode??'individual';if(!['individual','clans'].includes(mode))return reply({error:'Неверный режим.'},400);
   let game=await rpc('world_game_start_mode',{p_user:auth.user.id,p_cell:body.cell,p_color:body.clientVersion>=2&&Math.random()<.5?'b':'w',p_mode:mode});
   if(game?.error==='no_clan')return reply({error:'Для игры за клан нужно состоять в клане.'},403);
   if(game?.error==='occupied')return reply({error:'Эта клетка уже занята.',occupied:true},409);
   if(game?.error)return reply({error:'Клетка не найдена.'},404);
   // Initialize the opening atomically; retries and concurrent starts receive
   // the already committed snapshot instead of a second bot move.
   if(game?.status==='active'&&game.player_color==='b'&&game.moves.length===0){
    const chess=new Chess(),move=botMove(chess);chess.move(move);
    game=await rpc('world_game_commit',{p_user:auth.user.id,p_game:game.id,p_version:game.version,p_moves:chess.history(),p_status:'active'});
   }
   return reply({game});
  }
  if(!uuid.test(body.gameId||''))return reply({error:'Неверная партия.'},400);
  const game=await rpc('world_game_snapshot',{p_user:auth.user.id,p_game:body.gameId});
  if(!game)return reply({error:'Партия не найдена.'},404);
  if(body.action==='snapshot')return reply({game});
  if(body.action!=='move'||!square.test(body.from||'')||!square.test(body.to||'')||!Number.isSafeInteger(body.version)||(body.promotion!=null&&!['q','r','b','n'].includes(body.promotion))) return reply({error:'Неверный ход.'},400);
  if(game.version!==body.version||game.status!=='active')return reply({game});
  const chess=new Chess();for(const san of game.moves) chess.move(san);
  const player=game.player_color||'w';
  if(chess.turn()!==player||chess.isGameOver())return reply({error:'Партия завершена.'},409);
  try {chess.move({from:body.from,to:body.to,promotion:body.promotion||'q'});}catch{return reply({error:'Недопустимый ход.'},400)}
  if(!chess.isGameOver()&&chess.history().length<999){const move=botMove(chess);if(move)chess.move(move);}
  const status=chess.isCheckmate()?(chess.turn()===player?'lost':'won'):chess.isDraw()||chess.history().length>=999?'draw':'active';
  const updated=await rpc('world_game_commit',{p_user:auth.user.id,p_game:game.id,p_version:game.version,p_moves:chess.history(),p_status:status});
  return reply({game:updated});
 } catch {return reply({error:'Не удалось выполнить запрос. Попробуйте ещё раз.'},503)}
});
