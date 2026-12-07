import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const A='11111111-1111-1111-1111-111111111111',B='22222222-2222-2222-2222-222222222222',C='33333333-3333-3333-3333-333333333333';
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz,created_at timestamptz default now());
 insert into auth.users(id,email,email_confirmed_at) values('${A}','a@example.org',now()),('${B}','b@example.org',now()),('${C}','c@example.org',now());
 create table public.profiles(id uuid primary key,username text);insert into profiles values('${A}','Alice'),('${B}','Bob'),('${C}','Carol');
 create table public.online_presence(user_id uuid primary key,last_seen timestamptz);
 create table public.direct_challenges(id uuid primary key default gen_random_uuid(),sender uuid,recipient uuid,state text default 'pending',expires_at timestamptz default now()+interval '3 minutes');
 create table public.yar_mode_ratings(user_id uuid,mode text,yar numeric,games integer,elo_shadow numeric,primary key(user_id,mode));
 create table public.puzzle_progress(user_id uuid primary key,progress jsonb);
 create function public.rating_overall(p_user uuid,p_elo boolean default false) returns numeric language sql stable as $$
 select round(sum((case when p_elo then r.elo_shadow else r.yar end)*w.weight*least(1::numeric,r.games/20::numeric))/nullif(sum(w.weight*least(1::numeric,r.games/20::numeric)),0))
 from public.yar_mode_ratings r join (values ('bullet',0.7::numeric),('blitz',0.8),('rapid',0.9),('classical',1.0)) w(mode,weight) on r.mode=w.mode where r.user_id=p_user and r.games>=10 $$;
 create function public.puzzle_public_score(p_progress jsonb) returns numeric language sql immutable as $$select case when jsonb_typeof(p_progress->'history')='array' and jsonb_typeof(p_progress->'rating')='number' then case when jsonb_array_length(p_progress->'history')>0 and (p_progress->>'rating')::numeric between 100 and 3000 then round((p_progress->>'rating')::numeric) end end$$;
 create function public.email_dispatch_request(boolean) returns void language sql as $$select$$;`);
 for(const file of ['20261208100000_email_notifications.sql','20261209100000_email_preferences_defaults.sql','20261209110000_email_schedule_ratings.sql']){
  let source=readFileSync('supabase/migrations/'+file,'utf8');
  // Exercise claim at noon regardless of the wall-clock time of the test run.
  if(file.endsWith('schedule_ratings.sql')) source=source.replace("local_time time:=(clock_timestamp() at time zone 'Asia/Almaty')::time", "local_time time:=time '12:00'");
  if(file.endsWith('schedule_ratings.sql')) source=source.replace("  local_time:=(clock_timestamp() at time zone 'Asia/Almaty')::time;","  local_time:=time '12:00';");
  await db.exec(source);
 }
 return db;
}
test('simulation: 40000 random reminders stay 1–8 days apart and in Kazakhstan window, with evening bias',async()=>{
 const db=await fixture();try{
  const {rows:[r]}=await db.query(`with samples as materialized (
   select base,public.email_next_reminder(base) nxt from (select ('2026-10-01 12:14:32+00'::timestamptz + (i*interval '19 minutes')) base from generate_series(1,40000) i) x
  ) select count(*)::int n,count(*) filter(where nxt<base+interval '1 day' or nxt>base+interval '8 days')::int bad_gap,
  count(*) filter(where (nxt at time zone 'Asia/Almaty')::time < time '07:00' or (nxt at time zone 'Asia/Almaty')::time > time '23:28')::int bad_time,
  count(*) filter(where (nxt at time zone 'Asia/Almaty')::time >= time '17:00' and (nxt at time zone 'Asia/Almaty')::time < time '22:00')::int evening,
  count(distinct (nxt at time zone 'Asia/Almaty')::time)::int distinct_times,
  count(distinct floor(extract(epoch from (nxt-base))/86400))::int day_buckets from samples`);
  console.log('reminder simulation',r);assert.equal(r.n,40000);assert.equal(r.bad_gap,0);assert.equal(r.bad_time,0);assert.ok(r.evening/r.n>0.55);assert.ok(r.distinct_times>900);assert.ok(r.day_buckets>=7);
 }finally{await db.close()}
});
test('rank snapshots match leaderboard ordering, digest changes for other players and preserve opt-outs',async()=>{
 const db=await fixture();try{
  const q=(s,p=[])=>db.query(s,p);
  await db.exec(`insert into email_preferences(user_id) values('${A}'),('${B}'),('${C}');
   insert into yar_mode_ratings values('${A}','blitz',1200,10,1200),('${B}','blitz',1100,10,1100),('${C}','blitz',1000,0,1000);
   insert into puzzle_progress values('${A}','{"history":[1],"rating":1200.4}'),('${B}','{"history":[1],"rating":1100}');`);
  await q('select email_refresh_rankings()');
  assert.deepEqual((await q("select user_id,current_place::int place from email_rank_snapshot where mode='blitz' order by current_place")).rows.map(r=>r.place),[1,2,3]);
  // C was initially third. Alice loses points: Bob rises even without playing.
  await q("update yar_mode_ratings set yar=900 where user_id=$1 and mode='blitz'",[A]);
  await q("update puzzle_progress set progress='{\"history\":[1],\"rating\":1000}' where user_id=$1",[A]);
  await q('select email_refresh_rankings()');
  const jobs=(await q("select recipient from email_notification_jobs where kind='rank_change' and status='pending' order by recipient")).rows;
  assert.deepEqual(jobs.map(x=>x.recipient),[A,B,C]);
  const job=(await q('select email_notification_claim(false) job')).rows[0].job;
  assert.equal(job.kind,'rank_change');assert.ok(job.changes.some(c=>c.mode==='blitz'));assert.ok(job.changes.every(c=>c.from!==c.to));
  await q('select email_notification_finish($1,true)',[job.id]);
  // A disabled recipient is discarded, and re-enabling establishes a baseline.
  await q('update email_preferences set rating=false where user_id=$1',[B]);
  assert.equal((await q("select count(*)::int n from email_notification_jobs where kind='rank_change' and recipient=$1 and status='pending'",[B])).rows[0].n,0);
  await q('update email_preferences set rating=true where user_id=$1',[B]);
  assert.equal((await q('select count(*)::int n from email_rank_snapshot where user_id=$1 and current_place<>baseline_place',[B])).rows[0].n,0);
 }finally{await db.close()}
});
test('due reminders are claimed once, rescheduled and opt-out cancels pending work',async()=>{
 const db=await fixture();try{
  const q=(s,p=[])=>db.query(s,p);
  await q('select email_scheduler_tick()');
  const initial=await q('select user_id,next_at from email_reminder_schedule');assert.equal(initial.rows.length,3);
  await q("update email_reminder_schedule set next_at=now()-interval '1 minute' where user_id=$1",[A]);
  await q('select email_scheduler_tick()');await q('select email_scheduler_tick()');
  assert.equal((await q("select count(*)::int n from email_notification_jobs where kind='puzzle_reminder' and status='pending' and recipient=$1",[A])).rows[0].n,1);
  const before=Date.now(),job=(await q('select email_notification_claim(false) j')).rows[0].j;
  assert.equal(job.kind,'puzzle_reminder');await q('select email_notification_finish($1,true)',[job.id]);
  const next=(await q('select next_at from email_reminder_schedule where user_id=$1',[A])).rows[0].next_at;
  assert.ok(new Date(next).getTime()>=before+86400000);
  await q("update email_reminder_schedule set next_at=now()-interval '1 minute' where user_id=$1",[B]);await q('select email_scheduler_tick()');
  await q('update email_preferences set reminders=false where user_id=$1',[B]);
  assert.equal((await q("select count(*)::int n from email_notification_jobs where recipient=$1 and status='pending'",[B])).rows[0].n,0);
  assert.equal((await q('select count(*)::int n from email_reminder_schedule where user_id=$1',[B])).rows[0].n,0);
 }finally{await db.close()}
});
