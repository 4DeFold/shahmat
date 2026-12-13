import data from './world-map-data.js';

const ns='http://www.w3.org/2000/svg';
export function createWorldView(root) {
 const doc=root.ownerDocument, map=root.querySelector('.world-map');
 const modes=[...root.querySelectorAll('[data-world-mode]')];
 let mode='individual';
 const svg=(name,attributes={})=>{const node=doc.createElementNS(ns,name);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));return node;};
 const grid=svg('g',{'class':'world-grid'}),gap=.8, countries=new Map();
 map.setAttribute('viewBox',`0 0 ${data.columns*data.size} ${data.rows*data.size}`);
 map.style.setProperty('--map-ratio',`${data.columns} / ${data.rows}`);
 for(const [column,row,country] of data.cells){
  if(!countries.has(country)){const group=svg('g',{'class':'world-country','data-country':country});countries.set(country,group);grid.append(group);}
  const cell=svg('rect',{'class':'world-cell',x:column*data.size+gap/2,y:row*data.size+gap/2,width:data.size-gap,height:data.size-gap});
  cell.style.setProperty('--wave',`${Math.round((column+row)*4)}ms`);countries.get(country).append(cell);
 }
 map.append(grid);
 function onMode(event){const button=event.target.closest('button[data-world-mode]');if(!button||button.dataset.worldMode===mode)return;mode=button.dataset.worldMode;root.dataset.worldMode=mode;for(const item of modes)item.setAttribute('aria-pressed',String(item===button));root.classList.remove('world-switch');void root.offsetWidth;root.classList.add('world-switch');}
 root.addEventListener('click',onMode);
 return {show(){root.classList.remove('world-enter','world-switch');void root.offsetWidth;root.classList.add('world-enter');},hide(){root.classList.remove('world-enter','world-switch');},destroy(){root.removeEventListener('click',onMode);}};
}
