import {Chess} from 'chess.js';
import {createMemberBoard} from './member-board.js';
import {createBoardAnnotations} from './board-annotations.js';
import {premoveTargets,validPremove,normalizePremove,projectPremoves} from './premove.js';
import {createMoveHistory,historyTransition,historyKeyTarget,historySoundMove} from './move-history.js';
import {renderCaptures,renderThreats,cancelCaptureFlights} from './board-insights.js';
import {createGameSound} from './game-sound.js';
import {setBoardPiece} from './board-pieces.js';
import {isProfileImage,profileAvatarColor} from './profile-theme.js';
import {setPublicPiece} from './piece-theme.js';

// The server remains authoritative. The player's move is displayed optimistically
// while the same versioned request determines the bot's reply and any claim.
export function createWorldGame(root,client,{onClose=()=>{},onLeave=finish=>finish(),onChange=()=>{},onEnter=()=>{},ownName=()=>null}={}) {
 const doc=root.ownerDocument,win=doc.defaultView,overlay=root.querySelector('.world-game'),frame=root.querySelector('.world-frame'),board=overlay.querySelector('.board'),status=overlay.querySelector('.world-game-status'),history=overlay.querySelector('.world-game-moves'),promotion=overlay.querySelector('.world-promotion'),start=overlay.querySelector('.world-game-start'),retry=overlay.querySelector('.world-game-retry'),playerAvatar=overlay.querySelector('.world-player-avatar'),botAvatar=overlay.querySelector('.world-bot-avatar'),playerName=overlay.querySelector('.world-player-name'),playerCaptures=overlay.querySelector('.world-player-captured'),botCaptures=overlay.querySelector('.world-bot-captured');
 const view=createMemberBoard({document:doc,board,moveDuration:240,moveEasing:'cubic-bezier(.22,1,.36,1)',reducedMotion:()=>win.matchMedia?.('(prefers-reduced-motion: reduce)').matches});
 const sound=createGameSound(win),annotations=createBoardAnnotations({document:doc,board,enabled:()=>active&&!closing});
 const historyButtons=Object.fromEntries([...overlay.querySelectorAll('[data-history]')].map(b=>[b.dataset.history,b]));
 let chess=new Chess(),game=null,selected=null,loading=false,sequence=0,active=false,closing=false,pendingPromotion=null,cellId=null,last=null,premoves=[],historyIndex=null,drag=null,suppressClick=false,failedMove=null,threatKeys=new Set(),worldMode='individual';
 const message=text=>{if(status.textContent!==text)status.textContent=text;};
 const player=()=>game?.player_color||'w';
 const projected=()=>premoves.length?projectPremoves(chess,premoves,player()):chess;
 function shown(){if(historyIndex===null)return projected();const c=new Chess();chess.history().slice(0,historyIndex).forEach(m=>c.move(m));return c;}
 const renderHistory=createMoveHistory({document:doc,list:history,count:overlay.querySelector('.world-move-count'),onSelect:showHistory,showTimes:false});
 function render(move=null,transitions=[],captureMove=move,direction='forward'){
  const display=shown(),live=historyIndex===null,queue=live?premoves:[],isPremove=chess.turn()!==player()||premoves.length>0;
  const legal=selected&&live?(isPremove?premoveTargets(display,selected,player()):chess.moves({square:selected,verbose:true})).map(m=>m.to):[];
  cancelCaptureFlights(playerCaptures,botCaptures);
  view.render({shown:display,selected,legal,last:live?last:display.history({verbose:true}).at(-1),premoves:queue,actual:live&&premoves.length?chess:null,premoveMode:isPremove,animatedMove:live?move:null,transitions});
  const actual=live?chess:display;renderCaptures(actual,player(),playerCaptures,botCaptures,{board,move:captureMove,direction});renderThreats(actual,player(),view,threatKeys);
  renderHistory(chess,historyIndex);const i=historyIndex??chess.history().length;historyButtons.first.disabled=historyButtons.prev.disabled=i===0;historyButtons.next.disabled=historyButtons.last.disabled=i===chess.history().length;
 }
 function showHistory(index){if(!game)return;const len=chess.history().length,old=historyIndex??len;historyIndex=index>=len?null:Math.max(0,index);selected=null;annotations.clear();const next=historyIndex??len;render(null,historyTransition(chess,old,next),Math.abs(next-old)===1?chess.history({verbose:true})[Math.max(old,next)-1]:null,next===old-1?'backward':'forward');const move=historySoundMove(chess,old,next);if(move)sound.play(move);}
 function apply(snapshot){
  const next=new Chess();for(const san of snapshot.moves)next.move(san);chess=next;game=snapshot;selected=null;pendingPromotion=null;promotion.hidden=true;last=chess.history({verbose:true}).at(-1)||null;
  const color=player();board.classList.toggle('black',color==='b');botAvatar.src=`/pieces/cburnett/${color==='w'?'b':'w'}P.svg`;start.hidden=true;render();finishStatus();
 }
 function finishStatus(){
  if(game.status==='won'){premoves=[];message(worldMode==='clans'?'Победа! Клетка принадлежит клану.':'Победа! Клетка принадлежит вам.');onChange();}
  else if(game.status==='lost'){premoves=[];message('Победил бот.');}
  else if(game.status==='draw'){premoves=[];message('Ничья. Клетка остаётся свободной.');}
  else if(game.status==='contested'){premoves=[];message(worldMode==='clans'?'Клетка недоступна или состав клана изменился.':'Эту клетку уже занял другой игрок.');onChange();}
  else message(chess.turn()===player()?'Ваш ход.':'Ход бота…');
 }
 async function request(body){
  const {data,error}=await client.functions.invoke('world-game',{body});
  if(error){let details=null;try{details=await error.context?.json()}catch{}throw Error(details?.error||'Не удалось связаться с игрой.');}
  if(!data?.game)throw Error(data?.error||'Не удалось загрузить партию.');return data.game;
 }
 function loadAvatar(current){
  const name=ownName(),avatarFrame=playerAvatar.parentElement;avatarFrame.style.removeProperty('background-color');playerAvatar.classList.remove('is-custom');
  if(worldMode==='clans'){
   playerName.textContent='Клан';setPublicPiece(playerAvatar,'cburnett','w','q');avatarFrame.style.backgroundColor=profileAvatarColor('monochrome');
   if(client.rpc)Promise.resolve(client.rpc('world_my_clan')).then(({data})=>{if(!active||current!==sequence||!data)return;playerName.textContent=data.name;setPublicPiece(playerAvatar,data.avatar_piece_set,'w','q');avatarFrame.style.backgroundColor=profileAvatarColor(data.avatar_palette);}).catch(()=>{});
   return;
  }
  playerName.textContent=name||'Вы';setPublicPiece(playerAvatar,'cburnett');
  if(!name||!client.rpc)return;
  Promise.resolve(client.rpc('profile_avatars',{p_names:[name]})).then(({data})=>{if(!active||current!==sequence)return;const avatar=data?.[0]?.avatar;if(isProfileImage(avatar)){playerAvatar.src=avatar;playerAvatar.classList.add('is-custom');}}).catch(()=>{});
 }
 function open(tile,{occupied=false,mode='individual'}={}){
  worldMode=mode;
  const from=frame.getBoundingClientRect(),sourceMap=root.querySelector('.world-map').getBoundingClientRect(),sourceCell=tile.querySelector('.world-cell')?.getBoundingClientRect(),current=++sequence;active=true;closing=false;game=null;cellId=Number(tile.dataset.cellId);chess=new Chess();last=null;selected=null;premoves=[];historyIndex=null;pendingPromotion=null;promotion.hidden=true;loading=false;failedMove=null;retry.hidden=true;board.classList.remove('black');botAvatar.src='/pieces/cburnett/bP.svg';annotations.clear();render();message(occupied?'Клетка занята.':'');start.hidden=occupied;start.disabled=false;
  overlay.hidden=false;root.classList.add('world-in-game');loadAvatar(current);onEnter(tile,board,from,{map:sourceMap,cell:sourceCell});
 }
 async function begin(){
  if(!active||closing||loading||game)return;const current=sequence;loading=true;start.disabled=true;message('Загрузка…');
  try{const snapshot=await request({action:'start',cell:cellId,clientVersion:2,mode:worldMode});if(active&&current===sequence)apply(snapshot);}
  catch(error){if(active&&current===sequence){message(error.message||'Не удалось начать партию.');start.disabled=false;}}
  finally{if(active&&current===sequence)loading=false;}
 }
 function close(immediate=false){
  if(closing){if(immediate)finishClose();return true;}if(!active)return false;
  active=false;closing=true;++sequence;loading=false;failedMove=null;premoves=[];pendingPromotion=null;promotion.hidden=true;retry.hidden=true;cancelDrag();annotations.clear();threatKeys.clear();
  if(immediate)finishClose();else onLeave(finishClose);return true;
 }
 function finishClose(){if(!closing)return;closing=false;game=null;overlay.hidden=true;root.classList.remove('world-in-game');onClose();}
 async function sendMove(body,optimistic){
  const current=sequence;loading=true;retry.hidden=true;message('Бот думает…');
  try{
   const [snapshot]=await Promise.all([request(body),new Promise(resolve=>win.setTimeout(resolve,500))]);
   if(!active||current!==sequence)return;
   const old=chess.history(),matching=old.length<=snapshot.moves.length&&old.every((m,i)=>m===snapshot.moves[i]);
   if(matching){let reply=null;for(const san of snapshot.moves.slice(old.length))reply=chess.move(san);game=snapshot;last=reply||optimistic;render(reply,[],reply);if(reply)sound.play(reply);}
   else {premoves=[];apply(snapshot);}
   failedMove=null;loading=false;finishStatus();
   if(game.status==='active')flushPremoves();
   else {pendingPromotion=null;promotion.hidden=true;premoves=[];render();}
  }catch(error){if(active&&current===sequence){loading=false;failedMove={body,optimistic};premoves=[];selected=null;render();message(error.message||'Не удалось отправить ход.');retry.hidden=false;}}
 }
 function flushPremoves(){
  if(pendingPromotion||loading||failedMove||game?.status!=='active'||chess.turn()!==player()||!premoves.length)return;
  const queued=premoves.shift();if(validPremove(chess,queued,player())){move(normalizePremove(chess,queued));return;}premoves=[];selected=null;render();message('Предварительный ход отменён.');
 }
 function move(input){
  if(!active||closing||loading||failedMove||!game||game.status!=='active'||chess.turn()!==player())return false;
  let played;try{played=chess.move(input)}catch{return false;}if(!played)return false;
  const body={action:'move',gameId:game.id,version:game.version,from:input.from,to:input.to,promotion:input.promotion||'q'};
  last=played;selected=null;pendingPromotion=null;promotion.hidden=true;render(played);sound.play(played);void sendMove(body,played);return true;
 }
 function attempt(from,to){
  const isPremove=chess.turn()!==player()||premoves.length>0;
  const moves=(isPremove?premoveTargets(projected(),from,player()):chess.moves({square:from,verbose:true})).filter(m=>m.to===to);
  if(!moves.length)return false;
  if(isPremove&&premoves.length>=20){message('Можно добавить не более 20 предварительных ходов.');return true;}
  if(moves.some(m=>m.promotion)){pendingPromotion={from,to,premove:isPremove};promotion.hidden=false;for(const button of promotion.querySelectorAll('[data-promote]')){let img=button.querySelector('img');if(!img){img=doc.createElement('img');img.alt='';button.append(img);}setBoardPiece(img,player(),button.dataset.promote);}message('Выберите фигуру для превращения.');promotion.querySelector('button').focus();}
  else if(isPremove){premoves.push({from,to});selected=null;render();message('Предварительный ход готов.');}
  else move({from,to});return true;
 }
 function onBoard(event){
  if(suppressClick||!active||closing||failedMove||pendingPromotion||historyIndex!==null||game?.status!=='active')return;
  const square=event.target.closest('[data-square]')?.dataset.square;if(!square)return;sound.prime();
  if(selected&&attempt(selected,square))return;
  if(premoves.length&&!projected().get(square)){premoves=[];selected=null;render();message(chess.turn()===player()?'Ваш ход.':'Бот думает…');return;}
  selected=projected().get(square)?.color===player()&&selected!==square?square:null;render();view.cell(square)?.focus();
 }
 function onPromotion(event){const piece=event.target.closest('[data-promote]')?.dataset.promote;if(!piece||!pendingPromotion)return;const choice=pendingPromotion;pendingPromotion=null;promotion.hidden=true;if(choice.premove){premoves.push({from:choice.from,to:choice.to,promotion:piece});selected=null;render();message('Предварительный ход готов.');flushPremoves();}else move({from:choice.from,to:choice.to,promotion:piece});}
 function pointerDown(event){
  if(event.button===2&&premoves.length){premoves=[];selected=null;render();}
  if(event.button!==0||!active||closing||failedMove||game?.status!=='active'||pendingPromotion||historyIndex!==null)return;
  const cell=event.target.closest('[data-square]');if(cell&&projected().get(cell.dataset.square)?.color===player())drag={from:cell.dataset.square,x:event.clientX,y:event.clientY,pointer:event.pointerId,ghost:null,cell};
 }
 function pointerMove(event){
  if(!drag||drag.pointer!==event.pointerId)return;
  if(!drag.ghost&&Math.hypot(event.clientX-drag.x,event.clientY-drag.y)>5){const piece=projected().get(drag.from);if(!piece){cancelDrag();return;}board.setPointerCapture?.(event.pointerId);selected=drag.from;render();drag.ghost=doc.createElement('img');drag.ghost.className='world-drag-ghost';setBoardPiece(drag.ghost,player(),piece.type);drag.ghost.alt='';drag.ghost.style.setProperty('--drag-size',`${drag.cell.getBoundingClientRect().width}px`);drag.cell.classList.add('dragging');doc.body.append(drag.ghost);}
  if(drag.ghost)drag.ghost.style.transform=`translate3d(${event.clientX}px,${event.clientY}px,0) translate(-50%,-50%)`;
 }
 function cancelDrag(){if(!drag)return;drag.ghost?.remove();drag.cell.classList.remove('dragging');drag=null;}
 function endDrag(event,cancel=false){if(!drag||drag.pointer!==event.pointerId)return;const d=drag;drag=null;if(!d.ghost)return;d.ghost.remove();d.cell.classList.remove('dragging');const target=!cancel&&doc.elementFromPoint(event.clientX,event.clientY)?.closest('[data-square]')?.dataset.square;suppressClick=true;win.setTimeout(()=>{suppressClick=false;},0);sound.prime();if(!target||!attempt(d.from,target)){selected=null;render();}}
 const pointerUp=e=>endDrag(e),pointerCancel=e=>endDrag(e,true),onRetry=()=>{if(failedMove&&!loading){const {body,optimistic}=failedMove;void sendMove(body,optimistic);}};
 function onKey(event){
  if(!active||closing)return;
  if(event.key==='Escape'&&premoves.length){event.stopPropagation();premoves=[];selected=null;render();message(chess.turn()===player()?'Ваш ход.':'Бот думает…');return;}
  if(['KeyQ','KeyE'].includes(event.code)&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.target.closest?.('input,textarea,select,[contenteditable]')){threatKeys.add(event.code);render();return;}
  if(event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||event.target.closest?.('input,textarea,select,[contenteditable]')||!game||pendingPromotion)return;
  const target=historyKeyTarget(event.key,event.code,historyIndex??chess.history().length,chess.history().length);if(target!==null){event.preventDefault();showHistory(target);}
 }
 function onKeyUp(event){if(threatKeys.delete(event.code)&&active)render();}function onBlur(){if(threatKeys.size){threatKeys.clear();if(active)render();}cancelDrag();}
 const onHistoryClick=event=>{const action=event.target.closest('[data-history]')?.dataset.history;if(!action||!game)return;const i=historyIndex??chess.history().length;showHistory(action==='first'?0:action==='prev'?i-1:action==='next'?i+1:chess.history().length);};
 board.addEventListener('click',onBoard);board.addEventListener('pointerdown',pointerDown);board.addEventListener('pointermove',pointerMove);board.addEventListener('pointerup',pointerUp);board.addEventListener('pointercancel',pointerCancel);promotion.addEventListener('click',onPromotion);start.addEventListener('click',begin);retry.addEventListener('click',onRetry);overlay.addEventListener('click',onHistoryClick);doc.addEventListener('keydown',onKey,true);doc.addEventListener('keyup',onKeyUp);win.addEventListener('blur',onBlur);
 return {open,close,isActive:()=>active||closing,destroy(){close(true);annotations.destroy();sound.destroy();cancelCaptureFlights(playerCaptures,botCaptures);board.removeEventListener('click',onBoard);board.removeEventListener('pointerdown',pointerDown);board.removeEventListener('pointermove',pointerMove);board.removeEventListener('pointerup',pointerUp);board.removeEventListener('pointercancel',pointerCancel);promotion.removeEventListener('click',onPromotion);start.removeEventListener('click',begin);retry.removeEventListener('click',onRetry);overlay.removeEventListener('click',onHistoryClick);doc.removeEventListener('keydown',onKey,true);doc.removeEventListener('keyup',onKeyUp);win.removeEventListener('blur',onBlur)}};
}
