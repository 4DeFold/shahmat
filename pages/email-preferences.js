// Bind to an account each time settings is opened, never display another user's state.
export function createEmailPreferences(root,client,getUser){
 const form=root.querySelector('#email-preferences'), invite=form.querySelector('[name=email-invitations]'), reminders=form.querySelector('[name=email-reminders]'), rating=form.querySelector('[name=email-rating]'), status=root.querySelector('#email-preferences-status'),retry=root.querySelector('#email-preferences-retry');
 let sequence=0,saved=null;
 async function load(){
  const id=getUser(),seq=++sequence;form.disabled=true;saved=null;invite.checked=false;reminders.checked=false;rating.checked=false;retry.hidden=true;status.textContent='Загружаем настройки…';
  try{const {data,error}=await client.rpc('email_preferences_get');if(error||typeof data?.invitations!=='boolean'||typeof data?.reminders!=='boolean'||typeof data?.rating!=='boolean')throw error||Error('invalid response');if(seq!==sequence||id!==getUser())return;
   saved=data;invite.checked=data.invitations;reminders.checked=data.reminders;rating.checked=data.rating;form.disabled=false;status.textContent='';
  }catch{if(seq!==sequence||id!==getUser())return;status.textContent='Не удалось загрузить настройки писем.';retry.hidden=false;}
 }
 async function save(){
  if(!saved)return;const id=getUser(),seq=++sequence, next={invitations:invite.checked,reminders:reminders.checked,rating:rating.checked};form.disabled=true;status.textContent='Сохраняем…';
  try{const {data,error}=await client.rpc('email_preferences_set',{p_invitations:next.invitations,p_reminders:next.reminders,p_rating:next.rating});if(error||data?.invitations!==next.invitations||data?.reminders!==next.reminders||data?.rating!==next.rating)throw error||Error('invalid response');if(seq!==sequence||id!==getUser())return;saved=next;status.textContent='Настройки сохранены.';
  }catch{if(seq!==sequence||id!==getUser())return;invite.checked=saved.invitations;reminders.checked=saved.reminders;rating.checked=saved.rating;status.textContent='Не удалось сохранить. Попробуй ещё раз.';
  }finally{if(seq===sequence&&id===getUser())form.disabled=false;}
 }
 form.addEventListener('change',()=>void save());retry.addEventListener('click',()=>void load());
 return {load,invalidate(){sequence++;saved=null;form.disabled=true;invite.checked=false;reminders.checked=false;rating.checked=false;}};
}
