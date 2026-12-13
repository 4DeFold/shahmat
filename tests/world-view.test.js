import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {geoContains,geoNaturalEarth1} from 'd3-geo';
import {feature} from 'topojson-client';
import {createWorldView} from '../pages/world.js';
import geography from '../pages/world-map-data.js';
const html=await readFile('pages/world.html','utf8');

test('denser map uses only land tiles with a country assigned to each',async()=>{
 const topology=JSON.parse(await readFile('node_modules/world-atlas/countries-110m.json','utf8'));
 const land=feature(topology,topology.objects.land),projection=geoNaturalEarth1().fitExtent([[25,20],[1175,580]],{type:'Sphere'});
 assert.ok(geography.cells.length>=1800&&geography.cells.length<=2500);assert.ok(geography.size<13);
 assert.equal(Math.min(...geography.cells.map(c=>c[0])),0);assert.equal(Math.max(...geography.cells.map(c=>c[0])),geography.columns-1);
 assert.equal(Math.min(...geography.cells.map(c=>c[1])),0);assert.equal(Math.max(...geography.cells.map(c=>c[1])),geography.rows-1);
 const byPosition=new Map();
 for(const [column,row,country] of geography.cells){
  assert.ok(column>=0&&column<geography.columns&&row>=0&&row<geography.rows&&country);
  const key=`${column},${row}`;assert.ok(!byPosition.has(key));byPosition.set(key,country);
  const x=(column+geography.origin[0]+.5)*geography.size,y=(row+geography.origin[1]+.5)*geography.size,point=projection.invert([x,y]),projected=projection(point);
  assert.ok(Math.hypot(projected[0]-x,projected[1]-y)<.1,'not a mirrored projection');assert.ok(geoContains(land,point),'cell center is on land');
 }
 assert.equal(geography.borders,undefined);
});

test('map has no ocean cells, outlines or selection, and modes remain operable',()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),root=dom.window.document.querySelector('#page-world'),view=createWorldView(root),map=root.querySelector('.world-map');
 const cells=[...root.querySelectorAll('.world-cell')];assert.equal(cells.length,geography.cells.length);
 for(const cell of cells){assert.equal(cell.getAttribute('width'),cell.getAttribute('height'));assert.ok(Number(cell.getAttribute('width'))<geography.size);assert.equal(cell.hasAttribute('rx'),false)}
 assert.equal(map.querySelectorAll('path').length,0,'no borders or geographic outlines');
 const groups=[...map.querySelectorAll('.world-country')];assert.equal(groups.length,new Set(geography.cells.map(c=>String(c[2]))).size);
 const expected=new Map(geography.cells.map(([col,row,country])=>[`${col},${row}`,String(country)]));
 for(const cell of cells){const col=Math.floor(Number(cell.getAttribute('x'))/geography.size),row=Math.floor(Number(cell.getAttribute('y'))/geography.size);assert.equal(cell.parentElement.getAttribute('data-country'),expected.get(`${col},${row}`));}
 assert.ok(groups.every(group=>group.querySelectorAll('.world-cell').length>0));
 assert.equal(map.getAttribute('role'),'img');assert.equal(map.hasAttribute('tabindex'),false);
 cells[0].dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));assert.equal(root.querySelector('.is-selected'),null);assert.equal(map.hasAttribute('aria-activedescendant'),false);
 assert.equal(root.querySelector('[data-world-mode=individual]').getAttribute('aria-pressed'),'true');root.querySelector('[data-world-mode=clans]').click();assert.equal(root.querySelector('[data-world-mode=clans]').getAttribute('aria-pressed'),'true');assert.equal(root.querySelector('[data-world-mode=individual]').getAttribute('aria-pressed'),'false');
 view.show();assert.ok(root.classList.contains('world-enter'));view.hide();assert.ok(!root.classList.contains('world-enter'));view.destroy();dom.window.close();
});

test('world has a framed route, navigation icon motion and reduced motion support',async()=>{
 const [app,shell,css,vercel]=await Promise.all(['app.js','pages/app-shell.html','pages/world.css','vercel.json'].map(f=>readFile(f,'utf8')));
 assert.match(shell,/id="nav-world"[^>]*href="\/world"/);assert.match(app,/world: \(\) => import/);assert.ok(JSON.parse(vercel).rewrites.some(r=>r.source==='/world'&&r.destination==='/index.html'));assert.match(css,/\.world-frame\{[^}]*border:/);assert.match(css,/#nav-world:hover .sidebar-icon svg\{animation:world-globe-spin/);assert.match(css,/prefers-reduced-motion:no-preference/);assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);assert.match(css,/:has\(\.world-country:hover\)/);assert.match(css,/\.world-country:not\(:hover\)\{opacity:\.55\}/);
});
