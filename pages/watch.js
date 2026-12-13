import '../smooth-scroll.js';
import {installLoadingIndicators} from './loading-indicators.js';
installLoadingIndicators(document, {embeddedFrame:true});
import {createGameSound} from './game-sound.js';
import {pieceSrc as themedPieceSrc} from './piece-theme.js';
import {Chess} from 'chess.js';
import {renderCaptures,cancelCaptureFlights} from './board-insights.js';
import {startFibers} from './watch-fibers.js';
import {createClient} from '@supabase/supabase-js';
import {createMemberBoard} from './member-board.js';
import {createBoardAnnotations} from './board-annotations.js';
import {createMoveHistory,historyTransition,historySoundMove,historyKeyTarget} from './move-history.js';
import {createRollingClock} from './rolling-clock.js';
import {startSpectatorPresence} from './spectator-presence.js';
import {createClockSync} from './clock-sync.js';
import {reconcileWatchCards} from './watch-list.js';
import {formatClock} from './member-game.js';
import './game-theme.js';
const sound=createGameSound(window);
const $=id=>document.getElementById(id), client=createClient('https://eswyxbyddkajysogtglp.supabase.co','sb_publishable_w9pinHWr8XK5F9CflsSJmQ_4KFMKzHS');
const board=$('board'), view=createMemberBoard({document,board,reducedMotion:()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches}), annotations=createBoardAnnotations({document,board,enabled:()=>!!selected});
const clocks=createClockSync(), rolling=Object.fromEntries(['white','black'].map(c=>[c,createRollingClock($(c+'-clock'),()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches)])), labels={bullet:'Пуля · 1 мин',blitz:'Блиц · 3 мин',rapid:'Рапид · 10 мин',classical:'Классика · 1 час'};
let stopFibers=null;
const fibers={start(){if(stopFibers)return;try{stopFibers=startFibers($('watch-empty'),$('watch-fibers'),{lightMode:document.documentElement.dataset.theme!=='dark',glowColor:getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#777777',secondaryColor:getComputedStyle(document.documentElement).getPropertyValue('--board-dark').trim()||'#999999'});}catch{stopFibers=null;} $('watch-empty').classList.toggle('fibers-fallback',!stopFibers);if(!stopFibers)stopFibers=()=>{};},stop(){stopFibers?.();stopFibers=null;$('watch-empty').classList.remove('fibers-fallback');}};
let rankUnit='yar';
let selectedMode='all',modeCounts=[],visible=window.parent===window, selected=null, snapshot=null, chess=new Chess(), last=null, historyIndex=null, rows=[], pages=1, seq=0, timer=null, listTimer=0, destroyed=false, stopPresence=null;
const history=createMoveHistory({document,list:$('move-list'),count:$('move-count'),onSelect:showHistory});
function draw(move=null,transitions=[],captureMove=move,direction='forward') {cancelCaptureFlights($('white-captured'),$('black-captured'));const shown=historyIndex===null?chess:new Chess();if(historyIndex!==null)chess.history().slice(0,historyIndex).forEach(m=>shown.move(m));view.render({shown,last:historyIndex===null?last:shown.history({verbose:true}).at(-1),animatedMove:historyIndex===null?move:null,transitions});renderCaptures(shown,'w',$('white-captured'),$('black-captured'),{board,move:captureMove,direction});history(chess,historyIndex);const i=historyIndex??chess.history().length;$('history-first').disabled=$('history-prev').disabled=i===0;$('history-next').disabled=$('history-last').disabled=i===chess.history().length;}
function showHistory(index){if(!snapshot)return;const length=chess.history().length,old=historyIndex??length;historyIndex=index>=length?null:Math.max(0,index);annotations.clear();draw(null,historyTransition(chess,old,historyIndex??length),Math.abs((historyIndex??length)-old)===1?chess.history({verbose:true})[Math.max(old,historyIndex??length)-1]:null,(historyIndex??length)===old-1?'backward':'forward');const move=historySoundMove(chess,old,historyIndex??length);if(move)sound.play(move);}
for(const [id,get] of [['history-first',()=>0],['history-prev',()=>(historyIndex??chess.history().length)-1],['history-next',()=>(historyIndex??chess.history().length)+1],['history-last',()=>chess.history().length]])$(id).addEventListener('click',()=>showHistory(get()));
function key(k,code=''){if(!visible||!snapshot)return false;const length=chess.history().length,target=historyKeyTarget(k,code,historyIndex??length,length);if(target===null)return false;showHistory(target);return true;}
document.addEventListener('keydown',e=>{if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&!e.target.closest('input,textarea,select,[contenteditable]')&&key(e.key,e.code))e.preventDefault();});
for(const color of ['white','black'])$(color+'-profile').addEventListener('click',()=>{const name=snapshot?.[color+'_name'];if(!name)return;if(window.parent!==window)window.parent.postMessage({type:'shahmat-open-profile',username:name},location.origin);else location.href=`/profile?player=${encodeURIComponent(name)}`;});
function miniPosition(row,grid){
 let position;try{position=new Chess(row.fen);}catch{position=new Chess();}let last=null;try{const c=new Chess();for(const m of row.moves||[])last=c.move(m);}catch{} const cells=[];
 for(let r=8;r>=1;r--)for(let f=0;f<8;f++){const sq='abcdefgh'[f]+r,p=position.get(sq),cell=document.createElement('span');cell.className=`watch-mini-square ${(r+f)%2?'dark':'light'}`;if(last&&(last.from===sq||last.to===sq))cell.classList.add('last');if(p?.type==='k'&&p.color===position.turn()&&position.isCheck())cell.classList.add('check');if(p){const img=document.createElement('img');img.alt='';img.src=themedPieceSrc(p.color,p.type);if(last&&sq===last.to&&grid.dataset.version&&Number(row.version)===Number(grid.dataset.version)+1&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){const dx=('abcdefgh'.indexOf(last.from[0])-'abcdefgh'.indexOf(last.to[0]))*100,dy=(Number(last.to[1])-Number(last.from[1]))*100;img.animate?.([{transform:`translate(${dx}%,${dy}%)`},{transform:'translate(0,0)'}],{duration:220,easing:'ease-out'});}cell.append(img);}cells.push(cell);}grid.replaceChildren(...cells);grid.dataset.version=String(row.version??'');
}
function renderTabs(){
 const tabs=$('watch-tabs'),all=$('watch-all'),available=['bullet','blitz','rapid','classical'].filter(mode=>modeCounts.some(row=>row.mode===mode&&Number(row.game_count)>0));
 if(available.length===1)selectedMode=available[0];else if(available.length>1&&!available.includes(selectedMode)&&selectedMode!=='all')selectedMode='all';
 tabs.hidden=!available.length;all.hidden=available.length<2;all.setAttribute('aria-pressed',String(selectedMode==='all'));
 const existing=[...tabs.querySelectorAll('button')].map(b=>b.dataset.mode);if(existing.join()!==available.join()){tabs.replaceChildren();const indicator=document.createElement('span');indicator.className='watch-indicator';indicator.setAttribute('aria-hidden','true');tabs.append(indicator);for(const mode of available){const b=document.createElement('button');b.type='button';b.dataset.mode=mode;b.setAttribute('role','tab');b.textContent=({bullet:'Пуля',blitz:'Блиц',rapid:'Рапид',classical:'Классика'})[mode];tabs.append(b);}}
 for(const b of tabs.querySelectorAll('button')){const active=b.dataset.mode===selectedMode;b.setAttribute('aria-selected',String(active));b.tabIndex=active?0:-1;}
 const active=tabs.querySelector('[aria-selected=true]'),indicator=tabs.querySelector('.watch-indicator');if(indicator){indicator.hidden=!active;if(active){indicator.style.width=active.offsetWidth+'px';indicator.style.transform=`translateX(${active.offsetLeft}px)`;}}
}
function chooseMode(mode){if(mode===selectedMode)return;selectedMode=mode;pages=1;renderTabs();clearTimeout(timer);listTimer=0;void refresh(++seq,true);}
$('watch-tabs').addEventListener('click',e=>{const b=e.target.closest('[data-mode]');if(b)chooseMode(b.dataset.mode);});$('watch-all').addEventListener('click',()=>chooseMode('all'));
$('watch-tabs').addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;const tabs=[...$('watch-tabs').querySelectorAll('button')],i=tabs.indexOf(document.activeElement);if(i<0)return;e.preventDefault();tabs[e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length]?.focus();});
window.addEventListener('resize',renderTabs);
new MutationObserver(()=>{if(stopFibers){fibers.stop();fibers.start();}}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
function syncEmpty(){const empty=visible&&!document.hidden&&!selected&&modeCounts.length===0;$('watch-empty').hidden=!empty;if(empty)fibers.start();else fibers.stop();}
function renderList(){
 const list=$('game-list'),scroll=list.scrollTop;
 reconcileWatchCards(list,rows,{
  create(row){const b=document.createElement('button');b.type='button';const grid=document.createElement('span');grid.className='watch-mini';const title=document.createElement('strong'),sub=document.createElement('small');b.append(grid,title,sub);b.addEventListener('click',()=>select(row.id));return b;},
  update(b,row){
   b.setAttribute('aria-current',String(row.id===selected));const grid=b.querySelector('.watch-mini');grid.hidden=!!selected;
   if(!selected&&row.fen&&grid.dataset.version!==String(row.version??''))miniPosition(row,grid);
   const title=`${row.white_name} — ${row.black_name}`,sub=`${labels[row.mode]||row.mode} · ${Math.ceil(row.move_count/2)} ходов`;
   if(b.querySelector('strong').textContent!==title)b.querySelector('strong').textContent=title;
   if(b.querySelector('small').textContent!==sub)b.querySelector('small').textContent=sub;
  }
 });
 list.scrollTop=scroll;$('watch-more').hidden=rows.length<pages*50;
}
async function loadList(expected){
 const counts=await client.rpc('spectator_modes');if(counts.error||!Array.isArray(counts.data))throw counts.error||Error('invalid modes');if(expected!==seq)return;modeCounts=counts.data.filter(row=>Number(row.game_count)>0);renderTabs();let all=[];
 for(let i=0;i<pages;i++){const {data,error}=await client.rpc('spectator_games_sorted',{p_mode:selectedMode,p_offset:i*50});if(error||!Array.isArray(data))throw error||Error('invalid list');all.push(...data);if(data.length<50)break;}
 if(expected!==seq)return;rows=all;renderList();syncEmpty();if(!selected||snapshot?.status==='active')$('watch-status').textContent='';
}
function select(id){if(id===selected)return;const source=document.querySelector(`[data-game-id="${CSS.escape(id)}"] .watch-mini`)?.getBoundingClientRect();stopPresence?.();stopPresence=startSpectatorPresence(client,id,{viewer:true});selected=id;syncEmpty();snapshot=null;historyIndex=null;chess=new Chess();last=null;try{for(const move of rows.find(row=>row.id===id)?.moves||[])last=chess.move(move);}catch{chess=new Chess();last=null;}annotations.clear();clocks.clear();for(const color of ['white','black']){$(color+'-name').textContent=color==='white'?'Белые':'Чёрные';$(color+'-rating').textContent='';rolling[color].update('00:00');$(color+'-profile').disabled=true;}$('watch-board-area').hidden=false;$('watch-back').hidden=false;$('moves').hidden=true;draw();renderList();$('watch-status').textContent='';$('watch-status').setAttribute('aria-label','Загрузка');$('watch-status').classList.add('is-loading');if(source?.width&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){const target=board.parentElement,r=target.getBoundingClientRect();target.animate([{transform:`translate(${source.left-r.left}px,${source.top-r.top}px) scale(${source.width/r.width})`,opacity:.4},{transform:'none',opacity:1}],{duration:450,easing:'cubic-bezier(.22,1,.36,1)'});}++seq;void refresh(seq,true);}
function closeSelection(){stopPresence?.();stopPresence=null;selected=null;snapshot=null;historyIndex=null;annotations.clear();$('watch-board-area').hidden=true;syncEmpty();$('watch-back').hidden=true;$('moves').hidden=true;$('watch-status').textContent='';renderList();listTimer=0;clearTimeout(timer);void refresh(++seq,true);}
$('watch-back').addEventListener('click',closeSelection);
async function loadGame(expected){if(!selected)return;const id=selected,{data:g,error}=await client.rpc('spectator_game',{p_game:id});if(expected!==seq||id!==selected)return;if(error)throw error;if(!g){closeSelection();$('watch-status').textContent='Партия больше недоступна.';return;}
 if(!Array.isArray(g.moves)||snapshot&&g.version<snapshot.version)return;
 const old=chess.history(),append=old.length<=g.moves.length&&old.every((m,i)=>m===g.moves[i]), next=append?chess:new Chess();let latest=append?last:null,applied=0;
 try{for(const m of g.moves.slice(append?old.length:0)){latest=next.move(m);applied++;}}catch{if(append)while(applied-->0)next.undo();throw Error('invalid score');}
 const animated=snapshot&&append&&g.moves.length===old.length+1?latest:null; snapshot=g;chess=next;last=latest;clocks.update(g,performance.now());$('moves').hidden=false;
 for(const c of ['white','black']){$(c+'-name').textContent=g[c+'_name'];$(c+'-profile').disabled=false;} renderRatings();
 if(animated&&historyIndex===null&&visible&&!document.hidden)sound.play(animated);if(historyIndex!==null&&historyIndex>=g.moves.length)historyIndex=null;draw(animated);$('watch-status').textContent=g.status==='finished'?'Партия завершена.':(g.turn==='w'?g.white_ms:g.black_ms)<=0?'Время истекло, ожидаем подтверждение результата.':'';
}
function renderRatings(){if(!snapshot)return;for(const c of ['white','black']){const value=snapshot[c+'_'+rankUnit];$(c+'-rating').textContent=value==null?`(— ${rankUnit==='elo'?'Эло':'ЯР'})`:`(${Math.round(Number(value))} ${rankUnit==='elo'?'Эло':'ЯР'})`;}}
async function refresh(expected,forceList=false){if(!visible||document.hidden||destroyed)return;try{if(forceList||Date.now()-listTimer>(selected?5000:1800)){listTimer=Date.now();await loadList(expected);}if(expected!==seq)return;await loadGame(expected);}catch{if(expected===seq)$('watch-status').textContent='Нет связи. Повторяем попытку…';}finally{if(expected===seq){$('watch-status').classList.remove('is-loading');$('watch-status').removeAttribute('aria-label');}if(expected===seq&&visible&&!document.hidden&&!destroyed){clearTimeout(timer);timer=setTimeout(()=>void refresh(expected),900);}}}
$('watch-more').addEventListener('click',()=>{pages++;listTimer=0;clearTimeout(timer);++seq;void refresh(seq,true);});
setInterval(()=>{if(!snapshot||!visible||document.hidden)return;for(const c of ['white','black']){const side=c==='white'?'w':'b';rolling[c].update(formatClock(clocks.value(side,performance.now())));const active=snapshot.status==='active'&&snapshot.turn===side;$(c+'-clock-card').classList.toggle('running',active);$(c+'-clock-card').classList.toggle('low',active&&clocks.value(side,performance.now())<=30000);}},250);
window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==window.parent)return;if(e.data?.type==='shahmat-rank-unit'){rankUnit=e.data.value==='elo'?'elo':'yar';renderRatings();}else if(e.data?.type==='shahmat-watch-hidden'){visible=false;fibers.stop();$('watch-empty').hidden=true;seq++;clearTimeout(timer);stopPresence?.();stopPresence=null;selected=null;snapshot=null;historyIndex=null;annotations.clear();$('watch-board-area').hidden=true;syncEmpty();$('watch-back').hidden=true;$('moves').hidden=true;renderList();}else if(e.data?.type==='shahmat-watch-shown'){visible=true;if(!rows.length){$('watch-status').textContent='';$('watch-status').setAttribute('aria-label','Загрузка');$('watch-status').classList.add('is-loading');}if(selected)stopPresence=startSpectatorPresence(client,selected,{viewer:true});listTimer=0;void refresh(++seq,true);}else if(e.data?.type==='shahmat-history-key')key(e.data.key||'',e.data.code||'');else if(e.data?.type==='shahmat-appearance'){const targets={'--page-background':'--bg','--foreground':'--ink','--surface':'--surface','--surface-raised':'--surface-alt','--line':'--line','--button-background':'--control','--button-text':'--control-ink','--accent':'--accent','--board-light':'--board-light','--board-dark':'--board-dark','--clock-white':'--clock-white','--clock-black':'--clock-black'};for(const [name,target] of Object.entries(targets))if(typeof e.data.colors?.[name]==='string')document.documentElement.style.setProperty(target,e.data.colors[name]);if(stopFibers){fibers.stop();fibers.start();}}});
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(visible&&!document.hidden){if(selected&&!stopPresence)stopPresence=startSpectatorPresence(client,selected,{viewer:true});void refresh(++seq,true);}else{fibers.stop();stopPresence?.();stopPresence=null;seq++;}});
draw();if(visible)void refresh(++seq,true);

window.addEventListener('pagehide',event=>{if(!event.persisted)sound.destroy();});
