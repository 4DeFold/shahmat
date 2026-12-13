import {isProfileImage,profileAvatarColor} from './profile-theme.js';
import {pieceSrcFor} from './piece-theme.js';
const ns='http://www.w3.org/2000/svg';
// Adjacent holdings form one clipped portrait; disjoint holdings get their
// own portrait instead of stretching a single image across unowned territory.
export function territoryComponents(rows,cells,columns){
 const land=new Map(cells.map(([column,row,country])=>[row*columns+column,{column,row,country}]));
 const owned=new Map();
 for(const item of rows||[]){const cell=land.get(item.cell_id);if(cell&&item.owner_id)owned.set(item.cell_id,{...cell,...item});}
 const result=[];
 for(const [id,start] of owned){
  if(!owned.has(id))continue;
  const group=[],queue=[id];owned.delete(id);
  while(queue.length){const current=queue.pop(),cell=land.get(current);group.push({...cell,id:current});
   for(const [col,row] of [[cell.column-1,cell.row],[cell.column+1,cell.row],[cell.column,cell.row-1],[cell.column,cell.row+1]]){
    if(col<0||col>=columns||row<0)continue;const next=row*columns+col,other=owned.get(next);
    if(other&&other.owner_id===start.owner_id){owned.delete(next);queue.push(next);}
   }
  }
  result.push({owner:start.owner_id,country:start.country,avatar:start.avatar,username:start.username,clan_name:start.clan_name,avatar_palette:start.avatar_palette,avatar_piece_set:start.avatar_piece_set,cells:group});
 }
 return result;
}
export function renderTerritory(map,rows,data){
 map.querySelectorAll('.world-ownership').forEach(el=>el.remove());
 const doc=map.ownerDocument;let i=0;
 const countries=new Map([...map.querySelectorAll('.world-country')].map(el=>[el.dataset.country,el]));
 for(const component of territoryComponents(rows,data.cells,data.columns)){
  const make=(tag,attrs={})=>{const el=doc.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));return el};
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;const gap=.8,fragments=new Map();
  for(const cell of component.cells){const x=cell.column*data.size,y=cell.row*data.size;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x+data.size);maxY=Math.max(maxY,y+data.size);if(!fragments.has(cell.country))fragments.set(cell.country,[]);fragments.get(cell.country).push({x,y});}
  // The fragments use the same image bounds, so the portrait continues
  // seamlessly across a country border while each country can still fade.
  for(const [code,cells] of fragments){const country=countries.get(code);if(!country)continue;
   const holder=make('g',{class:'world-ownership','pointer-events':'none'}),clipId=`world-owned-${i++}`,clip=make('clipPath',{id:clipId,clipPathUnits:'userSpaceOnUse'});
   for(const {x,y} of cells)clip.append(make('rect',{x:x+gap/2,y:y+gap/2,width:data.size-gap,height:data.size-gap,rx:(data.size-gap)*.06}));
   holder.append(clip);
   if(component.clan_name){
    const bg=make('rect',{x:minX,y:minY,width:maxX-minX,height:maxY-minY,fill:profileAvatarColor(component.avatar_palette),'clip-path':`url(#${clipId})`});
    const image=make('image',{x:minX,y:minY,width:maxX-minX,height:maxY-minY,preserveAspectRatio:'xMidYMid meet','clip-path':`url(#${clipId})`,href:pieceSrcFor(component.avatar_piece_set,'w','q')});holder.append(bg,image);
   }else{const image=make('image',{x:minX,y:minY,width:maxX-minX,height:maxY-minY,preserveAspectRatio:'xMidYMid slice','clip-path':`url(#${clipId})`,href:isProfileImage(component.avatar)?component.avatar:'/pieces/cburnett/wN.svg'});holder.append(image);}
   country.append(holder);
  }
 }
}
