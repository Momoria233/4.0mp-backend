const http = require('node:http');
const os = require('node:os');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const sql = readFileSync(path.join(__dirname, 'snapshot.sql'), 'utf8');
const files = new Map([
  ['/', ['index.html','text/html']],
  ['/app.js', ['app.js','text/javascript']],
  ['/style.css', ['style.css','text/css']],
  ['/logo.svg', ['logo.svg','image/svg+xml']]
]);

function cpuTimes() {
  return os.cpus().reduce((sum, { times }) => {
    sum.idle += times.idle;
    sum.total += Object.values(times).reduce((a,b)=>a+b,0);
    return sum;
  }, { idle:0, total:0 });
}

function monitor(db, eventId, demo) {
  let previous = cpuTimes(), inFlight, last, checks=0, failures=0;
  const history = [];
  async function sample() {
    const started = performance.now();
    let event = null, error = null;
    try {
      const result = await db.query(sql, [eventId]);
      event = result.rows[0]?.snapshot ?? null;
      if (!event) error = 'EVENT_NOT_FOUND';
    } catch {
      error = 'DATABASE_ERROR';
    }
    const ms = Math.round(performance.now() - started);
    const current = cpuTimes(), span = current.total - previous.total;
    const cpu = span<=0 ? null : Math.max(0, Math.min(100, Math.round(100*(1-(current.idle-previous.idle)/span))));
    previous = current;
    const memory = Math.round(100*(1-os.freemem()/os.totalmem()));
    const rss = Math.round(process.memoryUsage().rss / 1048576);
    const now = Date.now();
    checks++;
    if (error) failures++;
    history.unshift({time:now,ms,cpu,memory,error});
    if (history.length>30) history.pop();
    return {demo, event, error, now, system:{cpu,memory,rss,ms,uptime:Math.floor(process.uptime()),
      checks,failures,history:history.slice()}};
  }
  return async function read() {
    // 多个窗口共享两秒内的同一份监控结果。
    if (last && Date.now()-last.now<2000) return last;
    if (!inFlight) inFlight=sample().then(result => last=result).finally(()=>{inFlight=null});
    return inFlight;
  };
}

function createServer(read) {
  return http.createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    const host = req.headers.host?.split(':')[0];
    if (!['127.0.0.1','localhost'].includes(host) || req.headers['sec-fetch-site']==='cross-site' && req.url!=='/') {
      res.writeHead(403).end(); return;
    }
    if (req.method!=='GET') { res.writeHead(405,{Allow:'GET'}).end(); return; }
    try {
      if (req.url==='/api/monitor') {
        const snapshot=await read();
        res.writeHead(snapshot.error ? 503 : 200, {'Content-Type':'application/json; charset=utf-8'});
        res.end(JSON.stringify(snapshot));
        return;
      }
      const asset=files.get(req.url);
      if (!asset) { res.writeHead(404).end(); return; }
      const body=readFileSync(path.join(__dirname,'public',asset[0]));
      res.writeHead(200, {'Content-Type':asset[1]+'; charset=utf-8'});
      res.end(body);
    } catch {
      res.writeHead(500).end();
    }
  });
}

async function start() {
  const { BAO_DATABASE_URL:url, BAO_EVENT_ID:id, BAO_MONITOR_PORT:configured }=process.env;
  const port = Number(configured || 4080);
  if (Boolean(url)!==Boolean(id)) throw Error('请同时配置 BAO_DATABASE_URL 和 BAO_EVENT_ID。');
  if (url && (!id.trim() || !/^postgres(ql)?:\/\//i.test(url))) throw Error('请检查数据库连接和场次配置。');
  let db, timer;
  if (url) {
    const {Pool} = require('pg');
    db = new Pool({connectionString:url,max:2,connectionTimeoutMillis:3000,query_timeout:6500,
      options:'-c default_transaction_read_only=on -c statement_timeout=5000',application_name:'bao-monitor'});
    db.on('error',()=>console.warn('数据库连接已断开，下次轮询将重连。'));
  } else {
    const source=await require('./demo.cjs').demo();
    db=source.db;
    timer=setInterval(()=>source.advance().catch(()=>console.warn('演示数据更新失败。')),5000);
    timer.unref();
  }
  const server=createServer(monitor(db,id||'demo',!url));
  server.once('error',err=>{
    console.error(err.code==='EADDRINUSE' ? '监控端口已被占用，请修改 BAO_MONITOR_PORT。' : '本地监控启动失败。');
    process.exit(1);
  });
  server.listen(port,'127.0.0.1',()=>console.log('BAO 4.0 · '+(url?'PostgreSQL 只读':'演示数据')+' · http://127.0.0.1:'+port));
  function stop() {
    clearInterval(timer);
    server.close(async()=>{ if (url) await db.end(); else await db.close(); });
  }
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}

if (require.main===module) start().catch(err=>{
  console.error(err.message.startsWith('请') ? err.message : '监控启动失败，请检查依赖与配置。');
  process.exitCode=1;
});
module.exports={monitor, createServer};
