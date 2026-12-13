import {createLocalEngine} from './local-engine.js';
// Fast, approximate post-game review. Win expectation curve from Lichess:
// https://lichess.org/page/accuracy (not a calibrated personal win probability).
export const winExpectation = cp => 100 / (1 + Math.exp(-0.00368208 * Math.max(-4000,Math.min(4000,cp))));
export const moveAccuracy = loss => loss<=0?100:Math.max(0,Math.min(100,103.1668100711649 * Math.exp(-0.04354415386753951 * loss) - 3.166924740191411 + 1));
// Approximate categories from the bounded local search, not Chess.com classifications.
export function classifyMove(before,after,move) {
 // Evaluations are stored from White's perspective. Convert both positions to
 // the mover's perspective so Black's good moves are never judged backwards.
 const sign=move.color==='w'?1:-1;
 const beforeWin=sign===1?before.win:100-before.win;
 const afterWin=sign===1?after.win:100-after.win;
 const loss=Math.max(0,beforeWin-afterWin);
 const best=before.best===move.from+move.to+(move.promotion||'');
 // Lichess-style winning-chance loss thresholds: 5 / 10 / 15 percentage points.
 if(loss<5)return best?'best':'excellent';
 if(loss<10)return 'inaccuracy'; if(loss<15)return 'mistake'; return 'blunder';
}
export function summarizeReview(moves,positions) {
 const summary={w:{accuracy:null,counts:{}},b:{accuracy:null,counts:{}}}, samples={w:[],b:[]};
 const windowSize=Math.max(2,Math.min(8,Math.floor(moves.length/10)));
 const wins=positions.map(p=>Number.isFinite(p?.win)?p.win:null);
 const weightAt=i=>{const start=Math.max(0,i-windowSize+2), window=wins.slice(start,start+windowSize);if(window.length<windowSize||window.some(x=>x===null))return null;const mean=window.reduce((a,b)=>a+b,0)/window.length;return Math.max(.5,Math.min(12,Math.sqrt(window.reduce((sum,x)=>sum+(x-mean)**2,0)/window.length)));};
 moves.forEach((move,i)=>{const before=positions[i],after=positions[i+1];if(!Number.isFinite(before?.win)||!Number.isFinite(after?.win))return;
  const loss=move.color==='w'?before.win-after.win:after.win-before.win;
  const type=classifyMove(before,after,move);if(type)summary[move.color].counts[type]=(summary[move.color].counts[type]||0)+1;
  const weight=weightAt(i);if(weight!==null)samples[move.color].push({accuracy:moveAccuracy(loss),weight});
 });
 for(const color of ['w','b']){const rows=samples[color];if(!rows.length)continue;const weighted=rows.reduce((s,x)=>s+x.accuracy*x.weight,0)/rows.reduce((s,x)=>s+x.weight,0);const harmonic=rows.some(x=>x.accuracy<=0)?0:rows.length/rows.reduce((s,x)=>s+1/x.accuracy,0);summary[color].accuracy=(weighted+harmonic)/2;}
 return summary;
}
// Local, bounded analysis with the same small worker as bot play.
export function createReviewEngine({WorkerClass=globalThis.Worker,searchTimeout=15000}={}) {
 const engine=createLocalEngine({WorkerClass,searchTimeout});
 return {async evaluate(fen){const {best,cp}=await engine.search(fen,{ms:200,depth:12});return {best,cp,win:winExpectation(cp)}},destroy(){engine.destroy()}};
}
