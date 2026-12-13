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
