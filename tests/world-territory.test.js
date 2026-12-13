import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {territoryComponents,renderTerritory} from '../pages/world-territory.js';
const data={columns:4,size:9,cells:[[0,0,'a'],[1,0,'a'],[3,0,'a'],[0,1,'a'],[1,1,'b']]};
const rows=[{cell_id:0,owner_id:'one',avatar:'data:image/png;base64,YQ=='},{cell_id:1,owner_id:'one',avatar:'data:image/png;base64,YQ=='},{cell_id:3,owner_id:'one'},{cell_id:4,owner_id:'two',avatar:'https://bad.example/x'},{cell_id:5,owner_id:'one'}];
test('portraits group adjacent cells of the same owner across countries',()=>{
 const parts=territoryComponents(rows,data.cells,data.columns);assert.deepEqual(parts.map(p=>p.cells.length).sort(),[1,1,3]);
 const dom=new JSDOM('<svg><g class="world-country" data-country="a"></g><g class="world-country" data-country="b"></g></svg>');const map=dom.window.document.querySelector('svg');
 renderTerritory(map,rows,data);assert.equal(map.querySelectorAll('.world-ownership').length,4);assert.equal(map.querySelectorAll('clipPath rect').length,5);
 assert.equal(map.querySelectorAll('image[href="/pieces/cburnett/wN.svg"]').length,2);
 const across=[...map.querySelectorAll('image')].filter(el=>el.getAttribute('href')==='data:image/png;base64,YQ==');assert.equal(across.length,2);assert.equal(across[0].getAttribute('width'),across[1].getAttribute('width'));
 renderTerritory(map,[],data);assert.equal(map.querySelectorAll('.world-ownership').length,0);dom.window.close();
});

test('clan territory paints the clan palette and queen rather than a player portrait',()=>{
 const dom=new JSDOM('<svg><g class="world-country" data-country="a"></g></svg>');const map=dom.window.document.querySelector('svg');
 renderTerritory(map,[{cell_id:0,owner_id:'clan',clan_name:'Clan',avatar_piece_set:'fantasy',avatar_palette:'forest'}],data);
 assert.equal(map.querySelector('.world-ownership image').getAttribute('href'),'/pieces/fantasy/wQ.svg');assert.equal(map.querySelector('.world-ownership > rect').getAttribute('fill'),'#769656');dom.window.close();
});
