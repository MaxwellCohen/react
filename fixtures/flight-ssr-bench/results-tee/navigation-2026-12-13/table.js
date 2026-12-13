'use strict';
const fs = require('fs');
const {parseArgs} = require('./scenarios-lib/common');
const {boot} = require('./scenarios-lib/boot');
const {serve, launchBrowser} = require('./scenarios-lib/browser');
(async () => {
  const grid = 'data-grid-server-cells', table = 'server-table-client-rows';
  const opts = parseArgs(['--size','full','--variants','before,merged,fixed','--only',table]);
  const ctx = await boot(opts, {client:true});
  const pages = {}, flights = {}, result = [];
  const server = await serve(pages,flights,ctx.dirs);
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await launchBrowser('chromium');
  const count = Number(process.argv[2] || 15);
  try {
    for (const s of ctx.scenarios) {
      const id = s.id, size = s.size;
      for (const w of ctx.workers) {
        const key = w.name + '/' + id;
        const r = await w.call('render',{id,size});
        const f = await w.call('flight',{id,size});
        if (r.problems.length || f.problems.length) throw Error(JSON.stringify([r.problems,f.problems]));
        pages[key] = r.html;
        flights[key] = id === grid ? f.flight.replace('R0-C0:0','T0-C0:0') : f.flight.replaceAll('"className":"row"','"className":"new"');
        if (flights[key] === f.flight) throw Error('Unchanged response for '+key);
      }
      for (let k=-1; k<count; k++) for (const i of [[0,1,2],[2,1,0],[1,2,0],[0,2,1],[2,0,1],[1,0,2]][(k+6)%6]) {
        const w=ctx.workers[i];
        const c = await browser.newContext();
        try {
          const page = await c.newPage();
          const errors = [];
          page.on('pageerror',e=>errors.push(String(e)));
          const cdp = await c.newCDPSession(page);
          await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
          await page.addInitScript(()=>window.__SCN_AFTER_PAINT=true);
          await page.goto(url+'/'+w.name+'/'+id+'/');
          await page.waitForFunction(()=>window.__hydrateEnd !== undefined);
          await cdp.send("Performance.enable"); const metric = async () => (await cdp.send("Performance.getMetrics")).metrics.find(m=>m.name==="ScriptDuration").value*1000; const startCPU=await metric(); const data = await page.evaluate(async ({path,grid})=>{
            const table = document.querySelector('table');
            const first = document.querySelector('tbody tr');
            const duration = await new Promise((resolve,reject)=>{
              const timer = setTimeout(()=>reject(Error('No commit')),15000);
              window.__committed = end=>{clearTimeout(timer);resolve(end-start)};
              const start=performance.now();
              window.__navigate(path);
            });
            return {duration, retained: table===document.querySelector('table'),
              changed: grid ? first.querySelector('td').textContent==='T0-C0:0' : document.querySelectorAll('tr.new').length===1000,
              errors:window.__recoverable||[]};
          },{path:'/'+w.name+'/rsc/'+id,grid:id===grid});
          if (!data.changed || !data.retained || errors.length || data.errors.length) throw Error(JSON.stringify({id,variant:w.name,errors,data}));
          if(k>=0) result.push({id,variant:w.name,k,ms:data.duration,cpu:(await metric())-startCPU});
        } finally {await c.close()}
      }
      console.log(id,'done');
      fs.writeFileSync(process.env.NAV_RESULT,JSON.stringify(result,null,2));
    }
  } finally {await browser.close();server.close();ctx.kill()}
})().catch(e=>{console.error(e);process.exit(1)});
