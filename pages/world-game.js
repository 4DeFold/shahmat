import {Chess} from 'chess.js';
import {createMemberBoard} from './member-board.js';
import {isProfileImage} from './profile-theme.js';
import {setPublicPiece} from './piece-theme.js';

// A selected cell is only a preview until the explicit start action.
export function createWorldGame(root,client,{onClose=()=>{},onChange=()=>{},onEnter=()=>{},ownName=()=>null}={}) {
 const doc=root.ownerDocument,win=doc.defaultView,overlay=root.querySelector('.world-game'),frame=root.querySelector('.world-frame'),board=overlay.querySelector('.board'),status=overlay.querySelector('.world-game-status'),history=overlay.querySelector('.world-game-moves'),promotion=overlay.querySelector('.world-promotion'),start=overlay.querySelector('.world-game-start'),playerAvatar=overlay.querySelector('.world-player-avatar'),botAvatar=overlay.querySelector('.world-bot-avatar'),playerName=overlay.querySelector('.world-player-name');
 const view=createMemberBoard({document:doc,board,reducedMotion:()=>win.matchMedia?.('(prefers-reduced-motion: reduce)').matches});
 let chess=new Chess(),game=null,selected=null,loading=false,sequence=0,active=false,pendingPromotion=null,cellId=null,frameFlight=null,boardFade=null;
 function message(text){status.textContent=text;}
 function render(){
  const legal=selected?chess.moves({square:selected,verbose:true}).map(move=>move.to):[];
  view.render({shown:chess,selected,legal});
  const moves=game?.moves||[];history.replaceChildren();
  for(let i=0;i<moves.length;i+=2){const row=doc.createElement('li');row.textContent=`${moves[i]}${moves[i+1]?'  '+moves[i+1]:''}`;history.append(row);}
 }
 function apply(snapshot){
  const next=new Chess();for(const san of snapshot.moves)next.move(san);chess=next;game=snapshot;selected=null;pendingPromotion=null;promotion.hidden=true;
  const player=snapshot.player_color||'w';board.classList.toggle('black',player==='b');botAvatar.src=`/pieces/cburnett/${player==='w'?'b':'w'}P.svg`;start.hidden=true;render();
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
 function animateFrame(from){
  const target=overlay.querySelector('.world-game-board-wrap'),to=frame.getBoundingClientRect();
  if(!frame.animate||!target.animate||!from.width||!to.width||win.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  frameFlight?.cancel();boardFade?.cancel();
  frameFlight=frame.animate([{transform:`translate(${from.left-to.left}px,${from.top-to.top}px) scale(${from.width/to.width},${from.height/to.height})`,borderColor:'var(--foreground)'},{transform:'none',borderColor:'transparent'}],{duration:900,easing:'cubic-bezier(.22,1,.36,1)'});
  boardFade=target.animate([{opacity:0},{opacity:0,offset:.25},{opacity:1}],{duration:900,easing:'ease'});
 }
 function loadAvatar(current){
  const name=ownName();playerName.textContent=name||'Вы';setPublicPiece(playerAvatar,'cburnett');playerAvatar.classList.remove('is-custom');
  if(!name||!client.rpc)return;
  Promise.resolve(client.rpc('profile_avatars',{p_names:[name]})).then(({data})=>{if(!active||current!==sequence)return;const avatar=data?.[0]?.avatar;if(isProfileImage(avatar)){playerAvatar.src=avatar;playerAvatar.classList.add('is-custom');}}).catch(()=>{});
 }
 function open(tile,{occupied=false}={}){
  const from=frame.getBoundingClientRect(),current=++sequence;active=true;game=null;cellId=Number(tile.dataset.cellId);chess=new Chess();selected=null;pendingPromotion=null;promotion.hidden=true;loading=false;board.classList.remove('black');botAvatar.src='/pieces/cburnett/bP.svg';render();message(occupied?'Клетка занята.':'');start.hidden=occupied;start.disabled=false;
  overlay.hidden=false;root.classList.add('world-in-game');loadAvatar(current);onEnter(tile,board);animateFrame(from);
 }
 async function begin(){
  if(!active||loading||game)return;const current=sequence;loading=true;start.disabled=true;message('Загрузка…');
  try{const snapshot=await request({action:'start',cell:cellId,clientVersion:2});if(active&&current===sequence)apply(snapshot);}
  catch(error){if(active&&current===sequence){message(error.message||'Не удалось начать партию.');start.disabled=false;}}
  finally{if(active&&current===sequence)loading=false;}
 }
 function close(){if(!active)return false;active=false;++sequence;game=null;loading=false;frameFlight?.cancel();boardFade?.cancel();frameFlight=boardFade=null;overlay.hidden=true;root.classList.remove('world-in-game');onClose();return true;}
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
  selected=chess.get(square)?.color===(game.player_color||'w')&&selected!==square?square:null;render();
 }
 function onPromotion(event){const piece=event.target.closest('[data-promote]')?.dataset.promote;if(!piece||!pendingPromotion)return;const {from,to}=pendingPromotion;pendingPromotion=null;promotion.hidden=true;void move(from,to,piece);}
 board.addEventListener('click',onBoard);promotion.addEventListener('click',onPromotion);start.addEventListener('click',begin);
 return {open,close,isActive:()=>active,destroy(){close();board.removeEventListener('click',onBoard);promotion.removeEventListener('click',onPromotion);start.removeEventListener('click',begin)}};
}
