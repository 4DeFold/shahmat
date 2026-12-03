import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {Chess} from 'chess.js';
import {createLocalEngine,ENGINE_URL} from '../pages/local-engine.js';

class MockWorker {
  constructor(url){this.url=url;this.sent=[];MockWorker.last=this;}
  postMessage(value){this.sent.push(value)}
  terminate(){this.terminated=true}
  emit(data){this.onmessage({data})}
}
test('worker uses a small local file, validates responses, and supports cancellation',async()=>{
 const engine=createLocalEngine({WorkerClass:MockWorker,searchTimeout:1000}),w=MockWorker.last;
 assert.equal(w.url,ENGINE_URL);assert.ok(fs.statSync('public'+ENGINE_URL).size<30000);
 const result=engine.search(new Chess().fen(),{ms:1000,moves:['e2e4']});
 assert.deepEqual(w.sent[0].moves,['e2e4']); w.emit({cp:30,line:['e7e5']});assert.equal((await result).best,'e7e5');
 const mate=engine.search(new Chess().fen());w.emit({mate:-2,line:['e2e4']});assert.equal((await mate).cp,-4000);
 const broken=engine.search(new Chess().fen());w.emit({cp:1,line:['nope']});await assert.rejects(broken,/оценку или ход/);
 const pending=engine.search(new Chess().fen());engine.destroy();await assert.rejects(pending,/остановлен/);assert.equal(w.terminated,true);
});
test('vendored engine produces legal moves and finds forced mate',()=>{
 const self={postMessage(value){self.result=value}};
 const context=vm.createContext({self,WorkerGlobalScope:function(){},console,Date,Math,Uint8Array,Uint16Array,Uint32Array,Int8Array,Int16Array,Int32Array,Float64Array});
 vm.runInContext(fs.readFileSync('public'+ENGINE_URL,'utf8'),context,{timeout:3000});
 const positions=[new Chess(),new Chess('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1')];
 for(const chess of positions){self.onmessage({data:{fen:chess.fen(),ms:200,depth:12}});const best=self.result.line[0];assert.ok(chess.move({from:best.slice(0,2),to:best.slice(2,4),promotion:best[4]}));}
 assert.equal(positions[1].isCheckmate(),true);
});
