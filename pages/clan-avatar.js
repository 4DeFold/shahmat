import {pieceSrcFor} from './piece-theme.js';
import {profileAvatarColor} from './profile-theme.js';

const caches=new WeakMap();
function cacheFor(client) {
 let cache=caches.get(client);
 if(!cache) caches.set(client,cache=new Map());
 return cache;
}
export function invalidateClanAvatar(client,id) { cacheFor(client).delete(id); }

// Clan appearance is independent of the viewing player's profile and piece set.
export function createClanAvatar(doc, clan = {}) {
 const avatar=doc.createElement('span'), img=doc.createElement('img');
 avatar.className='clan-list-avatar'; avatar.setAttribute('role','img'); avatar.setAttribute('aria-label','Аватар клана: ферзь');
 img.alt=''; img.dataset.pieceFixed=''; avatar.append(img);
 setClanAvatar(avatar,clan);
 return avatar;
}
function setClanAvatar(avatar, clan) {
 avatar.style.backgroundColor=profileAvatarColor(clan.avatar_palette);
 avatar.firstChild.src=pieceSrcFor(clan.avatar_piece_set,'w','q');
}

// The existing snapshot does not expose appearance. Fetch public clan details
// with bounded concurrency; disconnected rows must never receive stale results.
export async function hydrateClanAvatars(client, entries, isCurrent=()=>true) {
 let next=0; const cache=cacheFor(client);
 async function worker() {
  while(next<entries.length && isCurrent()) {
   const {clan,avatar}=entries[next++];
   if(!avatar.isConnected || !clan.id) continue;
   try {
    let entry=cache.get(clan.id);
    if(!entry || entry.expires<Date.now()) {
     entry={expires:Date.now()+30000};
     entry.promise=Promise.resolve(client.rpc('social_clan_detail',{p_clan:clan.id})).then(({data,error})=>{
      if(error || !data) throw error || Error('clan_not_found');
      return {avatar_piece_set:data.avatar_piece_set,avatar_palette:data.avatar_palette};
     }).catch(error=>{if(cache.get(clan.id)===entry)cache.delete(clan.id);throw error});
     cache.set(clan.id,entry);
    }
    const appearance=await entry.promise;
    if(isCurrent() && avatar.isConnected && cache.get(clan.id)===entry) setClanAvatar(avatar,appearance);
   } catch { /* Keep the default queen if a detail request fails. */ }
  }
 }
 await Promise.all(Array.from({length:Math.min(4,entries.length)},worker));
}
