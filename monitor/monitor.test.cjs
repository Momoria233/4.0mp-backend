const test = require('node:test');
const assert = require('node:assert/strict');
const {monitor, createServer} = require('./server.cjs');
const {demo} = require('./demo.cjs');

test('演示库沿用正式表结构，监控读数和数据库流水相同，按场次隔离', async t=>{
  const {db,advance} = await demo();
  t.after(()=>db.close());
  const first = await monitor(db,'demo',true)();
  assert.equal(first.error,null);
  const e=first.event;
  assert.equal(e.acts.filter(a=>a.released).length,2);
  assert.equal(e.acts.find(a=>a.is_next).position_no,3);
  assert.equal(e.recent.length,100);
  assert.ok(e.stations.every(s=>s.hits>0));
  assert.equal(e.scan,e.stations.reduce((n,s)=>n+s.hits,0));
  const {rows:[totals]}=await db.query(`SELECT
    (SELECT count(*) FROM bindings WHERE revoked_at IS NULL) AS activation,
    (SELECT count(*) FROM game_runs WHERE finished_at IS NOT NULL) AS game,
    (SELECT sum(global_points) FROM contributions) AS points`);
  for(const key of Object.keys(totals)) assert.equal(e[key],totals[key]);
  assert.doesNotMatch(JSON.stringify(e),/account_id|open_id|code_digest|card_id|actor|challenge|operator_id|display_no/);
  await advance();await advance();
  const changed=(await monitor(db,'demo',true)()).event;
  assert.equal(changed.activation,e.activation+1);
  assert.equal(changed.game,e.game+1);
  assert.ok(changed.scan>e.scan);
  await db.exec("INSERT INTO events(id,goal) VALUES ('other',10)");
  const second=(await monitor(db,'other',false)()).event;
  for(const key of ['scan','game','activation','points']) assert.equal(second[key],0);
  for(const key of ['stations','acts','recent','buckets']) assert.deepEqual(second[key],[]);
  await db.query("SELECT control_event('demo',3,'test','freeze',NULL,'测试封榜')");
  const frozen=(await monitor(db,'demo',true)()).event;
  assert.ok(frozen.frozenAt);
  assert.equal(frozen.points,changed.points);
  assert.equal((await monitor(db,'unknown',false)()).error,'EVENT_NOT_FOUND');
});

test('并发读取共享查询，使用只读语句和场次参数',async()=>{
  let count=0;
  const read=monitor({query:async(sql,args)=>{
    count++;
    assert.doesNotMatch(sql,/\b(DELETE|UPDATE|INSERT|TRUNCATE|DROP|control_event)\b/i);
    assert.deepEqual(args,['demo-01']);
    return {rows:[{snapshot:{points:10}}]};
  }},'demo-01',false);
  const snapshots=await Promise.all([read(),read(),read()]);
  assert.equal(count,1);
  assert.ok(snapshots.every(r=>r.event?.points===10 && r.system.checks===1));
});

test('数据库错误会返回 503，不回退到演示数据，也不泄漏连接配置',async t=>{
  const db={query:async()=>{throw Error('secret-connection-url')}};
  const server=createServer(monitor(db,'test',false));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const response=await fetch(base+'/api/monitor');
  assert.equal(response.status,503);
  const body=await response.json();
  assert.equal(body.event,null);
  assert.equal(body.error,'DATABASE_ERROR');
  assert.equal(body.demo,false);
  assert.equal(body.system.failures,1);
  assert.doesNotMatch(JSON.stringify(body),/secret-connection-url/);
  assert.equal((await fetch(base+'/api/monitor',{method:'POST'})).status,405);
  for(const file of ['/server.cjs','/sql/schema.sql','/.env','/private/monitor.log']) {
    assert.equal((await fetch(base+file)).status,404);
  }
  for(const file of ['/','/app.js','/style.css','/logo.svg']) {
    assert.equal((await fetch(base+file)).status,200);
  }
});
