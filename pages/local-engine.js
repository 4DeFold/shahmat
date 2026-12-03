// Rafflesia 0.3.0, MIT: public/engines/rafflesia-LICENSE.txt.
// The worker is local, versioned, and shared by bot play and game review.
export const ENGINE_URL = '/engines/rafflesia-398a4c0.js';
export function createLocalEngine({WorkerClass=globalThis.Worker, searchTimeout=15000}={}) {
  if (!WorkerClass) throw new Error('Движок недоступен в этом браузере.');
  const worker=new WorkerClass(ENGINE_URL);
  let stopped=false, pending=null;
  function fail(error) {
    if(stopped) return;
    stopped=true; worker.terminate();
    if(pending) { clearTimeout(pending.timer); const job=pending; pending=null; job.reject(error); }
  }
  worker.onerror=()=>fail(new Error('Не удалось запустить движок.'));
  worker.onmessageerror=()=>fail(new Error('Ошибка связи с движком.'));
  worker.onmessage=({data})=>{
    if(!pending) return;
    const job=pending; pending=null; clearTimeout(job.timer);
    if(!data || !Array.isArray(data.line) || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(data.line[0]||'') || (!Number.isFinite(data.cp) && !Number.isFinite(data.mate))) {
      job.reject(new Error('Движок не вернул оценку или ход.')); return;
    }
    const cp=Number.isFinite(data.cp)?data.cp:data.mate>0?4000:data.mate<0?-4000:0;
    job.resolve({best:data.line[0],cp});
  };
  return {
    search(fen,{ms=1000,depth=60,moves=[]}={}) {
      if(stopped) return Promise.reject(new Error('Движок остановлен.'));
      if(pending) return Promise.reject(new Error('Движок занят.'));
      if(typeof fen!=='string' || /[\r\n]/.test(fen) || !Array.isArray(moves)) return Promise.reject(new Error('Некорректная позиция.'));
      return new Promise((resolve,reject)=>{
        pending={resolve,reject,timer:setTimeout(()=>fail(new Error('Движок не ответил вовремя.')),searchTimeout)};
        try { worker.postMessage({fen,ms,depth,moves}); } catch { fail(new Error('Ошибка связи с движком.')); }
      });
    },
    destroy(){fail(new Error('Движок остановлен.'));},
  };
}
