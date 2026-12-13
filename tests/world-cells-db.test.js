import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import map from '../pages/world-map-data.js';

test('world cells migration seeds the exact stable map and only permits authenticated reads',async()=>{
 const db=await PGlite.create();try{
  await db.exec('create role anon; create role authenticated;');
  await db.exec(await readFile('supabase/migrations/20261213114340_world_cells.sql','utf8'));
  const {rows}=await db.query('select id,grid_column,grid_row,country_code from public.world_cells order by id');
  const expected=map.cells.map(([grid_column,grid_row,country_code])=>({id:grid_row*map.columns+grid_column,grid_column,grid_row,country_code})).sort((a,b)=>a.id-b.id);
  assert.deepEqual(rows,expected);
  await db.exec('set role authenticated');assert.equal((await db.query('select count(*)::integer n from public.world_cells')).rows[0].n,1981);
  await assert.rejects(db.exec("insert into public.world_cells(grid_row,grid_column,country_code) values(60,100,'x')"));
  await db.exec('reset role;set role anon');await assert.rejects(db.query('select * from public.world_cells'));
 }finally{await db.close()}
});
