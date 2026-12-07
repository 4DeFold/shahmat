// Responsive browser acceptance with a mocked account and notification RPCs.
import assert from 'node:assert/strict';import {chromium} from 'playwright';
const base=process.env.RESPONSIVE_BASE_URL||'http://127.0.0.1:4174';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--enable-unsafe-swiftshader']}: {})});
const uid='12345678-1234-1234-1234-123456789012',user={id:uid,aud:'authenticated',role:'authenticated',user_metadata:{}};
const token=['e30',Buffer.from(JSON.stringify({sub:uid,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url'),'x'].join('.');
const session={access_token:token,token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,refresh_token:'mock',user};
try{for(const width of [1440,390]){
 let prefs={invitations:true,reminders:true,rating:true},writes=0;const page=await browser.newPage({viewport:{width,height:850},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(value=>localStorage.setItem('sb-eswyxbyddkajysogtglp-auth-token',JSON.stringify(value)),session);
 await page.route('https://eswyxbyddkajysogtglp.supabase.co/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/auth/v1/user')return route.fulfill({json:user});if(path==='/rest/v1/profiles')return route.fulfill({json:{username:'Alice',bio:'',palette:'monochrome'}});if(path==='/rest/v1/rpc/email_preferences_get')return route.fulfill({json:prefs});if(path==='/rest/v1/rpc/email_preferences_set'){const b=route.request().postDataJSON();prefs={invitations:b.p_invitations,reminders:b.p_reminders,rating:b.p_rating};writes++;return route.fulfill({json:prefs});}return route.fulfill({json:{game:null}})});
 await page.goto(base+'/settings');await page.locator('#page-settings').waitFor({state:'visible'});await page.locator('#email-preferences:not([disabled])').waitFor();
 const invite=page.locator('[name=email-invitations]'),reminder=page.locator('[name=email-reminders]');assert.equal(await invite.isChecked(),true);assert.equal(await reminder.isChecked(),true);assert.equal(await page.locator('[name=email-rating]').isChecked(),true);
 await reminder.uncheck();await page.getByText('Настройки сохранены.').waitFor();assert.deepEqual(prefs,{invitations:true,reminders:false,rating:true});assert.equal(writes,1);
 await page.reload();await page.locator('#email-preferences:not([disabled])').waitFor();assert.equal(await reminder.isChecked(),false);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();
 }console.log('✓ Email settings load, save and persist on desktop and mobile');}finally{await browser.close()}
