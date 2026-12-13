import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {geoContains,geoNaturalEarth1} from 'd3-geo';
import {feature} from 'topojson-client';
import {createWorldView} from '../pages/world.js';
import geography from '../pages/world-map-data.js';
const html=await readFile('pages/world.html','utf8');

test('land-only map uses dense square tiles and borders only between different countries',async()=>{
 const topology=JSON.parse(await readFile('node_modules/world-atlas/countries-110m.json','utf8'));
 const land=feature(topology,topology.objects.land),projection=geoNaturalEarth1().fitExtent([[25,20],[1175,580]],{type:'Sphere'});
 assert.ok(geography.cells.length>800&&geography.cells.length<=1000);
 assert.equal(Math.min(...geography.cells.map(c=>c[0])),0);assert.equal(Math.max(...geography.cells.map(c=>c[0])),geography.columns-1);
 assert.equal(Math.min(...geography.cells.map(c=>c[1])),0);assert.equal(Math.max(...geography.cells.map(c=>c[1])),geography.rows-1);
 const byPosition=new Map();
 for(const [column,row,country] of geography.cells){
  assert.ok(column>=0&&column<geography.columns&&row>=0&&row<geography.rows&&country);
  const key=`${column},${row}`;assert.ok(!byPosition.has(key));byPosition.set(key,country);
  const x=(column+geography.origin[0]+.5)*geography.size,y=(row+geography.origin[1]+.5)*geography.size,point=projection.invert([x,y]),projected=projection(point);
  assert.ok(Math.hypot(projected[0]-x,projected[1]-y)<.1,'not a mirrored projection');assert.ok(geoContains(land,point),'cell center is on land');
 }
 let expected='';
 for(const [col,row,country] of geography.cells){const right=byPosition.get(`${col+1},${row}`),down=byPosition.get(`${col},${row+1}`);if(right&&right!==country)expected+=`M${(col+1)*geography.size},${row*geography.size}v${geography.size}`;if(down&&down!==country)expected+=`M${col*geography.size},${(row+1)*geography.size}h${geography.size}`;}
 assert.ok(expected.length>100);assert.equal(geography.borders,expected);
});

test('map has no ocean cells, outlines or selection, and modes remain operable',()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),root=dom.window.document.querySelector('#page-world'),view=createWorldView(root),map=root.querySelector('.world-map');
 const cells=[...root.querySelectorAll('.world-cell')];assert.equal(cells.length,geography.cells.length);
 for(const cell of cells){assert.equal(cell.getAttribute('width'),cell.getAttribute('height'));assert.ok(Number(cell.getAttribute('width'))<geography.size);assert.equal(cell.hasAttribute('rx'),false)}
 assert.equal(root.querySelector('.world-coast'),null);assert.equal(root.querySelector('.world-borders'),null);assert.equal(root.querySelector('.world-country-borders').getAttribute('d'),geography.borders);
 assert.equal(map.getAttribute('role'),'img');assert.equal(map.hasAttribute('tabindex'),false);
 cells[0].dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));assert.equal(root.querySelector('.is-selected'),null);assert.equal(map.hasAttribute('aria-activedescendant'),false);
 assert.equal(root.querySelector('[data-world-mode=individual]').getAttribute('aria-pressed'),'true');root.querySelector('[data-world-mode=clans]').click();assert.equal(root.querySelector('[data-world-mode=clans]').getAttribute('aria-pressed'),'true');assert.equal(root.querySelector('[data-world-mode=individual]').getAttribute('aria-pressed'),'false');
 view.show();assert.ok(root.classList.contains('world-enter'));view.hide();assert.ok(!root.classList.contains('world-enter'));view.destroy();dom.window.close();
});

test('world has a framed route, navigation icon motion and reduced motion support',async()=>{
 const [app,shell,css,vercel]=await Promise.all(['app.js','pages/app-shell.html','pages/world.css','vercel.json'].map(f=>readFile(f,'utf8')));
 assert.match(shell,/id="nav-world"[^>]*href="\/world"/);assert.match(app,/world: \(\) => import/);assert.ok(JSON.parse(vercel).rewrites.some(r=>r.source==='/world'&&r.destination==='/index.html'));assert.match(css,/\.world-frame\{[^}]*border:/);assert.match(css,/#nav-world:hover .sidebar-icon svg\{animation:world-globe-spin/);assert.match(css,/prefers-reduced-motion:no-preference/);assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});
