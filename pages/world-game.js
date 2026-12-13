import {Chess} from 'chess.js';
import {createMemberBoard} from './member-board.js';

// The server owns the game. This view never decides whether a cell was won.
export function createWorldGame(root,client,{onClose=()=>{},onChange=()=>{}}={}) {
 const doc=root.ownerDocument,win=doc.defaultView,overlay=root.querySelector('.world-game'),board=overlay.querySelector('.board'),status=overlay.querySelector('.world-game-status'),history=overlay.querySelector('.world-game-moves'),promotion=overlay.querySelector('.world-promotion');
 const view=createMemberBoard({document:doc,board,reducedMotion:()=>win.matchMedia?.('(prefers-reduced-motion: reduce)').matches});
 let chess=new Chess(),game=null,selected=null,loading=false,sequence=0,active=false,pendingPromotion=null;
 function message(text){status.textContent=text;}
 function render(){
  const legal=selected?chess.moves({square:selected,verbose:true}).map(move=>move.to):[];
  view.render({shown:chess,selected,legal});
  const moves=game?.moves||[];history.replaceChildren();
  for(let i=0;i<moves.length;i+=2){const row=doc.createElement('li');row.textContent=`${moves[i]}${moves[i+1]?'  '+moves[i+1]:''}`;history.append(row);}
 }
 function apply(snapshot){
  const next=new Chess();for(const san of snapshot.moves)next.move(san);chess=next;game=snapshot;selected=null;pendingPromotion=null;promotion.hidden=true;render();
  if(snapshot.status==='won'){message('Победа! Клетка принадлежит вам.');onChange();}
  else if(snapshot.status==='lost')message('Победил бот.');
  else if(snapshot.status==='draw')message('Ничья. Клетка остаётся свободной.');
  else if(snapshot.status==='contested'){message('Эту клетку уже занял другой игрок.');onChange();}
  else message('Ваш ход.');
 }
 async function request(body){
  const {data,error}=await client.functions.invoke('world-game',{body});
  if(error){let details=null;try{details=await error.context?.json()}catch{}throw Error(details?.error||'Не удалось связаться с игрой.');}
  if(!data?.game)throw Error(data?.error||'Не удалось загрузить партию.');return data.game;
 }
 function flyFrom(tile){
  const target=overlay.querySelector('.world-game-board-wrap'),from=tile.getBoundingClientRect(),to=target.getBoundingClientRect();
  if(!target.animate||!to.width||!from.width||win.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const dx=from.left+from.width/2-to.left-to.width/2,dy=from.top+from.height/2-to.top-to.height/2,scale=from.width/to.width;
  target.animate([{transform:`translate(${dx}px,${dy}px) scale(${scale})`,opacity:.25},{transform:'none',opacity:1}],{duration:900,easing:'cubic-bezier(.22,1,.36,1)'});
 }
 async function open(tile){
  const current=++sequence;active=true;game=null;chess=new Chess();selected=null;pendingPromotion=null;promotion.hidden=true;loading=true;render();message('Загружаем партию…');
  overlay.hidden=false;root.classList.add('world-in-game');flyFrom(tile);
  try{const snapshot=await request({action:'start',cell:Number(tile.dataset.cellId)});if(active&&current===sequence)apply(snapshot);}
  catch(error){if(active&&current===sequence)message(error.message||'Не удалось начать партию.');}
  finally{if(active&&current===sequence)loading=false;}
 }
 function close(){if(!active)return false;active=false;++sequence;game=null;loading=false;overlay.hidden=true;root.classList.remove('world-in-game');onClose();return true;}
 async function move(from,to,piece='q'){
  let played;try{played=new Chess(chess.fen()).move({from,to,promotion:piece})}catch{return false}
  if(!played)return false;
  const current=sequence;loading=true;selected=null;message('Ход бота…');
  try{const snapshot=await request({action:'move',gameId:game.id,version:game.version,from,to,promotion:piece});if(active&&current===sequence)apply(snapshot);}
  catch(error){if(active&&current===sequence)message(error.message||'Не удалось отправить ход.');}
  finally{if(active&&current===sequence)loading=false;}
  return true;
 }
 function onBoard(event){
  if(!active||loading||pendingPromotion||game?.status!=='active')return;
  const square=event.target.closest('[data-square]')?.dataset.square;if(!square)return;
  if(selected){const choices=chess.moves({square:selected,verbose:true}).filter(m=>m.to===square);
   if(choices.length){if(choices.some(m=>m.promotion)){pendingPromotion={from:selected,to:square};promotion.hidden=false;message('Выберите фигуру для превращения.');promotion.querySelector('button').focus();}else void move(selected,square);return;}
  }
  selected=chess.get(square)?.color==='w'&&selected!==square?square:null;render();
 }
 function onPromotion(event){const piece=event.target.closest('[data-promote]')?.dataset.promote;if(!piece||!pendingPromotion)return;const {from,to}=pendingPromotion;pendingPromotion=null;promotion.hidden=true;void move(from,to,piece);}
 board.addEventListener('click',onBoard);promotion.addEventListener('click',onPromotion);
 return {open,close,isActive:()=>active,destroy(){close();board.removeEventListener('click',onBoard);promotion.removeEventListener('click',onPromotion)}};
}
