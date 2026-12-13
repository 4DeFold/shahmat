import {Chess} from 'chess.js';
import {setBoardPiece} from './board-pieces.js';
import {createGameSound} from './game-sound.js';
import {LocalBughouse} from './custom-chess.js';
import {STANDARD_FFA} from './vendor/quadchess/rules/freeForAll.ts';
import {CLASSIC_SEATING} from './vendor/quadchess/rules/types.ts';
import {createGame,applyMove,legalDestinations,timeout as quadTimeout,resign as quadResign,agreeDraw as quadDraw,playersInCheck} from './vendor/quadchess/engine/gameState.ts';
import {isPlayable,toIndex} from './vendor/quadchess/engine/coordinates.ts';

const labels={ultra:'Ультра пуля',daily:'Дневная',bughouse:'Шведские шахматы',four:'4 игрока'};
const colours={red:'Красные',blue:'Синие',yellow:'Жёлтые',green:'Зелёные',w:'Белые',b:'Чёрные'};
const files='abcdefgh', roles=['q','r','b','n'];
export const quadProfile={...STANDARD_FFA,seating:CLASSIC_SEATING,deadPieceCaptureValue:'zero',promotionZone:'eighthRank',promotionChoice:'alwaysQueen',promotionPieces:['Q']};
const timeText=ms=>{const sec=Math.max(0,Math.ceil(ms/1000)),h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;return h?`${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`:`${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;};

export function createCustomGame(document,{onBack}={}){
 const win=document.defaultView,shell=document.getElementById('member-game'),root=document.createElement('section');root.className='custom-game';root.hidden=true;root.setAttribute('aria-label','Кастомная партия');shell.append(root);
 let mode=null,game=null,clocks=null,started=false,finished=null,selected=null,pending=null,lastTime=0,timer=null,history=[],lastMove=null;
 const sound=createGameSound(win);
 // A local session is saved per mode. No game or rating is sent to a server.
 const storageKey=id=>`shahmat.custom.local.v1.${id}`;
 function save(){
  if(!mode||!game)return;
  try{win.localStorage.setItem(storageKey(mode),JSON.stringify({version:1,mode,started,finished,clocks,lastTime,history,quad:mode==='four'?game:null}));}catch{/* Storage may be unavailable. */}
 }
 function restore(id){
  try{
   const data=JSON.parse(win.localStorage.getItem(storageKey(id))||'null');
   if(!data||data.version!==1||data.mode!==id||!Array.isArray(data.history)||!data.clocks||!Number.isFinite(data.lastTime))return false;
   if(id==='four'){
    if(!Array.isArray(data.quad?.board)||data.quad.board.length!==196||!Array.isArray(data.quad.active))return false;
    game=data.quad;history=game.history;
   }else if(id==='bughouse'){
    game=new LocalBughouse();
    for(const entry of data.history){const drop=/^([PNBRQ])@([a-h][1-8])/.exec(entry.text);if(!(drop?game.drop(entry.board,drop[1].toLowerCase(),drop[2]):game.move(entry.board,entry.text)))throw Error('Invalid saved game');}
    history=game.history;
   }else{game=new Chess();for(const entry of data.history)game.move(entry.text);history=data.history;}
   clocks=data.clocks;started=!!data.started;finished=typeof data.finished==='string'?data.finished:null;lastTime=data.lastTime;return true;
  }catch{if(id==='four')game=createGame(quadProfile);else if(id==='bughouse')game=new LocalBughouse();else game=new Chess();history=[];return false;}
 }

 function tick(){
  if(!started||finished)return;
  const now=Date.now(),elapsed=Math.max(0,now-lastTime);lastTime=now;
  if(mode==='four'){
   let remaining=elapsed,changed=false;
   while(!game.result){const turn=game.toMove,available=clocks[turn];if(remaining<available){clocks[turn]-=remaining;break;}remaining-=available;clocks[turn]=0;const out=quadTimeout(game,quadProfile,turn);if(!out.ok)break;game=out.state;history=game.history;selected=null;changed=true;}
   if(game.result)finishPosition();if(changed)render();
  }else if(mode==='bughouse'){
   const active=game.boards.map((board,index)=>({index,color:board.turn(),remaining:clocks[index][board.turn()]}));
   const first=Math.min(...active.map(clock=>clock.remaining));
   for(const clock of active)clocks[clock.index][clock.color]=Math.max(0,clock.remaining-Math.min(elapsed,first));
   if(elapsed>=first){const expired=active.filter(clock=>clock.remaining===first),winners=new Set(expired.map(clock=>game.team(clock.index,other(clock.color))));finished=winners.size>1?'Ничья по времени':`Команда ${[...winners][0]+1} · победа по времени`;}
  }else{const turn=game.turn();clocks[turn]=Math.max(0,clocks[turn]-elapsed);if(!clocks[turn]){const winner=other(turn),pieces=game.board().flat().filter(p=>p&&p.color===winner&&p.type!=='k');finished=pieces.length&&!game.isInsufficientMaterial()?`${colours[winner]} · победа по времени`:'Ничья · нет материала для мата';}}
  root.querySelectorAll('[data-clock]').forEach(el=>{const [board,color]=el.dataset.clock.split(':');el.textContent=timeText(mode==='four'?clocks[color]:mode==='bughouse'?clocks[Number(board)][color]:clocks[color]);});
  if(finished)render();
 }
 function other(color){return color==='w'?'b':'w';}
 function begin(id,resume=true){
  mode=id;started=false;finished=null;selected=null;pending=null;history=[];lastMove=null;lastTime=Date.now();
  if(id==='four'){game=createGame(quadProfile);clocks=Object.fromEntries(['red','blue','yellow','green'].map(c=>[c,1800000]));}
  else if(id==='bughouse'){game=new LocalBughouse();clocks=[{w:1800000,b:1800000},{w:1800000,b:1800000}];}
  else {game=new Chess();const ms=id==='ultra'?15000:86400000;clocks={w:ms,b:ms};}
  const restored=resume&&restore(id);
  try{
   if(restored&&started&&!finished)tick();
   root.hidden=false;render();
  }catch(error){
   // A stale or damaged browser save must never make the mode impossible to open.
   root.hidden=true;root.replaceChildren();
   if(restored){try{win.localStorage.removeItem(storageKey(id));}catch{}return begin(id,false);}
   throw error;
  }
  if(timer)win.clearInterval(timer);timer=win.setInterval(tick,200);
 }
 function finishPosition(){
  if(mode==='bughouse'&&game.result)finished=game.result.winner===null?`Ничья · ${game.result.reason}`:`Команда ${game.result.winner+1} · победа · ${game.result.reason}`;
  else if(mode==='four'&&game.result)finished=game.result.kind==='draw'?`Ничья${game.result.winners.length?' · '+game.result.winners.map(x=>colours[x]).join(', '):''}`:`${game.result.winners.map(x=>colours[x]).join(', ')} · победа по очкам`;
  else if(mode!=='bughouse'&&mode!=='four'){
   if(game.isCheckmate())finished=`${colours[other(game.turn())]} · победа · мат`;
   else if(game.isStalemate())finished='Ничья · пат';
   else if(game.isThreefoldRepetition())finished='Ничья · троекратное повторение';
   else if(game.isInsufficientMaterial())finished='Ничья · недостаточно материала';
   else if(game.isDraw())finished='Ничья · правило 50 ходов';
  }
 }
 function chooseSquare(index,square){
  if(!started||finished||(pending&&pending.index===index))return;tick();if(finished)return;sound.prime();
  if(mode==='four')return chooseQuad(square);
  const board=mode==='bughouse'?game.boards[index]:game, piece=board.get(square),turn=board.turn();
  if(selected&&selected.index===index){
   if(selected.drop){if(game.drop(index,selected.drop,square)){lastMove={index,to:square};selected=null;history=game.history;finishPosition();sound.play({});render();return;}}
   else {
    const moves=board.moves({square:selected.square,verbose:true}).filter(m=>m.to===square);
    if(moves.length){if(moves.some(m=>m.promotion)){if(pending)return;pending={index,from:selected.square,to:square,color:turn};render();return;}return move(index,{from:selected.square,to:square});}
   }
  }
  selected=piece?.color===turn?{index,square}:null;render();
 }
 function move(index,request){
  tick();if(finished)return;const from=request.from,to=request.to;let ok=false;
  if(mode==='bughouse'){ok=game.move(index,request);history=game.history;}
  else{try{const played=game.move(request);history.push({board:0,text:played.san,color:played.color});ok=true;}catch{}}
  if(ok){lastMove={index,from,to};selected=null;if(pending?.index===index)pending=null;finishPosition();sound.play({to});}render();if(ok)animateMove(index,from,to);
 }
 function animateMove(index,from,to){
  if(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const boards=root.querySelectorAll('.custom-board, .custom-quad'),board=boards[index];if(!board)return;
  const source=typeof from==='string'?board.querySelector(`[data-square="${from}"]`):board.querySelector(`[data-coord="${from.r},${from.c}"]`);
  const target=typeof to==='string'?board.querySelector(`[data-square="${to}"]`):board.querySelector(`[data-coord="${to.r},${to.c}"]`);
  const img=target?.querySelector('.piece');if(!source||!img?.animate)return;
  const a=source.getBoundingClientRect(),b=target.getBoundingClientRect();img.animate([{translate:`${a.left-b.left}px ${a.top-b.top}px`},{translate:'0 0'}],{duration:250,easing:'cubic-bezier(.22,1,.36,1)'});
 }
 function chooseQuad(square){
  const {r,c}=square,part=game.board[toIndex(r,c)];
  if(selected?.quad){
   const legal=legalDestinations(game,quadProfile,selected.quad).find(m=>m.to.r===r&&m.to.c===c);
   if(legal){const from=selected.quad;const out=applyMove(game,quadProfile,{from,to:square,promotion:legal.promotion});if(out.ok){game=out.state;history=game.history;lastMove={from,to:square};selected=null;finishPosition();sound.play({});render();animateMove(0,from,square);return;}}
  }
  selected=part&&!part.dead&&part.owner===game.toMove?{quad:square}:null;render();
 }
 function addClock(parent,index,color,active){const el=document.createElement('div');el.className='custom-clock'+(active&&started&&!finished?' is-running':'');const label=document.createElement('span');label.textContent=colours[color]+(mode==='bughouse'?` · ${game.team(index,color)+1}`:'');const value=document.createElement('strong');value.dataset.clock=`${index}:${color}`;value.textContent=timeText(mode==='four'?clocks[color]:mode==='bughouse'?clocks[index][color]:clocks[color]);el.append(label,value);parent.append(el);}
 function createBoard(index){
  const board=mode==='bughouse'?game.boards[index]:game,box=document.createElement('section');box.className='custom-board-box';
  const head=document.createElement('div');head.className='custom-board-head';if(mode==='bughouse'){const title=document.createElement('strong');title.textContent=`Доска ${index+1} · ход: ${colours[board.turn()]}${board.isCheck()?' · шах':''}`;head.append(title);}addClock(head,index,'b',board.turn()==='b');box.append(head);
  if(mode==='bughouse')box.append(pocket(index,'b'));
  const grid=document.createElement('div');grid.className='board custom-board';grid.setAttribute('role','group');grid.setAttribute('aria-label',mode==='bughouse'?`Доска ${index+1}`:'Шахматная доска');
  let legal=[];if(selected?.index===index){if(selected.drop)legal=game.legalDrops(index,selected.drop);else legal=board.moves({square:selected.square,verbose:true}).map(m=>m.to);}
  for(let r=8;r>=1;r--)for(let c=0;c<8;c++){
   const square=`${files[c]}${r}`,button=document.createElement('button'),piece=board.get(square);button.type='button';button.className=`square ${(r+c)%2?'dark':'light'}`;button.dataset.square=square;
   button.setAttribute('aria-label',`${square}${piece?` ${colours[piece.color]} ${piece.type.toUpperCase()}`:''}`);if(piece?.type==='k'&&piece.color===board.turn()&&board.isCheck())button.classList.add('check');if(selected?.index===index&&selected.square===square)button.classList.add('selected');if(legal.includes(square))button.classList.add('possible');if(lastMove?.index===index&&(lastMove.from===square||lastMove.to===square))button.classList.add('last-move');
   if(piece){const image=document.createElement('img');image.className='piece';image.alt='';setBoardPiece(image,piece.color,piece.type);button.append(image);}
   button.addEventListener('click',()=>chooseSquare(index,square));grid.append(button);
  }
  box.append(grid);if(mode==='bughouse')box.append(pocket(index,'w'));const foot=document.createElement('div');foot.className='custom-board-head';addClock(foot,index,'w',board.turn()==='w');box.append(foot);return box;
 }
 function pocket(index,color){const wrap=document.createElement('div');wrap.className='custom-pocket';for(const type of [...new Set(game.pockets[index][color])]){const b=document.createElement('button'),img=document.createElement('img'),n=document.createElement('span');b.type='button';b.className='custom-pocket-piece';if(selected?.index===index&&selected.drop===type)b.classList.add('is-selected');b.disabled=!started||!!finished||game.boards[index].turn()!==color;img.alt='';setBoardPiece(img,color,type);n.textContent=String(game.pockets[index][color].filter(x=>x===type).length);b.setAttribute('aria-label',`${colours[color]} ${type.toUpperCase()} · ${n.textContent}`);b.append(img,n);b.addEventListener('click',()=>{if(pending?.index===index)return;selected={index,drop:type};render();});wrap.append(b);}return wrap;}
 function createQuad(){
  const board=document.createElement('div');board.className='custom-quad';board.setAttribute('role','group');board.setAttribute('aria-label','Шахматная доска для четырёх игроков');
  const destinations=selected?.quad?legalDestinations(game,quadProfile,selected.quad):[],checked=playersInCheck(game,quadProfile);
  for(let r=0;r<14;r++)for(let c=0;c<14;c++){
   if(!isPlayable(r,c)){const gap=document.createElement('span');gap.className='custom-gap';board.append(gap);continue;}
   const button=document.createElement('button'),piece=game.board[toIndex(r,c)];button.type='button';button.className=`square ${(r+c)%2?'dark':'light'}`;button.dataset.coord=`${r},${c}`;button.setAttribute('aria-label',`${String.fromCharCode(97+c)}${14-r}${piece?` ${colours[piece.owner]} ${piece.type}`:''}`);
   if(piece?.type==='K'&&checked.includes(piece.owner))button.classList.add('check');if(selected?.quad?.r===r&&selected.quad.c===c)button.classList.add('selected');if(destinations.some(m=>m.to.r===r&&m.to.c===c))button.classList.add('possible');if(lastMove&&(lastMove.from?.r===r&&lastMove.from?.c===c||lastMove.to?.r===r&&lastMove.to?.c===c))button.classList.add('last-move');
   if(piece){const img=document.createElement('img'),marker=document.createElement('span');img.className=`piece quad-piece quad-${piece.owner}${piece.dead?' is-dead':''}`;img.alt='';marker.className=`quad-owner owner-${piece.owner}${piece.dead?' is-dead':''}`;marker.setAttribute('aria-hidden','true');setBoardPiece(img,'w',piece.type);button.append(img,marker);}button.addEventListener('click',()=>chooseSquare(0,{r,c}));board.append(button);
  }return board;
 }
 function render(){
  if(root.hidden)return;root.replaceChildren();const area=document.createElement('div'),rail=document.createElement('aside');area.className='custom-area';rail.className='custom-rail';
  const boards=document.createElement('div');boards.className=`custom-boards${mode==='bughouse'?' is-dual':''}`;
  if(mode==='four')boards.append(createQuad());else for(let i=0;i<(mode==='bughouse'?2:1);i++)boards.append(createBoard(i));area.append(boards);
  const heading=document.createElement('h2');heading.textContent=labels[mode];const type=document.createElement('p');type.className='custom-local';type.textContent='На одном устройстве · без рейтинга · партия хранится в этом браузере';rail.append(heading,type);
  const rules=document.createElement('details');rules.className='custom-rules';const rulesTitle=document.createElement('summary');rulesTitle.textContent='Правила и время';const rulesText=document.createElement('p');rulesText.textContent=mode==='four'?'Каждый за себя, по 30 минут. Пешка превращается в ферзя на восьмой линии. Очки: пешка 1, конь 3, слон и ладья 5, ферзь 9; мат, пат и последний оставшийся игрок — по 20. После выбывания трёх побеждает игрок с наибольшим числом очков. Выбывшие фигуры не ходят и не дают очков.':mode==='bughouse'?'Две команды: белые первой доски с чёрными второй, и наоборот. На каждой доске по 30 минут на игрока. Взятая фигура передаётся в запас партнёра; выставление вместо хода. Пешку нельзя ставить на первую и последнюю горизонтали. Мат, сдача или время на любой доске завершают матч; пат — ничья.':mode==='daily'?'По 24 часа общего времени на игрока, без добавления. Часы продолжают идти после закрытия страницы; партия хранится только в этом браузере.':'По 15 секунд на игрока, без добавления. Стандартные шахматные правила.';rules.append(rulesTitle,rulesText);rail.append(rules);
  if(mode==='four'){const list=document.createElement('div');list.className='custom-scores';for(const color of ['red','blue','yellow','green']){const row=document.createElement('div');row.className=`custom-score score-${color}`;addClock(row,0,color,game.toMove===color);const pts=document.createElement('b');pts.textContent=`${game.scores[color]} ·`;row.prepend(pts);if(!game.active.includes(color))row.classList.add('is-out');list.append(row);}rail.append(list);}
  const status=document.createElement('p');status.className='custom-status';status.setAttribute('role','status');status.textContent=finished||(!started?'Готово к игре':mode==='four'?`Ход: ${colours[game.toMove]}`:mode==='bughouse'?'Две доски':'Ход: '+colours[game.turn()]);rail.append(status);
  if(pending&&!finished){const prompt=document.createElement('div');prompt.className='custom-promotion';const title=document.createElement('strong');title.textContent=mode==='bughouse'?`Превращение пешки · доска ${pending.index+1}`:'Превращение пешки';prompt.append(title);for(const role of roles){const b=document.createElement('button'),img=document.createElement('img');b.type='button';b.setAttribute('aria-label',({q:'Ферзь',r:'Ладья',b:'Слон',n:'Конь'})[role]);img.alt='';setBoardPiece(img,pending.color,role);b.append(img);b.addEventListener('click',()=>move(pending.index,{from:pending.from,to:pending.to,promotion:role}));prompt.append(b);}rail.append(prompt);}
  const action=document.createElement('button');action.type='button';action.className='new-game';action.textContent=started?'Новая партия':'Начать';action.addEventListener('click',()=>{if(started){begin(mode,false);return;}started=true;lastTime=Date.now();render();});rail.append(action);
  if(started&&!finished){
   const options=mode==='four'?game.active.map(color=>({color,label:colours[color]})):mode==='bughouse'?[0,1].flatMap(index=>['w','b'].map(color=>({index,color,label:`Доска ${index+1} · ${colours[color]} · команда ${game.team(index,color)+1}`}))):['w','b'].map(color=>({color,label:colours[color]}));
   const controls=document.createElement('details');controls.className='custom-actions';const summary=document.createElement('summary');summary.textContent='Завершить партию';controls.append(summary);
   for(const option of options){const resign=document.createElement('button');resign.type='button';resign.className='custom-resign';resign.textContent=`Сдаться: ${option.label}`;resign.addEventListener('click',()=>{tick();if(finished)return;if(mode==='four'){const out=quadResign(game,quadProfile,option.color);if(out.ok){game=out.state;history=game.history;}finishPosition();}else if(mode==='bughouse')finished=`Команда ${game.team(option.index,other(option.color))+1} · победа · сдача`;else finished=`${colours[other(option.color)]} · победа · сдача`;selected=null;pending=null;render();});controls.append(resign);}
   const draw=document.createElement('button');draw.type='button';draw.className='custom-draw';draw.textContent=mode==='four'?'Ничья · все согласны':'Ничья · обе стороны согласны';draw.addEventListener('click',()=>{tick();if(finished)return;if(mode==='four'){const out=quadDraw(game,quadProfile);if(out.ok)game=out.state;}finished='Ничья · по соглашению';selected=null;pending=null;render();});controls.append(draw);rail.append(controls);
  }
  const back=document.createElement('button');back.type='button';back.className='lobby-change';back.textContent='← Назад';back.addEventListener('click',()=>{close();onBack?.();});rail.append(back);
  const moves=document.createElement('div');moves.className='custom-history';const title=document.createElement('strong');title.textContent=`ХОДЫ ${String(history.length).padStart(2,'0')}`;moves.append(title);const list=document.createElement('ol');for(const entry of history){const li=document.createElement('li');li.textContent=`${mode==='bughouse'?`${entry.board+1} · `:mode==='four'?`${colours[entry.color]} · `:''}${mode==='four'&&entry.kind==='resign'?'сдача':mode==='four'&&entry.kind==='timeout'?'время истекло':entry.text}`;list.append(li);}moves.append(list);rail.append(moves);root.append(area,rail);save();
 }
 function close(){tick();save();if(timer)win.clearInterval(timer);timer=null;root.hidden=true;root.replaceChildren();started=false;selected=null;pending=null;shell.classList.remove('custom-open');}
 return {open:begin,close,destroy(){close();root.remove();sound.destroy();}};
}
