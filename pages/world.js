import data from './world-map-data.js';
import {createWorldGame} from './world-game.js';
import {renderTerritory} from './world-territory.js';
import {createProfileCard} from './profile-card.js';

const ns='http://www.w3.org/2000/svg';
export function createWorldView(root,client=null,{onOpenProfile=()=>{},ownName=()=>null}={}) {
 const doc=root.ownerDocument,win=doc.defaultView,map=root.querySelector('.world-map');
 const modes=[...root.querySelectorAll('button[data-world-mode]')],indicator=root.querySelector('.world-mode-indicator'),back=root.querySelector('.world-back');
 const svg=(name,attributes={})=>{const node=doc.createElementNS(ns,name);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));return node;};
 const grid=svg('g',{'class':'world-grid'}),gap=.8,countries=new Map();
 const whole=[0,0,data.columns*data.size,data.rows*data.size];
 const profileCard=client?createProfileCard(root,client,onOpenProfile,{manual:true}):null;
 let owners=new Map(),holdTimer=null,gameView=null,flight=null;
 let mode='individual',selectedCountry=null,selectedTile=null,frame=null,indicatorFrame=null,destroyed=false,currentBox=whole.slice(),press=null,suppressPointerClick=false;
 map.setAttribute('viewBox',whole.join(' '));
 map.style.setProperty('--map-ratio',`${data.columns} / ${data.rows}`);
 for(const [column,row,country] of data.cells){
  if(!countries.has(country)){
   const name=data.names?.[country]||country,group=svg('g',{'class':'world-country','data-country':country,'data-no-press':'',role:'button',tabindex:'0','aria-label':name});
   countries.set(country,{group,name,tiles:[],minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity});grid.append(group);
  }
  const entry=countries.get(country),x=column*data.size,y=row*data.size,id=row*data.columns+column;
  const tile=svg('g',{'class':'world-tile','data-cell-id':id});
  const cell=svg('rect',{'class':'world-cell',x:x+gap/2,y:y+gap/2,width:data.size-gap,height:data.size-gap,rx:(data.size-gap)*.06,'aria-hidden':'true'});
  // A transparent full-size hit target bridges the visible gutters without
  // painting over them; adjacent countries still meet at the grid boundary.
  const hit=svg('rect',{'class':'world-hit',x,y,width:data.size,height:data.size,'data-no-press':'',tabindex:'-1','aria-label':`${entry.name}, ${row+1}, ${column+1}`});
  hit.dataset.worldLabel=hit.getAttribute('aria-label');
  cell.style.setProperty('--wave',`${Math.round((column+row)*4)}ms`);tile.append(cell,hit);entry.group.append(tile);entry.tiles.push({tile,hit});
  entry.minX=Math.min(entry.minX,x);entry.maxX=Math.max(entry.maxX,x+data.size);entry.minY=Math.min(entry.minY,y);entry.maxY=Math.max(entry.maxY,y+data.size);
 }
 map.append(grid);
 let territorySequence=0;
 async function refreshTerritory(){
  if(!client)return;const seq=++territorySequence;
  try{const {data:rows,error}=await client.rpc(mode==='clans'?'world_clan_territory':'world_territory').range(0,1999);if(!destroyed&&seq===territorySequence&&!error){
   owners=new Map((rows||[]).map(row=>[Number(row.cell_id),row]));
   for(const hit of map.querySelectorAll('.world-hit')){const owner=owners.get(Number(hit.closest('.world-tile').dataset.cellId));if(owner?.username&&mode==='individual')hit.dataset.profileName=owner.username;else delete hit.dataset.profileName;if(owner?.clan_name)hit.setAttribute('aria-label',`${countries.get(hit.closest('.world-country').dataset.country)?.name}, ${owner.clan_name}`);else hit.setAttribute('aria-label',hit.dataset.worldLabel);}
   renderTerritory(map,rows,data);
  }}catch{/* Keep the map usable when offline. */}
 }
 function setBox(box){currentBox=box;map.setAttribute('viewBox',box.join(' '));}
 function clearFlight(){
  if(frame!==null)win.cancelAnimationFrame(frame);frame=null;
  const flightFrame=root.querySelector('.world-frame'),wrap=root.querySelector('.world-game-board-wrap'),rail=root.querySelector('.world-game-rail'),header=root.querySelector('.world-header');
  flightFrame.style.removeProperty('clip-path');wrap.style.removeProperty('transform');wrap.style.removeProperty('transform-origin');wrap.style.removeProperty('opacity');
  for(const prop of ['opacity','left','top','width','height','max-height','transform','transform-origin'])map.style.removeProperty(prop);
  header.style.removeProperty('opacity');rail.style.removeProperty('clip-path');rail.style.removeProperty('opacity');
 }
 function animateBox(to,onProgress=()=>{}){
  if(frame!==null)win.cancelAnimationFrame(frame);frame=null;
  if(!win.requestAnimationFrame||win.matchMedia?.('(prefers-reduced-motion: reduce)').matches){setBox(to);onProgress(1);return;}
  const from=currentBox.slice(),start=win.performance.now(),duration=900;
  const tick=now=>{const t=Math.max(0,Math.min(1,(now-start)/duration)),ease=1-Math.pow(1-t,4);setBox(from.map((v,i)=>v+(to[i]-v)*ease));onProgress(ease);if(t<1&&!destroyed)frame=win.requestAnimationFrame(tick);else frame=null;};
  tick(start);
 }
 // Map and board move using uniform scales; the frame only clips their view.
 // At each progress value the board covers the very same square on the map.
 function drawFlight(state,progress){
  state.progress=progress;
  const {flightFrame,wrap,rail,header,from,fr,br,wr,sourceMap,sourceCell}=state,remaining=1-progress;
  const cellX=sourceCell.left+(br.left-sourceCell.left)*progress,cellY=sourceCell.top+(br.top-sourceCell.top)*progress;
  const size=sourceCell.width+(br.width-sourceCell.width)*progress;
  const mapScale=1+(br.width/sourceCell.width-1)*progress;
  const tx=cellX-sourceMap.left-(sourceCell.left-sourceMap.left)*mapScale;
  const ty=cellY-sourceMap.top-(sourceCell.top-sourceMap.top)*mapScale;
  Object.assign(map.style,{left:`${sourceMap.left-fr.left-flightFrame.clientLeft}px`,top:`${sourceMap.top-fr.top-flightFrame.clientTop}px`,width:`${sourceMap.width}px`,height:`${sourceMap.height}px`,maxHeight:'none',transformOrigin:'0 0',transform:`translate(${tx}px, ${ty}px) scale(${mapScale})`,opacity:String(remaining)});
  wrap.style.opacity=String(progress);wrap.style.transformOrigin=`0 ${br.top-wr.top}px`;
  wrap.style.transform=`translate(${cellX-br.left}px, ${cellY-br.top}px) scale(${size/br.width})`;
  const top=(from.top-fr.top)*remaining,right=(fr.right-from.right)*remaining,bottom=(fr.bottom-from.bottom)*remaining,left=(from.left-fr.left)*remaining;
  flightFrame.style.clipPath=`inset(${top}px ${right}px ${bottom}px ${left}px)`;
  header.style.opacity=String(remaining);rail.style.clipPath=`inset(0 0 0 ${remaining*100}%)`;rail.style.opacity=String(progress);
 }
 function runFlight(state,reverse,done=()=>{}){
  if(frame!==null)win.cancelAnimationFrame(frame);frame=null;
  if(!win.requestAnimationFrame||win.matchMedia?.('(prefers-reduced-motion: reduce)').matches){drawFlight(state,reverse?0:1);done();return;}
  const ease=t=>t*t*(3-2*t);let low=0,high=1;
  if(reverse)for(let i=0;i<24;i++){const mid=(low+high)/2;if(ease(mid)<state.progress)low=mid;else high=mid;}
  const initial=reverse?(low+high)/2:0,start=win.performance.now();
  const tick=now=>{const elapsed=(now-start)/900,t=reverse?Math.max(0,initial-elapsed):Math.min(1,elapsed);drawFlight(state,ease(t));if((reverse?t>0:t<1)&&!destroyed)frame=win.requestAnimationFrame(tick);else{frame=null;done();}};tick(start);
 }
 if(client)gameView=createWorldGame(root,client,{ownName,onChange:refreshTerritory,onEnter(tile,board,from,source){
  profileCard?.hide();root.classList.remove('world-enter');clearFlight();
  const flightFrame=root.querySelector('.world-frame'),wrap=root.querySelector('.world-game-board-wrap'),rail=root.querySelector('.world-game-rail'),header=root.querySelector('.world-header');
  const br=board.getBoundingClientRect(),wr=wrap.getBoundingClientRect(),fr=flightFrame.getBoundingClientRect(),sourceMap=source.map,sourceCell=source.cell;
  if(!sourceMap?.width||!sourceCell?.width||!br.width||!fr.width||!from.width){flight=null;map.style.opacity='0';return;}
  flight={flightFrame,wrap,rail,header,from,fr,br,wr,sourceMap,sourceCell,source:currentBox.slice(),progress:0};
  runFlight(flight,false,()=>{clearFlight();map.style.opacity='0';});
 },onLeave(finish){
  if(!flight){finish();return;}
  runFlight(flight,true,()=>{clearFlight();setBox(flight.source.slice());finish();});
 },onClose(){
  clearFlight();if(flight){setBox(flight.source.slice());flight=null;}
  if(selectedTile){selectedTile.classList.remove('is-chosen');selectedTile.querySelector('.world-hit').setAttribute('aria-pressed','false');selectedTile=null;}
 }});
 function countryBox(entry){
  const ratio=whole[2]/whole[3],width=Math.min(whole[2],Math.max((entry.maxX-entry.minX)*1.4,(entry.maxY-entry.minY)*ratio*1.4,whole[2]/8));
  const height=width/ratio,cx=(entry.minX+entry.maxX)/2,cy=(entry.minY+entry.maxY)/2;
  return [cx-width/2,cy-height/2,width,height];
 }
 function chooseCountry(country){
  if(selectedCountry===country||!countries.has(country))return;
  profileCard?.hide();if(selectedTile){selectedTile.classList.remove('is-chosen');selectedTile.querySelector('.world-hit').removeAttribute('aria-pressed');selectedTile=null;}
  selectedCountry=country;root.dataset.worldCountry=country;map.classList.add('is-zoomed');back.hidden=false;
  for(const [key,entry] of countries){const active=key===country;entry.group.classList.toggle('is-selected',active);entry.group.setAttribute('tabindex',active?'-1':'0');if(active)entry.group.removeAttribute('role');else entry.group.setAttribute('role','button');for(const {hit} of entry.tiles){hit.setAttribute('tabindex',active?'0':'-1');if(active)hit.setAttribute('role','button');else hit.removeAttribute('role');}}
  animateBox(countryBox(countries.get(country)));
 }
 function chooseTile(tile){
  if(!selectedCountry||tile.closest('.world-country')?.dataset.country!==selectedCountry)return;
  if(selectedTile){selectedTile.classList.remove('is-chosen');selectedTile.querySelector('.world-hit').setAttribute('aria-pressed','false');}
  selectedTile=tile;tile.classList.add('is-chosen');tile.querySelector('.world-hit').setAttribute('aria-pressed','true');
  if(gameView)gameView.open(tile,{occupied:owners.has(Number(tile.dataset.cellId)),mode});
 }
 function resetCountry({focus=false,animate=true}={}){
  if(!selectedCountry)return;
  gameView?.close(true);
  const previous=countries.get(selectedCountry);selectedCountry=null;delete root.dataset.worldCountry;map.classList.remove('is-zoomed');back.hidden=true;
  if(selectedTile){selectedTile.classList.remove('is-chosen');selectedTile.querySelector('.world-hit').removeAttribute('aria-pressed');selectedTile=null;}
  for(const entry of countries.values()){entry.group.classList.remove('is-selected');entry.group.setAttribute('tabindex','0');entry.group.setAttribute('role','button');for(const {hit} of entry.tiles){hit.setAttribute('tabindex','-1');hit.removeAttribute('role');hit.removeAttribute('aria-pressed');}}
  if(animate)animateBox(whole);else{if(frame!==null)win.cancelAnimationFrame(frame);frame=null;setBox(whole.slice());}
  if(focus)previous.group.focus({preventScroll:true});
 }
 function positionIndicator(){
  const active=modes.find(button=>button.dataset.worldMode===mode);if(!active?.offsetWidth||!active.offsetHeight)return;
  const first=!indicator.classList.contains('is-ready');indicator.style.width=`${active.offsetWidth}px`;indicator.style.height=`${active.offsetHeight}px`;indicator.style.transform=`translate(${active.offsetLeft}px, ${active.offsetTop}px)`;if(first)void indicator.offsetWidth;indicator.classList.add('is-ready');
 }
 function scheduleIndicator(){if(!win.requestAnimationFrame){positionIndicator();return;}if(indicatorFrame!==null)win.cancelAnimationFrame(indicatorFrame);indicatorFrame=win.requestAnimationFrame(()=>{indicatorFrame=null;if(!destroyed)positionIndicator();});}
 function selectHit(hit){
  const group=hit.closest('.world-country');if(selectedCountry!==group.dataset.country)chooseCountry(group.dataset.country);else chooseTile(hit.closest('.world-tile'));
 }
 // A physical trackpad click can move a few pixels while it is held down.
 // Retain its original cell until release instead of relying on the browser's
 // click target, which may become the common SVG ancestor after that movement.
 function onPointerDown(event){
  const hit=event.target.closest?.('.world-hit');
  if(!hit||!map.contains(hit)||event.button!==0||!event.isPrimary)return;
  press={id:event.pointerId,hit,x:event.clientX,y:event.clientY,long:false};
  if(event.pointerType==='touch'&&hit.dataset.profileName){holdTimer=win.setTimeout(()=>{holdTimer=null;if(press?.id===event.pointerId){press.long=true;void profileCard?.show(hit,true);}},500);}
  hit.setPointerCapture?.(event.pointerId);
 }
 function onPointerUp(event){
  if(!press||press.id!==event.pointerId)return;
  const start=press;press=null;if(holdTimer!==null){win.clearTimeout(holdTimer);holdTimer=null;}
  suppressPointerClick=true;
  win.setTimeout(()=>{suppressPointerClick=false;},0);
  if(start.long||Math.hypot(event.clientX-start.x,event.clientY-start.y)>20)return;
  selectHit(start.hit);
 }
 function onPointerMove(event){if(press?.id===event.pointerId&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>10&&holdTimer!==null){win.clearTimeout(holdTimer);holdTimer=null;}}
 function onPointerCancel(event){if(press?.id===event.pointerId){press=null;if(holdTimer!==null){win.clearTimeout(holdTimer);holdTimer=null;}}}
 function onPointerOver(event){const hit=event.target.closest?.('.world-hit');if(hit?.dataset.profileName&&event.pointerType!=='touch'&&!gameView?.isActive()&&!hit.contains(event.relatedTarget))void profileCard?.show(hit);}
 function onPointerOut(event){const hit=event.target.closest?.('.world-hit');if(hit?.dataset.profileName&&!hit.contains(event.relatedTarget))profileCard?.later();}
 function onFocus(event){const hit=event.target.closest?.('.world-hit');if(hit?.dataset.profileName&&!gameView?.isActive())void profileCard?.show(hit);}
 function onClick(event){
  if(suppressPointerClick&&event.detail!==0){event.preventDefault();return;}
  const button=event.target.closest('button[data-world-mode]');
  if(button){if(button.dataset.worldMode===mode)return;gameView?.close(true);profileCard?.hide();mode=button.dataset.worldMode;owners=new Map();renderTerritory(map,[],data);for(const hit of map.querySelectorAll('.world-hit')){delete hit.dataset.profileName;hit.setAttribute('aria-label',hit.dataset.worldLabel);}root.dataset.worldMode=mode;void refreshTerritory();for(const item of modes)item.setAttribute('aria-pressed',String(item===button));scheduleIndicator();return;}
  if(event.target.closest('.world-back, .world-game-back')){if(!gameView?.close())resetCountry({focus:true});return;}
  const hit=event.target.closest('.world-hit');if(!hit||!map.contains(hit))return;
  selectHit(hit);
 }
 function onKey(event){
  if(event.key==='Escape'&&selectedCountry){event.preventDefault();if(!gameView?.close())resetCountry({focus:true});return;}
  if(event.key!=='Enter'&&event.key!==' ')return;
  const target=event.target,group=target.closest?.('.world-country');if(!group||!map.contains(group))return;
  if(!selectedCountry&&target===group){event.preventDefault();chooseCountry(group.dataset.country);countries.get(selectedCountry)?.tiles[0]?.hit.focus({preventScroll:true});}
  else if(selectedCountry&&target===group){event.preventDefault();chooseCountry(group.dataset.country);countries.get(selectedCountry)?.tiles[0]?.hit.focus({preventScroll:true});}
  else if(selectedCountry&&target.classList.contains('world-hit')){event.preventDefault();chooseTile(target.closest('.world-tile'));}
 }
 map.addEventListener('pointerdown',onPointerDown);map.addEventListener('pointerup',onPointerUp);map.addEventListener('pointermove',onPointerMove);map.addEventListener('pointerover',onPointerOver);map.addEventListener('pointerout',onPointerOut);map.addEventListener('focusin',onFocus);map.addEventListener('pointercancel',onPointerCancel);root.addEventListener('click',onClick);root.addEventListener('keydown',onKey);win.addEventListener('resize',scheduleIndicator);
 doc.fonts?.ready.then(()=>{if(!destroyed)scheduleIndicator();});
 return {show(){void refreshTerritory();root.classList.remove('world-enter');void root.offsetWidth;root.classList.add('world-enter');scheduleIndicator();},hide(){profileCard?.hide();root.classList.remove('world-enter');resetCountry({animate:false});},destroy(){destroyed=true;if(holdTimer!==null)win.clearTimeout(holdTimer);profileCard?.destroy();gameView?.destroy();if(frame!==null)win.cancelAnimationFrame(frame);if(indicatorFrame!==null)win.cancelAnimationFrame(indicatorFrame);map.removeEventListener('pointerdown',onPointerDown);map.removeEventListener('pointerup',onPointerUp);map.removeEventListener('pointermove',onPointerMove);map.removeEventListener('pointerover',onPointerOver);map.removeEventListener('pointerout',onPointerOut);map.removeEventListener('focusin',onFocus);map.removeEventListener('pointercancel',onPointerCancel);root.removeEventListener('click',onClick);root.removeEventListener('keydown',onKey);win.removeEventListener('resize',scheduleIndicator);}};
}
