import {Chess} from 'chess.js';
import {pieceSrc} from './piece-theme.js';

export const controls = {
  bullet:['1+0','1+1','2+0','2+1'], blitz:['3+0','3+2','5+0','5+3'],
  rapid:['10+0','10+5','15+0','15+10'], classical:['30+0','30+20','60+0','60+40'],
};
const icon = body => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
// Silhouettes extracted from the supplied reference; masks follow the current theme.
const symbol = name => `<span class="choice-symbol symbol-${name}" aria-hidden="true"></span>`;
const info = {
 bullet:{name:'Пуля',icon:symbol('bullet')},
 blitz:{name:'Блиц',icon:symbol('blitz')},
 rapid:{name:'Рапид',icon:symbol('rapid')},
 classical:{name:'Классика',icon:symbol('classical')},
};
export function lastThree(moves) {
  if (!Array.isArray(moves) || moves.length < 3) return null;
  try {
    const chess=new Chess(); for(const move of moves)chess.move(move);
    if(!chess.isCheckmate())return null;
    const before=new Chess(); for(const move of moves.slice(0,-3))before.move(move);
    return {fen:before.fen(), moves:moves.slice(-3)};
  } catch {return null;}
}

export const demoMoveDelay = (random = Math.random) => 500 + Math.floor(random() * 2501);

// Count Up-style cubic ease-out, including interrupted changes and reduced motion.
export function createOnlineCount(element, win) {
 let value=null, target=null, frame=null;
 const cancel=()=>{if(frame!==null)win.cancelAnimationFrame(frame);frame=null;};
 return {
  set(next){
   if(next===target)return; target=next;cancel();
   if(!Number.isSafeInteger(next)||next<0){value=null;element.textContent='—';return;}
   if(value===null||value===next||!win.requestAnimationFrame||win.matchMedia?.('(prefers-reduced-motion: reduce)').matches){value=next;element.textContent=String(next);return;}
   const from=value;let start=null;
   const tick=t=>{if(start===null)start=t;const progress=Math.min(1,Math.max(0,(t-start)/900));value=from+(next-from)*(1-Math.pow(1-progress,3));element.textContent=String(Math.round(value));if(progress<1)frame=win.requestAnimationFrame(tick);else {value=next;frame=null;}};
   frame=win.requestAnimationFrame(tick);
  },destroy:cancel,
 };
}

export function createPlayLobby({document,client,onChoose,onOpenBoard}) {
 const win=document.defaultView, root=document.getElementById('play-lobby'), shell=document.getElementById('member-game');
 const stage=document.getElementById('lobby-stage'), back=document.getElementById('lobby-back'), siteOnline=document.getElementById('lobby-site-online');
 const siteCounter=siteOnline ? createOnlineCount(siteOnline.querySelector('#lobby-site-online-value'),win) : null;
 let screen='kinds',kind='rated',mode=null, selectedTime=null, timers=[], demoGames=[], fetching=null, visible=true, disposed=false, active=false;
 let counts=null, counters=[], pollTimer=null, pollInFlight=false, pollGeneration=0;
 const reduced=()=>win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 const clear=()=>{timers.forEach(id=>win.clearTimeout(id));timers=[];};
 const later=(fn,ms)=>{const id=win.setTimeout(()=>{timers=timers.filter(t=>t!==id);fn();},ms);timers.push(id);};
 const randomDelay=()=>demoMoveDelay();
 function renderBoard(element,chess,move) {
  const frag=document.createDocumentFragment(),mate=chess.isCheckmate();
  for(let r=8;r>=1;r--)for(let f=0;f<8;f++){
   const square='abcdefgh'[f]+r,p=chess.get(square),cell=document.createElement('span');cell.className=`demo-square ${(r+f)%2?'dark':'light'}`;
   if(move&&(square===move.from||square===move.to))cell.classList.add('last');
   if(mate&&p?.type==='k'&&p.color===chess.turn())cell.classList.add('check');
   if(p){const image=document.createElement('img');image.src=pieceSrc(p.color,p.type);image.alt='';cell.append(image);
    if(move&&square===move.to&&!reduced()&&image.animate){const dx=('abcdefgh'.indexOf(move.from[0])-f)*100,dy=(Number(square[1])-Number(move.from[1]))*100;image.animate([{transform:`translate(${dx}%,${dy}%)`},{transform:'translate(0,0)'}],{duration:420,easing:'cubic-bezier(.22,1,.36,1)'});}}
   frag.append(cell);
  }
  element.replaceChildren(frag);
 }
 function runDemo(card, fading=false) {
  if(!visible||screen!=='kinds'||disposed||!demoGames.length)return;
  const board=card.querySelector('.demo-board'),white=card.querySelector('.demo-white'),black=card.querySelector('.demo-black');
  const game=demoGames[Math.floor(Math.random()*demoGames.length)],chess=new Chess(game.fen);let index=0;
  white.textContent='';black.textContent='';white.className='demo-delta demo-white';black.className='demo-delta demo-black';
  renderBoard(board,chess,null);
  if(fading && !reduced()){void board.offsetWidth;board.classList.remove('demo-fading');}else board.classList.remove('demo-fading');
  const next=()=>{
   if(!visible||screen!=='kinds'||disposed)return;
   let move;try{move=chess.move(game.moves[index++]);}catch{return;}
   renderBoard(board,chess,move);
   if(index<game.moves.length){later(next,randomDelay());return;}
   if(chess.isCheckmate()) {
    const winner=chess.turn()==='w'?'black':'white',n=2+Math.floor(Math.random()*49),rated=card.dataset.kind==='rated';
    for(const [el,color] of [[white,'white'],[black,'black']]){const won=color===winner;el.textContent=rated?`${won?'+':'−'}${n}`:'0';el.className=`demo-delta demo-${color} is-visible ${rated?(won?'positive':'negative'):'neutral'}`;}
   }
   later(()=>{
    if(reduced()){runDemo(card);return;}
    board.classList.add('demo-fading');white.classList.remove('is-visible');black.classList.remove('is-visible');
    later(()=>runDemo(card,true),360);
   },1000);
  };
  later(next,randomDelay());
 }
 function startDemos(){clear();if(!visible||screen!=='kinds')return;for(const card of stage.querySelectorAll('.kind-card'))runDemo(card);}
 async function load(){
  if(!active || fetching || demoGames.length || disposed)return fetching;
  fetching=(async()=>{try{const {data,error}=await client.rpc('play_demo_games');if(error || !Array.isArray(data))throw error||Error('invalid demos');demoGames=data.map(x=>lastThree(x.moves)).filter(Boolean);if(screen==='kinds'&&visible&&!root.hidden)startDemos();}catch{/* No fake demo games. */}finally{fetching=null;}})();return fetching;
 }
 function updateCounts(){
  for(const {counter,filter} of counters){
   const value=counts===null?null:counts.filter(filter).reduce((sum,row)=>sum+row.online,0);
   counter.set(value);
  }
 }
 function countFor(button,filter){
  const label=document.createElement('span');label.className='lobby-online';label.innerHTML='<span class="lobby-online-value">—</span> онлайн';button.append(label);
  counters.push({counter:createOnlineCount(label.firstElementChild,win),filter});
 }
 async function poll(){
  if(!active||!visible||root.hidden||disposed||pollInFlight)return;
  pollInFlight=true;const generation=pollGeneration;
  try{
   const {data,error}=await client.rpc('play_lobby_online_counts');
   if(error||!Array.isArray(data))throw error||Error('invalid counts');
   const rows=data.map(row=>({kind:row.game_kind,mode:row.mode,control:String(row.time_control).replace(/\+0$/, ''),online:Number(row.online)}));
   if(rows.some(row=>!['friendly','rated'].includes(row.kind)||!controls[row.mode]||!Number.isSafeInteger(row.online)||row.online<0||!controls[row.mode].some(c=>c.replace(/\+0$/,'')===row.control)))throw Error('invalid counts');
   if(generation===pollGeneration&&!disposed){counts=rows;updateCounts();}
  } catch {if(generation===pollGeneration&&!disposed){counts=null;updateCounts();}}
  finally {pollInFlight=false;}
 }
 function stopPolling(){pollGeneration++;if(pollTimer!==null)win.clearInterval(pollTimer);pollTimer=null;counts=null;}
 function startPolling(){if(!active||!visible||root.hidden||disposed||pollTimer!==null)return;void poll();pollTimer=win.setInterval(poll,2000);}
 // Shared-element transitions: the old stage stays beneath the real controls.
 // Geometry is measured before/after the render, so both desktop and stacked
 // mobile cards animate from/to the selected card without blocking input.
 let ghost=null,ghostTimer=null,boardGhost=null,boardGhostTimer=null,backGhost=null,backGhostTimer=null,animations=[],boardOrigin=null;
 function clearTransitions(){
  for(const animation of animations)animation.cancel();animations=[];
  if(ghostTimer!==null)win.clearTimeout(ghostTimer);ghostTimer=null;ghost?.remove();ghost=null;
  if(boardGhostTimer!==null)win.clearTimeout(boardGhostTimer);boardGhostTimer=null;boardGhost?.remove();boardGhost=null;
  if(backGhostTimer!==null)win.clearTimeout(backGhostTimer);backGhostTimer=null;backGhost?.remove();backGhost=null;
 }
 function animate(element,frames,options){
  if(!element?.animate)return;
  const animation=element.animate(frames,{fill:'both',...options});animations.push(animation);
  animation.onfinish=()=>{animations=animations.filter(item=>item!==animation);if(!element.closest('.lobby-ghost')&&element!==backGhost&&element!==boardGhost)animation.cancel();};
 }
 function snapshotStage(source){
  if(reduced()||root.hidden||!stage.children.length||!stage.animate)return null;
  const cards=[...stage.children],rects=cards.map(card=>card.getBoundingClientRect());
  const rect=stage.getBoundingClientRect(),outer=shell.getBoundingClientRect();
  ghost=stage.cloneNode(true);ghost.removeAttribute('id');ghost.classList.add('lobby-ghost');ghost.setAttribute('aria-hidden','true');ghost.inert=true;
  Object.assign(ghost.style,{left:`${rect.left-outer.left}px`,top:`${rect.top-outer.top}px`,width:`${rect.width}px`,height:`${rect.height}px`});
  shell.append(ghost);ghostTimer=win.setTimeout(()=>{ghost?.remove();ghost=null;ghostTimer=null;},900);
  return {cards:[...ghost.children],rects,index:cards.indexOf(source)};
 }
 function rectTransform(from,to){
  const dx=to.left+to.width/2-from.left-from.width/2,dy=to.top+to.height/2-from.top-from.height/2;
  return `translate(${dx}px, ${dy}px) scale(${to.width/Math.max(from.width,1)}, ${to.height/Math.max(from.height,1)})`;
 }
 function animateStage(snapshot,backwards,next){
  if(!snapshot)return;
  const cards=[...stage.children],ease='cubic-bezier(.22,1,.36,1)';
  if(backwards){
   const parent=next==='kinds'?stage.querySelector(`[data-kind="${kind}"]`):next==='custom'?stage.querySelector('[data-custom="fischer"]'):stage.querySelector(`[data-mode="${mode||'custom'}"]`);
   if(!parent)return;
   const target=parent.getBoundingClientRect();
   snapshot.cards.forEach((card,i)=>animate(card,[
    {transform:'none',opacity:1,filter:'blur(0px)'},
    {transform:rectTransform(snapshot.rects[i],target),opacity:0,filter:'blur(9px)'}
   ],{duration:560,easing:ease}));
   cards.forEach(card=>animate(card,card===parent?[
    {opacity:0,transform:'scale(.9)',filter:'blur(10px)',offset:0},
    {opacity:0,transform:'scale(.94)',filter:'blur(8px)',offset:.38},
    {opacity:1,transform:'none',filter:'blur(0px)',offset:1}
   ]:[{opacity:0,transform:'scale(.97)',filter:'blur(8px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],
   {duration:card===parent?650:400,delay:card===parent?0:260,easing:ease}));
  }else if(snapshot.index>=0){
   const origin=snapshot.rects[snapshot.index];
   snapshot.cards.forEach((card,i)=>animate(card,i===snapshot.index?[
    {opacity:1,transform:'none',filter:'blur(0px)'},
    {opacity:0,transform:'scale(1.13)',filter:'blur(12px)'}
   ]:[{opacity:1,transform:'none',filter:'blur(0px)'},{opacity:0,transform:'scale(.96)',filter:'blur(9px)'}],
   {duration:i===snapshot.index?390:300,easing:ease}));
   cards.forEach((card,i)=>{
    const end=card.getBoundingClientRect();
    animate(card,[{transform:rectTransform(end,origin),opacity:0,filter:'blur(12px)'},
     {transform:'none',opacity:1,filter:'blur(0px)'}],
    {duration:620,delay:75+i*18,easing:ease});
   });
  }
 }
 function snapshotBoard(){
  const board=shell.querySelector(':scope > .board-area');
  if(reduced()||!root.hidden||!board?.animate)return null;
  const rect=board.getBoundingClientRect(),outer=shell.getBoundingClientRect();
  boardGhost=board.cloneNode(true);boardGhost.classList.remove('board-area');boardGhost.classList.add('lobby-board-ghost');
  boardGhost.removeAttribute('id');boardGhost.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
  boardGhost.setAttribute('aria-hidden','true');boardGhost.inert=true;
  const padding=win.getComputedStyle(board).padding;
  Object.assign(boardGhost.style,{left:`${rect.left-outer.left}px`,top:`${rect.top-outer.top}px`,width:`${rect.width}px`,height:`${rect.height}px`,padding});
  shell.append(boardGhost);boardGhostTimer=win.setTimeout(()=>{boardGhost?.remove();boardGhost=null;boardGhostTimer=null;},900);
  return {element:boardGhost,rect};
 }
 function animateBoardBack(snapshot){
  if(!snapshot)return;
  const cards=[...stage.children],target=cards.find(card=>card.dataset.control===selectedTime)||cards[0];if(!target)return;
  const origin=boardOrigin?.rect||target.getBoundingClientRect(),ease='cubic-bezier(.22,1,.36,1)';
  // Reverse the exact board and card keyframes used when opening the game.
  animate(snapshot.element,[{transform:'none',opacity:1,filter:'blur(0px)'},{transform:rectTransform(snapshot.rect,origin),opacity:0,filter:'blur(12px)'}],{duration:620,delay:75,easing:ease});
  cards.forEach((card,index)=>animate(card,card===target?[
   {opacity:0,transform:'scale(1.13)',filter:'blur(12px)'},{opacity:1,transform:'none',filter:'blur(0px)'}
  ]:[{opacity:0,transform:'scale(.96)',filter:'blur(9px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],{duration:card===target?390:300,delay:card===target?0:75+index*18,easing:ease}));
  boardOrigin=null;
 }
 function animateBoardForward(snapshot){
  if(!snapshot || snapshot.index<0)return;
  const ease='cubic-bezier(.22,1,.36,1)',origin=snapshot.rects[snapshot.index];
  snapshot.cards.forEach((card,i)=>animate(card,i===snapshot.index?[{opacity:1,transform:'none',filter:'blur(0px)'},{opacity:0,transform:'scale(1.13)',filter:'blur(12px)'}]:[{opacity:1,transform:'none',filter:'blur(0px)'},{opacity:0,transform:'scale(.96)',filter:'blur(9px)'}],{duration:i===snapshot.index?390:300,easing:ease}));
  const board=shell.querySelector(':scope > .board-area'),rail=shell.querySelector(':scope > .game-rail');
  if(board){const end=board.getBoundingClientRect();animate(board,[{transform:rectTransform(end,origin),opacity:0,filter:'blur(12px)'},{transform:'none',opacity:1,filter:'blur(0px)'}],{duration:620,delay:75,easing:ease});}
  if(rail)animate(rail,[{opacity:0,transform:'translateX(12px)',filter:'blur(6px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],{duration:480,delay:180,easing:ease});
 }
 function animateBack(previousHidden,nextHidden){
  if(reduced()||!back.animate||previousHidden===nextHidden)return;
  const ease='cubic-bezier(.22,1,.36,1)';
  if(!nextHidden){animate(back,[{opacity:0,transform:'translateY(10px) scale(.96)',filter:'blur(4px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],{duration:380,delay:120,easing:ease});return;}
  // The actual button is hidden immediately for layout; its inert copy fades out.
  const rect=back.getBoundingClientRect(),outer=shell.getBoundingClientRect();
  backGhost=back.cloneNode(true);backGhost.removeAttribute('id');backGhost.removeAttribute('hidden');backGhost.setAttribute('aria-hidden','true');backGhost.tabIndex=-1;
  Object.assign(backGhost.style,{position:'absolute',pointerEvents:'none',zIndex:'2',margin:'0',left:`${rect.left-outer.left}px`,top:`${rect.top-outer.top}px`,width:`${rect.width}px`,height:`${rect.height}px`});
  shell.append(backGhost);
  animate(backGhost,[{opacity:1,transform:'none',filter:'blur(0px)'},{opacity:0,transform:'translateY(-8px) scale(.96)',filter:'blur(4px)'}],{duration:280,easing:ease});
  backGhostTimer=win.setTimeout(()=>{backGhost?.remove();backGhost=null;backGhostTimer=null;},300);
 }
 const spotlight=event=>{
  if(reduced()||event.pointerType==='touch')return;const card=event.currentTarget===back?back:event.target.closest('.lobby-card');if(!card||card.disabled)return;
  const r=card.getBoundingClientRect();if(!r.width||!r.height)return;
  const x=Math.max(0,Math.min(r.width,event.clientX-r.left)),y=Math.max(0,Math.min(r.height,event.clientY-r.top));
  card.style.setProperty('--mx',`${x}px`);card.roperty('--my',`${y}px`);
  card.style.setProperty('--tilt-x',`${(0.5-y/r.height)*3}deg`);card.style.setProperty('--tilt-y',`${(x/r.width-0.5)*3}deg`);
 };
 // Track the edge light on every card in proximity, including disabled options.
 // Tilt stays on hover; the border highlight can follow the cursor between cards.
 const specular=event=>{
  if(reduced()||event.pointerType==='touch')return;
  for(const card of stage.children){
   const r=card.getBoundingClientRect();if(!r.width||!r.height)continue;
   const dx=event.clientX-(r.left+r.width/2),dy=event.clientY-(r.top+r.height/2);
   const distance=Math.hypot(Math.max(r.left-event.clientX,0,event.clientX-r.right),Math.max(r.top-event.clientY,0,event.clientY-r.bottom));
   card.style.setProperty('--shine-angle',`${Math.atan2(dx,-dy)*180/Math.PI}deg`);
   card.style.setProperty('--shine-opacity',String(.35+.65*Math.max(0,1-distance/250)));
   card.style.setProperty('--tilt-x',`${(0.5-Math.max(0,Math.min(r.height,event.clientY-r.top))/r.height)*3}deg`);
   card.style.setProperty('--tilt-y',`${(Math.max(0,Math.min(r.width,event.clientX-r.left))/r.width-0.5)*3}deg`);
  }
 };
 const resetSpecular=()=>{for(const card of stage.children)card.style.removeProperty('--shine-opacity');};
 root.addEventListener('pointermove',specular);root.addEventListener('pointerleave',resetSpecular);
 stage.addEventListener('pointermove',spotlight);back.addEventListener('pointermove',spotlight);
 function show(next, {backwards=false, source=null, fromBoard=false} = {}) {
  clearTransitions();const wasHidden=back.hidden, showBack=next!=='kinds';
  const previousBoard=fromBoard?snapshotBoard():null;
  const snapshot=previousBoard?null:snapshotStage(source);if(!showBack&&snapshot)animateBack(wasHidden,true);
  clear();counters.forEach(x=>x.counter.destroy());counters=[];screen=next;if(siteOnline)siteOnline.hidden=next!=='kinds';shell.classList.add('lobby-open');root.hidden=false;back.hidden=!showBack;
  const first=!stage.children.length;stage.className=`lobby-stage stage-${screen}${first?' stage-initial':''}`;stage.replaceChildren();
  if(showBack)animateBack(previousBoard?true:wasHidden,false);
  if(screen==='kinds'){
   for(const [key,label] of [['friendly','Товарищеские'],['rated','Ранговые']]){
    const button=document.createElement('button');button.type='button';button.className='kind-card lobby-card';button.dataset.kind=key;
    button.innerHTML=`<span class="demo-frame"><span class="demo-delta demo-black"></span><span class="demo-board" aria-hidden="true"></span><span class="demo-delta demo-white"></span></span><strong>${label}</strong>`;
    countFor(button,row=>row.kind===key);button.addEventListener('click',()=>{kind=key;show('modes',{source:button});});stage.append(button);
   }
   if(demoGames.length)startDemos();else void load();
  } else if(screen==='modes'){
   for(const [key,data] of Object.entries(info)){
    const button=document.createElement('button');button.type='button';button.className='choice-card lobby-card';button.dataset.mode=key;button.innerHTML=`<span class="choice-icon">${data.icon}</span><strong>${data.name}</strong>`;
    countFor(button,row=>row.kind===kind&&row.mode===key);button.addEventListener('click',()=>{mode=key;show('controls',{source:button});});stage.append(button);
   }
   const custom=document.createElement('button');custom.type='button';custom.className='choice-card lobby-card';custom.dataset.mode='custom';custom.innerHTML=`<span class="choice-icon">${icon('<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/>')}</span><strong>Кастом</strong>`;custom.addEventListener('click',()=>{show('custom',{source:custom});});stage.append(custom);
  } else if(screen==='custom'){
   const fischer=document.createElement('button');fischer.type='button';fischer.className='choice-card lobby-card';fischer.dataset.custom='fischer';
   fischer.innerHTML=`<span class="choice-icon">${icon('<text x="12" y="15.8" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui,sans-serif" font-size="11.2" font-weight="800" letter-spacing="-0.4">960</text><rect x="2" y="4.5" width="20" height="15" rx="2.5" stroke-width="1.5"/>')}</span><strong>Шахматы Фишера</strong><span class="lobby-online">10+0</span>`;
   const syncFischerTheme=frame=>{
    try{
     const src=win.getComputedStyle(document.documentElement),dst=frame?.contentDocument?.documentElement;
     if(!dst)return;
     for(const name of ['--bg','--ink','--surface','--surface-alt','--line','--control','--control-ink','--accent','--board-light','--board-dark','--clock-white','--clock-black']){
      const val=src.getPropertyValue(name);
      if(val)dst.style.setProperty(name,val.trim());
     }
    }catch{}
   };
   const ensureFischerFrame=()=>{
    let frame=document.getElementById('fischer-frame');
    if(!frame){
     frame=document.createElement('iframe');frame.id='fischer-frame';frame.src='/fischer';frame.title='Шахматы Фишера';
     Object.assign(frame.style,{position:'absolute',inset:'0',width:'100%',height:'100%',border:'0',zIndex:'3',background:'var(--bg)',display:'none'});
     frame.addEventListener('load',()=>syncFischerTheme(frame));
     shell.append(frame);
    }else{
     syncFischerTheme(frame);
    }
    return frame;
   };
   ensureFischerFrame();
   fischer.addEventListener('click',()=>{
    const frame=ensureFischerFrame();
    const outer=shell.getBoundingClientRect();
    const snapshot=snapshotStage(fischer);
    boardOrigin=snapshot&&snapshot.index>=0?{rect:snapshot.rects[snapshot.index]}:null;
    clear();stopPolling();root.hidden=true;
    frame.style.display='block';
    const ease='cubic-bezier(.22,1,.36,1)';
    if(!reduced()&&frame.animate&&snapshot&&snapshot.index>=0){
     const origin=snapshot.rects[snapshot.index];
     snapshot.cards.forEach((card,i)=>animate(card,i===snapshot.index?[{opacity:1,transform:'none',filter:'blur(0px)'},{opacity:0,transform:'scale(1.13)',filter:'blur(12px)'}]:[{opacity:1,transform:'none',filter:'blur(0px)'},{opacity:0,transform:'scale(.96)',filter:'blur(9px)'}],{duration:i===snapshot.index?390:300,easing:ease}));
     animate(frame,[{transform:rectTransform(outer,origin),opacity:0,filter:'blur(12px)'},{transform:'none',opacity:1,filter:'blur(0px)'}],{duration:620,delay:75,easing:ease});
    }
   });
   if(!win.__shahmatFischerListener){
    win.__shahmatFischerListener=true;
    win.addEventListener('message',event=>{
     if(event.origin!==win.location.origin||event.data?.type!=='shahmat-fischer-back')return;
     const frame=document.getElementById('fischer-frame');
     if(!frame||frame.style.display==='none')return;
     const ease='cubic-bezier(.22,1,.36,1)';
     const outer=shell.getBoundingClientRect();
     const origin=boardOrigin?.rect;
     show('custom');
     const card=stage.querySelector('[data-custom="fischer"]');
     if(!reduced()&&frame.animate){
      const anim=frame.animate([{transform:'none',opacity:1,filter:'blur(0px)'},{transform:origin?rectTransform(outer,origin):'scale(.75)',opacity:0,filter:'blur(12px)'}],{duration:420,easing:ease,fill:'forwards'});
      anim.onfinish=()=>{frame.style.display='none';anim.cancel();};
      if(card)animate(card,[{opacity:0,transform:'scale(1.13)',filter:'blur(12px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],{duration:390,easing:ease});
      if(!back.hidden)animate(back,[{opacity:0,transform:'translateY(10px) scale(.96)',filter:'blur(4px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],{duration:380,delay:120,easing:ease});
     }else{
      frame.style.display='none';
     }
    });
   }
   stage.append(fischer);
  } else {
   for(const control of controls[mode]){
    const button=document.createElement('button');button.type='button';button.className='choice-card time-card lobby-card';button.dataset.control=control;button.innerHTML=`<strong>${control}</strong>`;
    countFor(button,row=>row.kind===kind&&row.mode===mode&&row.control===control.replace(/\+0$/,''));
    button.addEventListener('click',()=>{if(onChoose({mode,kind,timeControl:control})){selectedTime=control;openBoard(button);}});stage.append(button);
   }
  }
  updateCounts();startPolling();if(previousBoard)animateBoardBack(previousBoard);else animateStage(snapshot,backwards,next);
 }
 function openBoard(source=null){if(root.hidden)return;clearTransitions();const snapshot=source?snapshotStage(source):null;boardOrigin=snapshot&&snapshot.index>=0?{rect:snapshot.rects[snapshot.index]}:null;clear();stopPolling();root.hidden=true;shell.classList.remove('lobby-open');animateBoardForward(snapshot);onOpenBoard?.();}
 function showControls(selection){if(selection && controls[selection.mode] && ['friendly','rated'].includes(selection.kind)){kind=selection.kind;mode=selection.mode;selectedTime=selection.timeControl;}if(mode)show('controls',{fromBoard:true});else show('kinds',{fromBoard:true});}
 back.addEventListener('click',()=>{if(screen==='custom')mode='custom';show(screen==='controls'||screen==='custom'?'modes':'kinds',{backwards:true});});
 const onResize=()=>clearTransitions();win.addEventListener('resize',onResize);
 const initialScreen=new URLSearchParams(win.location?.search||'').get('screen');
 show(initialScreen==='custom'?'custom':'kinds');
 if(initialScreen==='custom'&&!reduced()){
  let returnRect=null;
  try{const raw=win.sessionStorage?.getItem('shahmat.fischer.returnRect');if(raw){returnRect=JSON.parse(raw);win.sessionStorage.removeItem('shahmat.fischer.returnRect');}}catch{}
  const card=stage.querySelector('[data-custom="fischer"]');
  if(returnRect&&card?.animate){
   const ease='cubic-bezier(.22,1,.36,1)';
   animate(card,[{opacity:0,transform:'scale(1.13)',filter:'blur(12px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],{duration:390,easing:ease});
   if(!back.hidden)animate(back,[{opacity:0,transform:'translateY(10px) scale(.96)',filter:'blur(4px)'},{opacity:1,transform:'none',filter:'blur(0px)'}],{duration:380,delay:120,easing:ease});
  }
 }
 return {setSiteOnline(value){siteCounter?.set(value);siteOnline?.setAttribute('aria-label', Number.isSafeInteger(value) && value >= 0 ? `Онлайн на сайте: ${value}` : 'Онлайн на сайте: нет соединения');},activate(){active=true;startPolling();return load();},show,showControls,openBoard,setVisible(value){visible=value;if(visible&&!root.hidden){if(screen==='kinds'){void load();startDemos();}startPolling();}else{clearTransitions();clear();stopPolling();}},destroy(){siteCounter?.destroy();disposed=true;root.removeEventListener('pointermove',specular);root.removeEventListener('pointerleave',resetSpecular);win.removeEventListener('resize',onResize);clear();clearTransitions();stopPolling();counters.forEach(x=>x.counter.destroy());}};
}
