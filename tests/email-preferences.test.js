import {test} from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {readFileSync} from 'node:fs';import {createEmailPreferences} from '../pages/email-preferences.js';
const tick=()=>new Promise(r=>setTimeout(r,0));
test('preferences load safely, persist with feedback and roll back on failure',async()=>{
 const dom=new JSDOM(readFileSync('pages/settings.html','utf8')),root=dom.window.document.querySelector('#page-settings'),calls=[];let fail=false,user='alice';
 const client={rpc:async(name,args)=>{calls.push({name,args});if(name==='email_preferences_get')return {data:{invitations:false,reminders:false}};return fail?{error:Error() }:{data:{invitations:args.p_invitations,reminders:args.p_reminders}}}};
 const ui=createEmailPreferences(root,client,()=>user);await ui.load();const invite=root.querySelector('[name=email-invitations]'), reminders=root.querySelector('[name=email-reminders]');invite.checked=true;invite.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();assert.equal(calls[1].args.p_invitations,true);assert.match(root.querySelector('#email-preferences-status').textContent,/сохранены/);
 fail=true;reminders.checked=true;reminders.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();assert.equal(reminders.checked,false);assert.match(root.querySelector('#email-preferences-status').textContent,/Не удалось/);user='bob';ui.invalidate();assert.equal(invite.checked,false);assert.equal(root.querySelector('#email-preferences').disabled,true);dom.window.close();
});
