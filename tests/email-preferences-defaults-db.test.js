import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

test('new defaults preserve existing choices, rotate opt-out tokens',async()=>{
 const db=new PGlite();
 try {
  const a='11111111-1111-1111-1111-111111111111',b='22222222-2222-2222-2222-222222222222';
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz,created_at timestamptz default now());insert into auth.users(id) values('${a}'),('${b}');create table public.profiles(id uuid primary key,username text);create table public.online_presence(user_id uuid primary key,last_seen timestamptz);create table public.direct_challenges(id uuid primary key,sender uuid,recipient uuid,state text,expires_at timestamptz);`);
  await db.exec(readFileSync('supabase/migrations/20261208100000_email_notifications.sql','utf8'));
  await db.exec(`insert into email_preferences(user_id,invitations,reminders) values('${a}',false,false)`);
  await db.exec(readFileSync('supabase/migrations/20261209100000_email_preferences_defaults.sql','utf8'));
  const as=id=>db.exec(`set role authenticated;set request.jwt.claim.sub='${id}'`);
  await as(a);assert.deepEqual((await db.query('select email_preferences_get() p')).rows[0].p,{invitations:false,reminders:false,rating:true});
  await db.query('select email_preferences_set(false,false,false)');
  await db.exec('reset role');const token=(await db.query('select rating_unsubscribe_token t from email_preferences where user_id=$1',[a])).rows[0].t;
  await as(a);await db.query('select email_preferences_set(false,false,true)');await db.exec('reset role');await db.query('select email_unsubscribe_rating($1)',[token]);
  assert.equal((await db.query('select rating from email_preferences where user_id=$1',[a])).rows[0].rating,true);
  await as(b);assert.deepEqual((await db.query('select email_preferences_get() p')).rows[0].p,{invitations:true,reminders:true,rating:true});
 } finally {await db.close()}
});
