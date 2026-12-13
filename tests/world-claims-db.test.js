import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('territory is awarded atomically only by the trusted arbiter',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create schema auth;create table auth.users(id uuid primary key);
   create table public.world_cells(id integer primary key);
   create table public.profiles(id uuid primary key,username text);
   create table public.profile_media(user_id uuid,avatar text);
   create table public.profile_rewards(user_id uuid,avatar_unlocked boolean);
   insert into auth.users values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
   insert into public.world_cells values(1),(2);
   insert into public.profiles values('00000000-0000-0000-0000-000000000001','Alice'),('00000000-0000-0000-0000-000000000002','Bob');`);
  await db.exec(await readFile('supabase/migrations/20261213124727_world_claims.sql','utf8'));
  const run=async(sql,params=[]) => (await db.query(sql,params)).rows[0];
  assert.deepEqual(await run(`select has_table_privilege('authenticated','public.world_ownership','insert') allowed,has_function_privilege('authenticated','public.world_game_commit(uuid,uuid,integer,text[],text)','execute') exec`),{allowed:false,exec:false});
  const a='00000000-0000-0000-0000-000000000001',b='00000000-0000-0000-0000-000000000002';
  const start=async(user,cell)=>(await run('select public.world_game_start($1,$2) g',[user,cell])).g;
  const ga=await start(a,1),gb=await start(b,1);assert.equal((await start(a,1)).id,ga.id);
  assert.equal((await run('select public.world_game_snapshot($1,$2) g',[b,ga.id])).g,null);
  const commit=async(user,game,version,moves,status)=>(await run('select public.world_game_commit($1,$2,$3,$4,$5) g',[user,game,version,moves,status])).g;
  assert.equal((await commit(a,ga.id,0,['e4','e5'],'active')).version,1);
  assert.equal((await commit(a,ga.id,0,['d4','d5'],'won')).status,'active');
  await assert.rejects(()=>commit(a,ga.id,1,['d4','d5','Qh5'],'won'));
  assert.equal((await commit(a,ga.id,1,['e4','e5','Qh5'],'won')).status,'won');
  assert.equal((await commit(b,gb.id,0,['d4'],'won')).status,'contested');
  assert.equal((await start(b,1)).error,'occupied');
  assert.deepEqual((await db.query('select cell_id,owner_id from public.world_ownership')).rows,[{cell_id:1,owner_id:a}]);
 } finally {await db.close()}
});

test('new games persist assigned color, old games stay white, and retries retain color',async()=>{
 const db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create table public.world_cells(id integer primary key);create table public.profiles(id uuid primary key,username text);create table public.profile_media(user_id uuid,avatar text);create table public.profile_rewards(user_id uuid,avatar_unlocked boolean);insert into auth.users values('00000000-0000-0000-0000-000000000001');insert into public.world_cells values(1),(2);`);
  await db.exec(await readFile('supabase/migrations/20261213124727_world_claims.sql','utf8'));
  const user='00000000-0000-0000-0000-000000000001';
  await db.query('select public.world_game_start($1,1)',[user]);
  await db.exec(await readFile('supabase/migrations/20261213131258_world_game_colors.sql','utf8'));
  const call=async(cell,color)=>(await db.query('select public.world_game_start_color($1,$2,$3) g',[user,cell,color])).rows[0].g;
  assert.equal((await call(1,'b')).player_color,'w');const black=await call(2,'b');assert.equal(black.player_color,'b');assert.equal((await call(2,'w')).player_color,'b');
  const opening=(await db.query("select public.world_game_commit($1,$2,0,$3,'active') g",[user,black.id,['e4']])).rows[0].g;assert.deepEqual(opening.moves,['e4']);assert.equal(opening.version,1);
  assert.equal((await db.query(`select has_function_privilege('authenticated','public.world_game_start_color(uuid,integer,text)','execute') allowed`)).rows[0].allowed,false);
 }finally{await db.close()}
});

test('independent clan and individual worlds, membership checks and atomic clan claims',async()=>{
 const db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create table public.world_cells(id integer primary key);create table public.profiles(id uuid primary key,username text);create table public.profile_media(user_id uuid,avatar text);create table public.profile_rewards(user_id uuid,avatar_unlocked boolean);
   create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;create table public.social_clans(id uuid primary key,name text,avatar_piece_set text,avatar_palette text);
   create table public.social_clan_members(user_id uuid primary key,clan_id uuid references public.social_clans(id));
   insert into auth.users values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003');
   insert into world_cells values(1),(2),(3);insert into profiles values('00000000-0000-0000-0000-000000000001','Alice');
   insert into social_clans values('10000000-0000-0000-0000-000000000001','Alpha','fantasy','forest'),('10000000-0000-0000-0000-000000000002','Beta','cburnett','gray');
   insert into social_clan_members values('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002');`);
  for(const path of ['supabase/migrations/20261213124727_world_claims.sql','supabase/migrations/20261213131258_world_game_colors.sql','supabase/migrations/20261213150000_world_clan_territory.sql'])await db.exec(await readFile(path,'utf8'));
  const a='00000000-0000-0000-0000-000000000001',b='00000000-0000-0000-0000-000000000002',c='00000000-0000-0000-0000-000000000003',alpha='10000000-0000-0000-0000-000000000001';
  const start=async(user,cell,mode)=>(await db.query('select public.world_game_start_mode($1,$2,$3,$4) g',[user,cell,'w',mode])).rows[0].g;
  const commit=async(user,g)=>(await db.query("select public.world_game_commit($1,$2,0,$3,'won') g",[user,g.id,['e4']])).rows[0].g;
  assert.equal((await start(c,1,'clans')).error,'no_clan');const personal=await start(a,1,'individual'),clan=await start(a,1,'clans'),rival=await start(b,1,'clans');assert.notEqual(personal.id,clan.id);
  assert.equal((await commit(a,personal)).status,'won');assert.equal((await commit(a,clan)).status,'won');assert.equal((await commit(b,rival)).status,'contested');
  assert.equal((await db.query('select owner_id from world_ownership where cell_id=1')).rows[0].owner_id,a);assert.equal((await db.query('select clan_id from world_clan_ownership where cell_id=1')).rows[0].clan_id,alpha);
  assert.deepEqual((await db.query('select * from world_clan_territory()')).rows[0],{cell_id:1,owner_id:alpha,clan_name:'Alpha',avatar_piece_set:'fantasy',avatar_palette:'forest'});
  assert.equal((await start(b,1,'individual')).error,'occupied');assert.equal((await start(b,1,'clans')).error,'occupied');
  const old=await start(a,2,'clans');await db.query('delete from social_clan_members where user_id=$1',[a]);assert.equal((await commit(a,old)).status,'contested');assert.equal((await db.query('select count(*)::int n from world_clan_ownership where cell_id=2')).rows[0].n,0);
  assert.deepEqual((await db.query(`select has_table_privilege('authenticated','public.world_clan_ownership','insert') allowed,has_function_privilege('authenticated','public.world_game_start_mode(uuid,integer,text,text)','execute') exec`)).rows[0],{allowed:false,exec:false});
 }finally{await db.close()}
});
