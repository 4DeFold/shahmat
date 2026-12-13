import {Chess} from 'chess.js';
import {createReviewGraph} from './review-graph.js';
import {createReviewEngine,summarizeReview,classifyMove} from './review-engine.js';
const categories=[['brilliant','💎','Блестящий'],['great','🌟','Отличный'],['best','🎯','Лучший'],['excellent','👍','Превосходный'],['good','✓','Хороший'],['book','📖','Теория'],['inaccuracy','⚠','Неточность'],['mistake','✕','Ошибка'],['miss','🔍','Упущение'],['blunder','💥','Зевок']];
const unavailable=new Set(['brilliant','great','book','miss']);
const highlighted=new Set(['best','inaccuracy','mistake','blunder']);
const iconPaths={best:['<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>'],inaccuracy:['<path d="M12 3 22 20H2L12 3Z"/><path d="M12 9v5m0 3v.1"/>'],mistake:['<path d="m6 6 12 12M18 6 6 18"/>'],blunder:['<path d="M12 2v5m0 10v5M2 12h5m10 0h5M4.9 4.9l3.5 3.5m7.2 7.2 3.5 3.5m0-14.2-3.5 3.5m-7.2 7.2-3.5 3.5"/><circle cx="12" cy="12" r="3"/>'],brilliant:['<path d="m12 2 8 10-8 10L4 12 12 2Z"/><path d="m12 2 0 20M4 12h16"/>'],great:['<path d="m12 2 3 6 7 .9-5 4.8 1.2 6.8-6.2-3.3-6.2 3.3L7 13.7 2 8.9 9 8l3-6Z"/>'],excellent:['<path d="m4 12 5 5L20 6"/>'],good:['<path d="m5 12 4 4L19 6"/>'],book:['<path d="M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1m0-14c2-2 5-2 9-1v14c-4-1-7-1-9 1V6Z"/>'],miss:['<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5M8 10.5h5m-2.5-2.5v5"/>']};
function markIcon(type,doc){const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.classList.add('review-mark-icon');svg.innerHTML=(iconPaths[type]||iconPaths.good).join('');return svg;}
const categoryByKey=new Map(categories.map(([key,icon,label])=>[key,{icon,label}]));
// Bounded in-memory cache: no game history is persisted or sent to a server.
const evaluationCache=new Map(),cacheLimit=512;
function remember(fen,value){if(!Number.isFinite(value?.win)||!Number.isFinite(value?.cp))return;evaluationCache.delete(fen);evaluationCache.set(fen,value);if(evaluationCache.size>cacheLimit)evaluationCache.delete(evaluationCache.keys().next().value)}

// A review is deliberately created only for a finished game, and is stopped
// whenever its view is hidden. Results are kept in memory for that review only.
export function createGameReview({document,frame,host,onSelect,createEngine=createReviewEngine}) {
 if(!frame||!host)return {start(){},clear(){},setIndex(){},syncHistory(){},refresh(){},setVisible(){},destroy(){}};
 const board=frame.querySelector('.board');const history=host.querySelector('#move-list');
 const bar=document.createElement('div');bar.className='review-bar';bar.hidden=true;bar.setAttribute('role','img');
 const white=document.createElement('span');white.className='review-bar-white';bar.append(white);frame.append(bar);
 const panel=document.createElement('section');panel.className='review-panel';panel.hidden=true;panel.setAttribute('aria-label','Анализ партии');const movesBlock=host.querySelector('.moves');if(movesBlock)movesBlock.insertAdjacentElement('afterend',panel);else host.append(panel);
 const graph=createReviewGraph({document,onSelect});panel.insertAdjacentElement('afterend',graph.element);
 let engine=null,run=0,game=null,index=0,visible=true,destroyed=false,working=false,leaveTimer=null;
 function cancelLeave(){if(leaveTimer!==null){clearTimeout(leaveTimer);leaveTimer=null;}bar.classList.remove('is-leaving');panel.classList.remove('is-leaving');bar.removeAttribute('aria-hidden');panel.removeAttribute('aria-hidden');}
 function stop(){run++;working=false;engine?.destroy();engine=null;}
 function removeBoardMark(){const mark=board?.querySelector('.review-board-mark');if(!mark)return;const cell=mark.parentElement;const label=cell.dataset.reviewBaseLabel;if(label!==undefined && cell.getAttribute('aria-label')?.endsWith(`, ${mark.dataset.label}`))cell.setAttribute('aria-label',label);delete cell.dataset.reviewBaseLabel;mark.remove();}
 function clearHistoryMarks(){if(!history)return;for(const badge of history.querySelectorAll('.review-move-mark')){const button=badge.parentElement;if(button.dataset.reviewBaseLabel!==undefined){button.setAttribute('aria-label',button.dataset.reviewBaseLabel);delete button.dataset.reviewBaseLabel;}badge.remove();}}
 function markInfo(i){if(!game||i<0||i>=game.moves.length||!game.positions[i]||!game.positions[i+1])return null;const key=classifyMove(game.positions[i],game.positions[i+1],game.moves[i]);return highlighted.has(key)?{key,...categoryByKey.get(key)}:null;}
 function updateHistoryMark(i){if(!history||!game)return;const button=history.querySelector(`[data-history-index="${i+1}"]`),info=markInfo(i);if(!button)return;const old=button.querySelector('.review-move-mark');if(!info){if(old){if(button.dataset.reviewBaseLabel!==undefined)button.setAttribute('aria-label',button.dataset.reviewBaseLabel);delete button.dataset.reviewBaseLabel;old.remove();}return;}
  if(old?.dataset.type===info.key)return;old?.remove();if(button.dataset.reviewBaseLabel===undefined)button.dataset.reviewBaseLabel=button.getAttribute('aria-label')||'';button.setAttribute('aria-label',`${button.dataset.reviewBaseLabel}, ${info.label}`);const badge=document.createElement('span');badge.className='review-move-mark';badge.dataset.type=info.key;badge.setAttribute('aria-hidden','true');badge.title=info.label;badge.append(markIcon(info.key,document));button.prepend(badge);
 }
 function syncHistory(){if(!game||!history||game.historyBound)return;const buttons=history.querySelectorAll('[data-history-index]');if(buttons.length!==game.moves.length)return;game.historyBound=true;game.moves.forEach((_,i)=>updateHistoryMark(i));}
 function updateBoardMark(){if(!board||!game)return;const info=markInfo(index-1),move=game.moves[index-1],cell=move&&board.querySelector(`[data-square="${move.to}"]`);const existing=board.querySelector('.review-board-mark');if(existing&&existing.parentElement===cell&&existing.dataset.type===info?.key){const label=cell.getAttribute('aria-label')||'';if(!label.endsWith(`, ${info.label}`)){cell.dataset.reviewBaseLabel=label;cell.setAttribute('aria-label',`${label}, ${info.label}`);}return;}removeBoardMark();if(!info||!cell)return;const badge=document.createElement('span');badge.className='review-board-mark';badge.dataset.type=info.key;badge.dataset.label=info.label;badge.title=info.label;badge.append(markIcon(info.key,document));badge.setAttribute('aria-hidden','true');cell.dataset.reviewBaseLabel=cell.getAttribute('aria-label')||'';cell.setAttribute('aria-label',`${cell.dataset.reviewBaseLabel}, ${info.label}`);cell.append(badge);}

 function paint(){
  if(!game)return;updateBoardMark(); const value=game.positions[index];bar.classList.toggle('is-pending',!value);
  bar.setAttribute('aria-label',value?`Оценка позиции: белые ${Math.round(value.win)}%, чёрные ${Math.round(100-value.win)}%`:'Оценка позиции ожидается');
  const pct=value?.win??50;white.style.height=`${pct}%`;bar.classList.toggle('is-flipped',game.flip);
  const completed=game.positions.filter(Boolean).length,done=completed===game.positions.length;
  const summary=summarizeReview(game.moves,game.positions);
  const analyzed=Object.values(summary.w.counts).reduce((a,b)=>a+b,0)+Object.values(summary.b.counts).reduce((a,b)=>a+b,0);
  if(done && !game.graphReady){game.graphReady=true;graph.setData(game.moves,game.positions)}
  graph.setIndex(index);panel.replaceChildren();
  const title=document.createElement('div');title.className='review-title';title.textContent=game.error?'Анализ недоступен':done?'Анализ партии':`Анализ ${completed}/${game.positions.length}`;panel.append(title);
  const note=document.createElement('div');note.className='review-note';note.textContent=done?'Быстрая локальная оценка':game.retrying?'Перезапуск движка…':'Локальный анализ';note.title='Приблизительная оценка: ограниченное время анализа. Некоторые категории пока не определяются.';panel.append(note);
  const selectedMove=game.moves[index-1],before=game.positions[index-1],after=game.positions[index];
  if(selectedMove){const detail=document.createElement('div');detail.className='review-move-detail';const verdict=markInfo(index-1),san=document.createElement('strong');san.textContent=`${index}. ${selectedMove.san}`;const result=document.createElement('span');result.className=verdict?`review-detail-${verdict.key}`:'review-detail-good';result.textContent=verdict?`${verdict.icon} ${verdict.label}`:'✓ Хороший';detail.append(san,result);if(before&&after){const evals=document.createElement('small');const score=v=>`${Math.round(v.win)}%`;evals.textContent=`Шансы ${selectedMove.color==='w'?'белых':'чёрных'}: ${score(selectedMove.color==='w'?before:{win:100-before.win})} → ${score(selectedMove.color==='w'?after:{win:100-after.win})}`;detail.append(evals);}if(before?.best){const best=document.createElement('small');best.textContent=`Лучший ход: ${before.best}`;detail.append(best);}panel.append(detail);}
  const accuracyLabel=document.createElement('div');accuracyLabel.className='review-accuracy-label';accuracyLabel.textContent='Точность';panel.append(accuracyLabel);
  const table=document.createElement('div');table.className='review-table';
  const names=typeof game.names==='function'?game.names():game.names;
  for(const color of ['w','b']) {const col=document.createElement('div');col.className='review-person';const data=names?.[color],name=document.createElement('strong');name.textContent=(typeof data==='string'?data:data?.name)|| (color==='w'?'Белые':'Чёрные');name.title=name.textContent;const rating=document.createElement('small');rating.className='review-rating';rating.textContent=typeof data==='object'?data?.rating||'':'';rating.hidden=!rating.textContent;const side=document.createElement('small');side.textContent=color==='w'?'Белые':'Чёрные';const accuracy=document.createElement('b');accuracy.className='review-accuracy';accuracy.setAttribute('aria-label','Точность');accuracy.textContent=!done||summary[color].accuracy==null?'—':`${Math.round(summary[color].accuracy)}%`;col.append(name,rating,side,accuracy);table.append(col)}
  panel.append(table);
  const rows=document.createElement('div');rows.className='review-rows';for(const [key,icon,label] of categories){const row=document.createElement('div');row.className=`review-row review-${key}`;const a=document.createElement('span');a.className='review-move-mark review-legend-mark';a.dataset.type=key;a.setAttribute('aria-hidden','true');a.append(markIcon(key,document));const labelEl=document.createElement('span');labelEl.textContent=label;if(unavailable.has(key))row.title='Эта категория пока не определяется';const left=document.createElement('b'),right=document.createElement('b');left.textContent=unavailable.has(key)||!analyzed?'—':String(summary.w.counts[key]||0);right.textContent=unavailable.has(key)||!analyzed?'—':String(summary.b.counts[key]||0);row.append(a,labelEl,left,right);rows.append(row)}panel.append(rows);
  if(game.error){const retry=document.createElement('button');retry.type='button';retry.textContent='Повторить';retry.addEventListener('click',()=>{game.error=false;paint();void work()});panel.append(retry)}
 }
 async function work(){if(!game||!visible||destroyed||working||game.error)return;const pending=game.positions.some(x=>!x);if(!pending)return;
  const token=++run;working=true;let failures=0;
  try{while(game&&visible&&token===run){
   let i=game.positions[index]?game.positions.findIndex(x=>!x):index;if(i<0)break;
   try{
    if(!engine)engine=createEngine();
    const position=await engine.evaluate(game.fens[i]);if(token!==run||!game)break;
    if(!Number.isFinite(position?.win)||position.win<0||position.win>100)throw Error('Некорректная оценка');
    failures=0;game.retrying=false;game.positions[i]=position;if(createEngine===createReviewEngine)remember(game.fens[i],position);
    // Fill repeated positions without starting a duplicate search.
    game.fens.forEach((fen,n)=>{if(fen===game.fens[i]&&!game.positions[n])game.positions[n]=position});
    game.historyBound=false;syncHistory();paint();
    await new Promise(resolve=>setTimeout(resolve,15));
   }catch(error){
    if(token!==run||!game||!visible)break;
    engine?.destroy();engine=null;
    if(++failures>1){game.error=true;game.retrying=false;paint();break}
    game.retrying=true;paint();await new Promise(resolve=>setTimeout(resolve,1000));
   }
  }}finally{if(token===run){engine?.destroy();engine=null;working=false}}
 }
 function start({moves,flip=false,names={}}){stop();cancelLeave();graph.clear();removeBoardMark();clearHistoryMarks();let replay=new Chess(),list=[];try{for(const san of moves||[])list.push(replay.move(typeof san==='string'?san:san.san));}catch{game=null;bar.hidden=panel.hidden=true;return;}
  const first=new Chess().fen(),fens=[first,...list.map(m=>m.after)],positions=fens.map(fen=>createEngine===createReviewEngine?evaluationCache.get(fen)||null:null);
  // Checkmate is an engine result; game results by resignation/time are not a board evaluation.
  if(replay.isCheckmate())positions[list.length]={win:replay.turn()==='w'?0:100,cp:replay.turn()==='w'?-4000:4000,best:null};
  else if(replay.isDraw())positions[list.length]={win:50,cp:0,best:null};
  game={moves:list,fens,positions,flip,names,error:false,retrying:false,historyBound:false,graphReady:false};index=list.length;bar.hidden=panel.hidden=false;syncHistory();paint();void work();
 }
 return {start,clear(){stop();graph.clear();removeBoardMark();clearHistoryMarks();game=null;cancelLeave();if(bar.hidden&&panel.hidden)return;bar.setAttribute('aria-hidden','true');panel.setAttribute('aria-hidden','true');const reduce=document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;if(reduce){bar.hidden=panel.hidden=true;cancelLeave();return;}bar.classList.add('is-leaving');panel.classList.add('is-leaving');leaveTimer=setTimeout(()=>{bar.hidden=panel.hidden=true;cancelLeave()},180)},setIndex(value){if(!game)return;index=Math.max(0,Math.min(game.moves.length,value));paint()},syncHistory,refresh(){if(game){syncHistory();paint()}},setVisible(value){visible=!!value;if(!visible)stop();else void work()},destroy(){destroyed=true;stop();graph.destroy();removeBoardMark();clearHistoryMarks();cancelLeave();bar.remove();panel.remove()}};
}
