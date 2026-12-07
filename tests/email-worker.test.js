import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHmac,randomUUID} from 'node:crypto';import {renderNotification} from '../supabase/functions/_shared/notification-email.js';

test('worker rejects unsigned, tampered, expired and replayed requests; sends only claimed jobs',async()=>{
 const old={Deno:globalThis.Deno,fetch:globalThis.fetch,mailer:globalThis.__testMailer,render:globalThis.__testRender};let handler;const emails=[],nonces=new Set(),finished=[];let claimed=false;
 globalThis.__testMailer={createTransport:()=>({sendMail:async mail=>emails.push(mail)})};globalThis.__testRender=renderNotification;
 globalThis.Deno={env:{get:key=>({SUPABASE_URL:'https://eswyxbyddkajysogtglp.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'service',EMAIL_WORKER_SECRET:'test-secret',EMAIL_SMTP_USER:'sender@example.org',EMAIL_SMTP_PASSWORD:'app pass'})[key]},serve:fn=>{handler=fn}};
 globalThis.fetch=async(url,init)=>{const name=url.split('/').pop(),data=JSON.parse(init.body);assert.equal(init.headers.authorization,'Bearer service');
  if(name==='email_consume_nonce'){if(nonces.has(data.p_nonce))return Response.json(false);nonces.add(data.p_nonce);return Response.json(true)}
  if(name==='email_notification_claim'){if(claimed)return Response.json(null);claimed=true;return Response.json({id:'job',kind:'invitation',sender:'Alice',email:'recipient@example.org',unsubscribe_token:randomUUID()})}
  if(name==='email_notification_finish'){finished.push(data);return new Response(null,{status:204})}throw Error('unexpected RPC');};
 try{
  let source=readFileSync('supabase/functions/mail-dispatch/index.ts','utf8').replace("import nodemailer from 'npm:nodemailer@6.10.1';",'const nodemailer=globalThis.__testMailer;').replace("import { renderNotification } from '../_shared/notification-email.js';",'const renderNotification=globalThis.__testRender;').replaceAll('content:string','content').replaceAll('name:string','name').replaceAll('data:Record<string,unknown>','data').replaceAll('req:Request','req').replaceAll('(x:string)','(x)').replaceAll("Deno.env.get('SUPABASE_URL')!","Deno.env.get('SUPABASE_URL')").replaceAll("Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!","Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')");
  await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const call=data=>handler(new Request('https://example.org/mail',{method:'POST',body:JSON.stringify(data)}));
  const signed=(nonce,issued,schedule)=>({action:'dispatch',nonce,issued,schedule,signature:createHmac('sha256','test-secret').update(`${nonce}:${issued}:${schedule}`).digest('hex')});
  const now=Math.floor(Date.now()/1000),valid=signed(randomUUID(),now,false);
  assert.equal((await call({action:'dispatch'})).status,404);
  assert.equal((await call({...valid,schedule:true})).status,404);
  assert.equal((await call(signed(randomUUID(),now-121,false))).status,404);
  assert.equal((await call(valid)).status,200);assert.equal(emails.length,1);assert.equal(emails[0].to,'recipient@example.org');assert.equal(finished[0].p_success,true);
  assert.equal((await call(valid)).status,404);assert.equal(emails.length,1);
 }finally{globalThis.Deno=old.Deno;globalThis.fetch=old.fetch;globalThis.__testMailer=old.mailer;globalThis.__testRender=old.render;}
});

test('ranking digest delivery and opt-out are isolated; scheduled mail is not started at night',async()=>{
 const old={Deno:globalThis.Deno,fetch:globalThis.fetch,mailer:globalThis.__testMailer,render:globalThis.__testRender,now:globalThis.__now};let handler,job=null;const emails=[],rpcs=[];
 globalThis.__testMailer={createTransport:()=>({sendMail:async m=>emails.push(m)})};globalThis.__testRender=renderNotification;
 globalThis.Deno={env:{get:key=>({SUPABASE_URL:'https://eswyxbyddkajysogtglp.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'service',EMAIL_WORKER_SECRET:'test-secret',EMAIL_SMTP_USER:'sender@example.org',EMAIL_SMTP_PASSWORD:'pass'})[key]},serve:fn=>{handler=fn}};
 globalThis.fetch=async(url,init)=>{const name=url.split('/').pop(),data=JSON.parse(init.body);rpcs.push({name,data});if(name==='email_consume_nonce')return Response.json(true);if(name==='email_notification_claim'){const result=job;job=null;return Response.json(result)}return new Response(null,{status:204})};
 try{
  let source=readFileSync('supabase/functions/mail-dispatch/index.ts','utf8').replace("import nodemailer from 'npm:nodemailer@6.10.1';",'const nodemailer=globalThis.__testMailer;').replace("import { renderNotification } from '../_shared/notification-email.js';",'const renderNotification=globalThis.__testRender;').replaceAll('content:string','content').replaceAll('name:string','name').replaceAll('data:Record<string,unknown>','data').replaceAll('req:Request','req').replaceAll('(x:string)','(x)').replaceAll("Deno.env.get('SUPABASE_URL')!","Deno.env.get('SUPABASE_URL')").replaceAll("Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!","Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')").replace('formatToParts(new Date())','formatToParts(new Date(globalThis.__now))');
  await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const now=Math.floor(Date.now()/1000),dispatch=async()=>{const nonce=randomUUID(),schedule=false,body={action:'dispatch',nonce,issued:now,schedule,signature:createHmac('sha256','test-secret').update(`${nonce}:${now}:${schedule}`).digest('hex')};return handler(new Request('https://example.org/mail',{method:'POST',body:JSON.stringify(body)}));};
  const token=randomUUID();job={id:'rank',kind:'rank_change',email:'recipient@example.org',unsubscribe_token:token,changes:[{mode:'puzzle',from:4,to:3}]};globalThis.__now='2026-10-01T13:23:00Z';
  assert.equal((await dispatch()).status,200);assert.equal(emails.length,1);assert.match(emails[0].text,/Пазлы: 4 → 3/);assert.match(emails[0].text,/type=rating/);
  let count=rpcs.length;const url=`https://example.org/mail?unsubscribe=${token}&type=rating`;assert.equal((await handler(new Request(url))).status,200);assert.equal(rpcs.length,count);
  assert.equal((await handler(new Request(url,{method:'POST'}))).status,200);assert.equal(rpcs.at(-1).name,'email_unsubscribe_rating');
  assert.equal((await handler(new Request(url.replace('rating','bad'),{method:'POST'}))).status,400);
  job={id:'late',kind:'puzzle_reminder',email:'recipient@example.org',unsubscribe_token:token};globalThis.__now='2026-10-01T18:29:00Z';await dispatch();assert.equal(emails.length,1);assert.deepEqual(rpcs.filter(r=>r.name==='email_notification_finish').at(-1),{name:'email_notification_finish',data:{p_id:'late',p_success:false}});
 }finally{globalThis.Deno=old.Deno;globalThis.fetch=old.fetch;globalThis.__testMailer=old.mailer;globalThis.__testRender=old.render;globalThis.__now=old.now}
});
