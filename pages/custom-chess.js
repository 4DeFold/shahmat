import {Chess} from 'chess.js';

const files='abcdefgh';
const squares=Array.from({length:64},(_,i)=>`${files[i%8]}${8-Math.floor(i/8)}`);
const other=color=>color==='w'?'b':'w';

// Local bughouse: pieces captured on one board belong to the opposite-colour
// partner on the other. Each board retains its own legal position and clocks.
export class LocalBughouse {
 constructor(){this.boards=[new Chess(),new Chess()];this.pockets=[{w:[],b:[]},{w:[],b:[]}];this.promoted=[new Set(),new Set()];this.history=[];this.result=null;}
 legalDrops(index,type){
  const game=this.boards[index],color=game.turn();
  if(this.result||!this.pockets[index][color].includes(type))return [];
  return squares.filter(square=>{
   if(game.get(square)||(type==='p'&&('18'.includes(square[1]))))return false;
   const test=new Chess(game.fen());return test.put({type,color},square)&&!test.isCheck();
  });
 }
 _finish(index){
  const game=this.boards[index],color=game.turn();
  const canDrop=[...new Set(this.pockets[index][color])].some(type=>this.legalDrops(index,type).length);
  if(!game.moves().length&&!canDrop){this.result=game.isCheck()?{winner:this.team(index,other(color)),reason:'Мат'}:{winner:null,reason:'Пат'};}
 }
 team(index,color){return index===0?(color==='w'?0:1):(color==='b'?0:1);}
 move(index,move){
  if(this.result)return false;
  const game=this.boards[index],color=game.turn(),promoted=this.promoted[index];let played;
  try{played=game.move(move);}catch{return false;}
  if(played.captured){
   const capturedSquare=played.isEnPassant()?`${played.to[0]}${played.from[1]}`:played.to;
   const type=promoted.has(capturedSquare)?'p':played.captured;
   promoted.delete(capturedSquare);this.pockets[1-index][other(color)].push(type);
  }
  const wasPromoted=promoted.delete(played.from);if(wasPromoted||played.promotion)promoted.add(played.to);
  this._finish(index);const text=!this.result&&played.san.endsWith('#')?played.san.slice(0,-1)+'+':played.san;this.history.push({board:index,text,color});return true;
 }
 drop(index,type,square){
  if(!this.legalDrops(index,type).includes(square))return false;
  const game=this.boards[index],color=game.turn(),pocket=this.pockets[index][color];
  game.put({type,color},square);pocket.splice(pocket.indexOf(type),1);
  // Dropping is a move: preserve castling rights, clear en passant and switch turn.
  const fen=game.fen().split(' ');fen[1]=other(color);fen[3]='-';fen[4]='0';if(color==='b')fen[5]=String(Number(fen[5])+1);
  this.boards[index]=new Chess(fen.join(' '));this._finish(index);const suffix=this.result?.reason==='Мат'?'#':this.boards[index].isCheck()?'+':'';this.history.push({board:index,text:`${type.toUpperCase()}@${square}${suffix}`,color});return true;
 }
}
