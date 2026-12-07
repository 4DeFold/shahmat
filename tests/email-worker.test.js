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
