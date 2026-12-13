import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {territoryComponents,renderTerritory} from '../pages/world-territory.js';
const data={columns:4,size:9,cells:[[0,0,'a'],[1,0,'a'],[3,0,'a'],[0,1,'a'],[1,1,'b']]};
const rows=[{cell_id:0,owner_id:'one',avatar:'data:image/png;base64,YQ=='},{cell_id:1,owner_id:'one',avatar:'data:image/png;base64,YQ=='},{cell_id:3,owner_id:'one'},{cell_id:4,owner_id:'two',avatar:'https://bad.example/x'},{cell_id:5,owner_id:'one'}];
test('portraits group only adjacent cells of the same owner and country',()=>{
 const parts=territoryComponents(rows,data.cells,data.columns);assert.deepEqual(parts.map(p=>p.cells.length).sort(),[1,1,1,2]);
 const dom=new JSDOM('<svg><g class="world-country" data-country="a"></g><g class="world-country" data-country="b"></g></svg>');const map=dom.window.document.querySelector('svg');
 renderTerritory(map,rows,data);assert.equal(map.querySelectorAll('.world-ownership').length,4);assert.equal(map.querySelectorAll('clipPath rect').length,5);
 assert.equal(map.querySelectorAll('image[href="/pieces/cburnett/wN.svg"]').length,3);
 renderTerritory(map,[],data);assert.equal(map.querySelectorAll('.world-ownership').length,0);dom.window.close();
});
