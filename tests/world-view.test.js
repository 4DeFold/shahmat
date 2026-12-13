import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {geoContains,geoNaturalEarth1} from 'd3-geo';
import {feature} from 'topojson-client';
import {createWorldView} from '../pages/world.js';
import geography from '../pages/world-map-data.js';
const html=await readFile('pages/world.html','utf8');

test('map uses only land tiles with a country assigned to each',async()=>{
 const topology=JSON.parse(await readFile('node_modules/world-atlas/countries-110m.json','utf8'));
 const land=feature(topology,topology.objects.land),projection=geoNaturalEarth1().fitExtent([[25,20],[1175,580]],{type:'Sphere'});
 assert.ok(geography.cells.length>=1800&&geography.cells.length<=2500);assert.ok(geography.size<13);
 assert.equal(Math.min(...geography.cells.map(c=>c[0])),0);assert.equal(Math.max(...geography.cells.map(c=>c[0])),geography.columns-1);
 assert.equal(Math.min(...geography.cells.map(c=>c[1])),0);assert.equal(Math.max(...geography.cells.map(c=>c[1])),geography.rows-1);
 const byPosition=new Map();
 for(const [column,row,country] of geography.cells){
  assert.ok(column>=0&&column<geography.columns&&row>=0&&row<geography.rows&&country&&geography.names[country]);
  const key=`${column},${row}`;assert.ok(!byPosition.has(key));byPosition.set(key,country);
  const x=(column+geography.origin[0]+.5)*geography.size,y=(row+geography.origin[1]+.5)*geography.size,point=projection.invert([x,y]),projected=projection(point);
  assert.ok(Math.hypot(projected[0]-x,projected[1]-y)<.1);assert.ok(geoContains(land,point));
 }
 assert.equal(geography.borders,undefined);
});

test('gap hit areas select a country, zoom, select individual cells and return',()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),win=dom.window;win.matchMedia=()=>({matches:true});
 const root=win.document.querySelector('#page-world'),view=createWorldView(root),map=root.querySelector('.world-map');
 const cells=[...root.querySelectorAll('.world-cell')],hits=[...root.querySelectorAll('.world-hit')];assert.equal(cells.length,geography.cells.length);assert.equal(hits.length,cells.length);
 for(const cell of cells){assert.equal(cell.getAttribute('width'),cell.getAttribute('height'));const hit=cell.parentElement.querySelector('.world-hit');assert.equal(Number(hit.getAttribute('width')),geography.size);assert.ok(Number(hit.getAttribute('width'))>Number(cell.getAttribute('width')));assert.equal(cell.hasAttribute('rx'),false);}
 assert.equal(map.querySelectorAll('path').length,0);
 const groups=[...map.querySelectorAll('.world-country')];assert.equal(groups.length,new Set(geography.cells.map(c=>String(c[2]))).size);
 for(const [column,row,country] of geography.cells){const tile=map.querySelector(`[data-cell-id="${row*geography.columns+column}"]`);assert.equal(tile.closest('.world-country').dataset.country,country);}
 const original=map.getAttribute('viewBox'),kazakhstan=root.querySelector('[data-country="398"]'),hit=kazakhstan.querySelector('.world-hit');
 assert.equal(kazakhstan.getAttribute('tabindex'),'0');hit.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
 assert.equal(root.dataset.worldCountry,'398');assert.ok(kazakhstan.classList.contains('is-selected'));assert.ok(map.classList.contains('is-zoomed'));assert.notEqual(map.getAttribute('viewBox'),original);assert.equal(root.querySelector('.world-back').hidden,false);assert.equal(hit.getAttribute('role'),'button');assert.equal(hit.getAttribute('tabindex'),'0');
 hit.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));assert.equal(hit.getAttribute('aria-pressed'),'true');assert.equal(root.querySelectorAll('.world-tile.is-chosen').length,1);
 const next=kazakhstan.querySelectorAll('.world-hit')[1];next.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));assert.equal(hit.getAttribute('aria-pressed'),'false');assert.equal(next.getAttribute('aria-pressed'),'true');assert.equal(root.querySelectorAll('.world-tile.is-chosen').length,1);
 root.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(root.dataset.worldCountry,undefined);assert.equal(map.getAttribute('viewBox'),original);assert.equal(root.querySelector('.world-back').hidden,true);assert.equal(hit.getAttribute('tabindex'),'-1');assert.equal(kazakhstan.getAttribute('tabindex'),'0');
 root.querySelector('button[data-world-mode=clans]').click();assert.equal(root.querySelector('button[data-world-mode=clans]').getAttribute('aria-pressed'),'true');assert.equal(root.querySelector('button[data-world-mode=individual]').getAttribute('aria-pressed'),'false');
 view.show();view.hide();view.destroy();dom.window.close();
});

test('world has frame, sliding mode indicator, animated globe vectors and reduced motion',async()=>{
 const [app,shell,css,vercel]=await Promise.all(['app.js','pages/app-shell.html','pages/world.css','vercel.json'].map(f=>readFile(f,'utf8')));
 assert.match(shell,/id="nav-world"[^>]*href="\/world"/);assert.match(app,/world: \(\) => import/);assert.ok(JSON.parse(vercel).rewrites.some(r=>r.source==='/world'&&r.destination==='/index.html'));assert.match(css,/\.world-frame\{[^}]*border:/);assert.match(css,/#nav-world:hover .world-globe-meridians\{animation:world-globe-spin/);assert.match(css,/prefers-reduced-motion:no-preference/);assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);assert.match(css,/\.world-mode-indicator\.is-ready/);assert.match(css,/\.world-map\.is-zoomed \.world-country:not\(\.is-selected\)/);assert.match(css,/\.world-tile:not\(:has\(\.world-hit:hover\)\)/);
});
