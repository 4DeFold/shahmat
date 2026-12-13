import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createWorldView} from '../pages/world.js';
import geography from '../pages/world-map-data.js';
const html=await readFile('pages/world.html','utf8');

test('world map has 800 square tiles, geographic borders and mode controls',()=>{
 const dom=new JSDOM(html,{pretendToBeVisual:true}),doc=dom.window.document,root=doc.querySelector('#page-world'),view=createWorldView(root),map=root.querySelector('.world-map');
 assert.equal(root.querySelectorAll('.world-cell').length,800);assert.ok(root.querySelectorAll('.world-cell.is-land').length>100);
 for(const cell of root.querySelectorAll('.world-cell')){assert.equal(cell.getAttribute('width'),cell.getAttribute('height'));assert.equal(cell.hasAttribute('rx'),false)}
 assert.ok(root.querySelector('.world-coast').getAttribute('d').length>1000);assert.ok(root.querySelector('.world-borders').getAttribute('d').length>1000);assert.ok(geography.land.every(i=>i>=0&&i<800));
 assert.equal(root.querySelector('[data-world-mode=individual]').getAttribute('aria-pressed'),'true');root.querySelector('[data-world-mode=clans]').click();assert.equal(root.querySelector('[data-world-mode=clans]').getAttribute('aria-pressed'),'true');assert.equal(root.querySelector('[data-world-mode=individual]').getAttribute('aria-pressed'),'false');
 const square=root.querySelector('[data-cell="14"]');square.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));assert.ok(square.classList.contains('is-selected'));assert.equal(map.getAttribute('aria-activedescendant'),'world-cell-14');
 map.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));assert.equal(map.getAttribute('aria-activedescendant'),'world-cell-54');assert.equal(root.querySelectorAll('.is-selected').length,1);
 view.show();assert.ok(root.classList.contains('world-enter'));view.hide();assert.ok(!root.classList.contains('world-enter'));view.destroy();dom.window.close();
});

test('world has a direct route, navigation item, and reduced motion support',async()=>{
 const [app,shell,css,vercel]=await Promise.all(['app.js','pages/app-shell.html','pages/world.css','vercel.json'].map(f=>readFile(f,'utf8')));
 assert.match(shell,/id="nav-world"[^>]*href="\/world"/);assert.match(app,/world: \(\) => import/);assert.ok(JSON.parse(vercel).rewrites.some(r=>r.source==='/world'&&r.destination==='/index.html'));assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});
