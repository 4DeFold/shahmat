// Keep existing cards connected on ordinary polling. Only insert a node when
// it is new or when the server's order actually changes.
export function reconcileWatchCards(list,rows,{create,update}) {
 const existing=new Map([...list.children].map(card=>[card.dataset.gameId,card]));
 const wanted=new Set(rows.map(row=>String(row.id)));
 for(const [id,card] of existing)if(!wanted.has(id)){card.remove();existing.delete(id);}
 let cursor=list.firstElementChild;
 for(const row of rows){
  const id=String(row.id);let card=existing.get(id);
  if(!card){card=create(row);card.dataset.gameId=id;}
  update(card,row);
  if(card!==cursor){
   // moveBefore preserves focus and active animations on supported browsers.
   if(card.parentNode===list&&typeof list.moveBefore==='function')list.moveBefore(card,cursor);
   else list.insertBefore(card,cursor);
  }
  cursor=card.nextElementSibling;
 }
}
