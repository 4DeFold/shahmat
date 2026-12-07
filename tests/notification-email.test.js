import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderNotification} from '../supabase/functions/_shared/notification-email.js';
const site='https://shahmatt.vercel.app';
const unsubscribe='https://eswyxbyddkajysogtglp.supabase.co/functions/v1/mail-dispatch?unsubscribe=11111111-1111-1111-1111-111111111111';
test('invitation escapes the username, uses site links, and describes expiry honestly',()=>{
 const msg=renderNotification({type:'invitation',sender:'<img src=x onerror="x">',site});
 assert.ok(msg.html.includes('&lt;img src=x onerror=&quot;x&quot;&gt;'));
 assert.ok(!msg.html.includes('<img'));assert.match(msg.text,/действует недолго/);
 assert.ok(msg.html.includes(site+'/friends'));assert.ok(msg.html.includes(site+'/settings'));
 assert.ok(!msg.subject.includes('<img'));
});
test('reminder contains text fallback and link to preferences',()=>{
 const msg=renderNotification({type:'puzzle_reminder',site,unsubscribe});
 assert.match(msg.text,/пазл/);assert.ok(msg.html.includes(site+'/puzzles'));assert.ok(msg.html.includes(site+'/settings'));
});
test('renderer rejects invalid origins, sender and type',()=>{
 for(const origin of ['http://example.org','https://example.org/a','https://user:pass@example.org','javascript:alert(1)']) assert.throws(()=>renderNotification({type:'puzzle_reminder',site:origin,unsubscribe}));
 assert.throws(()=>renderNotification({type:'invitation',sender:'a\nb',site}));
 assert.throws(()=>renderNotification({type:'unknown',site}));
});
