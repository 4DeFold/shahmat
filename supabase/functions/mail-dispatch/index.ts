import nodemailer from 'npm:nodemailer@6.10.1';
import { renderNotification } from '../_shared/notification-email.js';

const site='https://shahmatt.vercel.app';
const supabase=Deno.env.get('SUPABASE_URL')!;
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const workerSecret=Deno.env.get('EMAIL_WORKER_SECRET') || '';
const smtpUser=Deno.env.get('EMAIL_SMTP_USER') || '';
const smtpPassword=(Deno.env.get('EMAIL_SMTP_PASSWORD') || '').replace(/\s/g,'');
const transporter=nodemailer.createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:smtpUser,pass:smtpPassword},connectionTimeout:7000,greetingTimeout:7000,socketTimeout:12000});
const headers={'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff','x-frame-options':'DENY'};
const page=(content:string,status=200)=>new Response(`<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Настройки писем</title><body style="font-family:Arial,sans-serif;background:#f5f5f3;padding:30px;"><main style="background:white;border:1px solid #ddd;max-width:480px;margin:auto;padding:30px;"><h1>shahmat.xyz</h1>${content}</main></body></html>`,{status,headers});
async function rpc(name:string, data:Record<string,unknown>) {
 const response=await fetch(`${supabase}/rest/v1/rpc/${name}`,{method:'POST',headers:{'content-type':'application/json',apikey:service,authorization:`Bearer ${service}`},body:JSON.stringify(data),signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw new Error('database request failed');
 const text=await response.text();return text?JSON.parse(text):null;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
Deno.serve(async(req:Request)=>{
 const url=new URL(req.url),token=url.searchParams.get('unsubscribe'),type=url.searchParams.get('type');
 if(token!==null){
  if(!uuid.test(token)||(type!==null&&type!=='rating'))return page('<p>Ссылка недействительна.</p>',400);
  const label=type==='rating'?'письма об изменении места в рейтинге':'напоминания о пазлах';
  if(req.method==='GET')return page(`<p>Отключить ${label}?</p><form method="post"><button type="submit">Отписаться</button></form>`);
  if(req.method==='POST'){try{await rpc(type==='rating'?'email_unsubscribe_rating':'email_unsubscribe',{p_token:token});return page('<p>Уведомления отключены. Остальные настройки можно изменить на сайте.</p>');}catch{return page('<p>Не удалось изменить настройки. Попробуй ещё раз.</p>',503)}}
  return page('<p>Метод не поддерживается.</p>',405);
 }
 // HMAC-signed, short-lived single-use dispatch requests: never put the
 // worker secret in pg_net's request queue, which has broad default grants.
 if(req.method!=='POST'||!workerSecret)return new Response('Not found',{status:404});
 try{
  const body=await req.json();
  if(body.action!=='dispatch'||typeof body.schedule!=='boolean'||!uuid.test(body.nonce)||!Number.isSafeInteger(body.issued)||Math.abs(Math.floor(Date.now()/1000)-body.issued)>120||! /^[0-9a-f]{64}$/.test(body.signature)) return new Response('Not found',{status:404});
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(workerSecret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const signature=new Uint8Array(body.signature.match(/../g).map((x:string)=>parseInt(x,16)));
  const message=new TextEncoder().encode(`${body.nonce}:${body.issued}:${body.schedule}`);
  if(!await crypto.subtle.verify('HMAC',key,signature,message))return new Response('Not found',{status:404});
  if(!await rpc('email_consume_nonce',{p_nonce:body.nonce,p_issued:body.issued}))return new Response('Not found',{status:404});
  if(!smtpUser||!smtpPassword)throw Error('missing smtp configuration');
  let processed=0,failed=0;
  for(let i=0;i<5;i++){
   const job=await rpc('email_notification_claim',{p_schedule:body.schedule===true&&i===0});if(!job)break;
   try{
    const unsubscribe=`${supabase}/functions/v1/mail-dispatch?unsubscribe=${job.unsubscribe_token}${job.kind==='rank_change'?'&type=rating':''}`;
    const message=renderNotification({type:job.kind,sender:job.sender,site,unsubscribe,changes:job.changes});
    // A queued or delayed worker must not start reminder/digest SMTP at night.
    if(job.kind!=='invitation'){
     const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Almaty',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
     const minutes=Number(parts.find(p=>p.type==='hour')?.value)*60+Number(parts.find(p=>p.type==='minute')?.value);
     if(minutes<420||minutes>=1409)throw Error('outside delivery window');
    }
    await transporter.sendMail({from:{name:'shahmat.xyz',address:smtpUser},to:job.email,...message});
    await rpc('email_notification_finish',{p_id:job.id,p_success:true});processed++;
   }catch{failed++;await rpc('email_notification_finish',{p_id:job.id,p_success:false});}
  }
  return Response.json({ok:true,processed,failed});
 }catch{return Response.json({ok:false},{status:503});}
});
