const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { codeDigest, activate, checkIn } = require('./model/participation.cjs');
const read = file => fs.readFileSync(path.join(__dirname, 'sql', file), 'utf8');
const db = new PGlite();
const key = randomBytes(32);
const card = '0007-XyZ-DEMO-ONLY';
const point = 'DEMO:signal';
test.before(async () => { await db.exec(read('schema.sql')); });
test.after(async () => { await db.close(); });

async function fixture() {
  const eventId = randomUUID();
  const accountId = randomUUID();
  const other = randomUUID();
  await db.query("INSERT INTO events(id,goal) VALUES ($1,100)", [eventId]);
  await db.query("INSERT INTO accounts(id,app_id,open_id) VALUES ($1,'test',$2),($3,'test',$4)",
    [accountId, accountId, other, other]);
  await db.query("INSERT INTO cards(event_id,code_digest,display_no,batch) VALUES ($1,$2,'0421','demo')",
    [eventId, codeDigest(key, eventId, 'card', card)]);
  await db.query("INSERT INTO scan_points VALUES ($1,'signal','clue','线索',$2,true,0,20)",
    [eventId, codeDigest(key, eventId, 'point', point)]);
  return { key, eventId, accountId, other, value:card };
}

test('预演、人工开放、跳幕拦截、封榜、存档和审计均符合 SQL 断言，样例数据已回滚', async () => {
  await db.exec(read('rehearsal.sql'));
  const result = await db.query("SELECT count(*) AS n FROM events WHERE id='dry-run'");
  assert.equal(result.rows[0].n, 0);
});

test('兑换码按字符串处理，活动和用途独立，不误合并大小写或前导零', () => {
  const digest = codeDigest(key,'one','card',card);
  assert.deepEqual(digest, codeDigest(key,'one','card','  '+card+' '));
  assert.notDeepEqual(digest, codeDigest(key,'one','point',card));
  assert.notDeepEqual(digest, codeDigest(key,'two','card',card));
  assert.notDeepEqual(digest, codeDigest(key,'one','card',card.toLowerCase()));
  assert.notDeepEqual(digest, codeDigest(key,'one','card',card.slice(1)));
  assert.throws(() => codeDigest(key,'one','card',1234), /INVALID_CODE/);
});

test('扫码和手输共用兑换，重复提交只返回本人展示号，第二个账号不能占卡', async () => {
  const a = await fixture();
  assert.deepEqual(await activate(db,{...a,value:point}), {status:'unavailable'});
  assert.deepEqual(await activate(db,a), {status:'ok',pass:{number:'0421'}});
  assert.deepEqual(await activate(db,{...a,value:' '+card}), {status:'duplicate',pass:{number:'0421'}});
  assert.deepEqual(await activate(db,{...a,accountId:a.other}), {status:'unavailable'});
});

test('禁用卡不能兑换', async () => {
  const a = await fixture();
  await db.query('UPDATE cards SET disabled_at=now() WHERE event_id=$1',[a.eventId]);
  assert.equal((await activate(db,a)).status,'unavailable');
});

test('按阶段和身份放行，打卡奖励分开核算，重扫与封榜后均不再加分', async () => {
  const a = await fixture();
  const scan = { ...a, value:point };
  await activate(db,a);
  assert.equal((await checkIn(db,scan)).status,'closed');
  await db.query("UPDATE events SET phase='in' WHERE id=$1",[a.eventId]);
  assert.equal((await checkIn(db,{...scan,accountId:a.other})).status,'pass_required');
  assert.equal((await checkIn(db,a)).status,'invalid');
  assert.deepEqual(await checkIn(db,scan), {status:'ok', id:'signal', points:0, globalPoints:20});
  assert.equal((await checkIn(db,scan)).status,'duplicate');
  await db.query("SELECT control_event($1,1,'test','freeze',NULL,'模拟封榜')",[a.eventId]);
  assert.deepEqual(await checkIn(db,scan), {status:'duplicate', id:'signal', points:0, globalPoints:0});
  assert.equal((await checkIn(db,{...scan,value:'unseen'})).status,'closed');
  assert.equal((await activate(db,a)).status,'closed');
  const result = await db.query('SELECT points FROM event_totals WHERE event_id=$1',[a.eventId]);
  assert.equal(result.rows[0].points,20);
});

test('两人分别在发布前后扫码，按本人条件同步解锁，直到正式存档才可读结局', async () => {
  const a = await fixture();
  const b = {...a, accountId:a.other, value:'second-demo-card'};
  const allowed = async user => (await db.query(
    'SELECT chapter_id FROM readable_chapters WHERE event_id=$1 AND account_id=$2 ORDER BY chapter_id',
    [user.eventId, user.accountId])).rows.map(row=>row.chapter_id);
  await db.query("INSERT INTO cards(event_id,code_digest,display_no,batch) VALUES ($1,$2,'0422','demo')",
    [a.eventId,codeDigest(key,a.eventId,'card',b.value)]);
  await db.query("INSERT INTO act_rules VALUES ($1,'signal',1,2000,true)",[a.eventId]);
  await activate(db,a);
  await activate(db,b);
  assert.deepEqual(await allowed(a),[]);
  await db.query("UPDATE events SET phase='in' WHERE id=$1",[a.eventId]);
  await checkIn(db,{...a,value:point});
  assert.deepEqual(await allowed(a),['arrival']);
  await db.query("SELECT control_event($1,1,'test','release','signal','第一幕')",[a.eventId]);
  assert.deepEqual(await allowed(a),['arrival','signal']);
  assert.deepEqual(await allowed(b),['arrival']);
  await checkIn(db,{...b,value:point});
  assert.deepEqual(await allowed(b),['arrival','signal']);
  await db.query("SELECT control_event($1,2,'test','freeze',NULL,'模拟封榜')",[a.eventId]);
  assert.deepEqual(await allowed(b),['arrival','signal']);
  await db.query("SELECT control_event($1,3,'test','archive','ending-a','模拟存档')",[a.eventId]);
  assert.deepEqual(await allowed(b),['arrival','ending-a','signal']);
  assert.equal((await checkIn(db,{...b,value:point})).status,'duplicate');
});
