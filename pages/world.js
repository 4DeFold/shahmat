import data from './world-map-data.js';

const ns='http://www.w3.org/2000/svg';
export function createWorldView(root) {
 const doc=root.ownerDocument, map=root.querySelector('.world-map');
 const modes=[...root.querySelectorAll('[data-world-mode]')];
 const land=new Set(data.land),cells=[],fragment=doc.createDocumentFragment();
 let selected=-1, mode='individual';
 const svg=(name,attributes={})=>{const node=doc.createElementNS(ns,name);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));return node;};
 const grid=svg('g',{'class':'world-grid'});
 for(let row=0;row<data.rows;row++){
  const rowGroup=svg('g',{'role':'row','aria-rowindex':row+1});grid.append(rowGroup);
  for(let column=0;column<data.columns;column++){
  const index=row*data.columns+column;
  const cell=svg('rect',{'class':`world-cell${land.has(index)?' is-land':''}`,x:column*data.size,y:row*data.size,width:data.size,height:data.size,role:'gridcell','aria-colindex':column+1,'aria-selected':'false','aria-label':`Клетка ${row+1}, ${column+1}`,id:`world-cell-${index}`,'data-cell':index});
  cell.style.setProperty('--wave',`${Math.round((column+row)*10)}ms`);cells.push(cell);rowGroup.append(cell);
 }}
 fragment.append(grid,svg('path',{'class':'world-coast','d':data.coast,'aria-hidden':'true'}),svg('path',{'class':'world-borders','d':data.borders,'aria-hidden':'true'}));map.append(fragment);
 function select(index){if(index<0||index>=cells.length)return;if(selected>=0){cells[selected].classList.remove('is-selected');cells[selected].setAttribute('aria-selected','false');}selected=index;cells[index].classList.add('is-selected');cells[index].setAttribute('aria-selected','true');map.setAttribute('aria-activedescendant',cells[index].id);}
 function onClick(event){const cell=event.target.closest?.('[data-cell]');if(cell&&map.contains(cell)){select(Number(cell.dataset.cell));map.focus({preventScroll:true});}}
 function onKey(event){const current=selected<0?0:selected;let index=current;switch(event.key){case 'ArrowRight':index=current%data.columns===data.columns-1?current:current+1;break;case 'ArrowLeft':index=current%data.columns===0?current:current-1;break;case 'ArrowDown':index=Math.min(current+data.columns,cells.length-1);break;case 'ArrowUp':index=Math.max(current-data.columns,0);break;case 'Enter':case ' ':break;default:return;}event.preventDefault();select(index);}
 function onMode(event){const button=event.target.closest('[data-world-mode]');if(!button||button.dataset.worldMode===mode)return;mode=button.dataset.worldMode;root.dataset.worldMode=mode;for(const item of modes)item.setAttribute('aria-pressed',String(item===button));root.classList.remove('world-switch');void root.offsetWidth;root.classList.add('world-switch');}
 map.addEventListener('click',onClick);map.addEventListener('keydown',onKey);root.addEventListener('click',onMode);
 return {show(){root.classList.remove('world-enter','world-switch');void root.offsetWidth;root.classList.add('world-enter');},hide(){root.classList.remove('world-enter','world-switch');},destroy(){map.removeEventListener('click',onClick);map.removeEventListener('keydown',onKey);root.removeEventListener('click',onMode);}};
}
