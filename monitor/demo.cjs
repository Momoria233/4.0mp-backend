// 仅供本地演示，始终新建内存库。正式连接路径不加载本模块。
const { PGlite } = require('@electric-sql/pglite');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const setup = `
  INSERT INTO events(id,phase,goal) VALUES ('demo','in',75000);
  INSERT INTO act_rules VALUES
    ('demo','signal',1,1000,true), ('demo','palace',2,3000,true),
    ('demo','hill',3,5000,true), ('demo','lake',4,7000,true), ('demo','beacons',5,9000,true);
  INSERT INTO scan_points VALUES
    ('demo','entry','task','入口签到',decode(repeat('11',32),'hex'),true,10,10),
    ('demo','signal','clue','会场线索',decode(repeat('22',32),'hex'),true,20,20),
    ('demo','task','task','探索任务',decode(repeat('33',32),'hex'),true,15,15);
  CREATE TEMP TABLE arrivals(id uuid, number text, arrived timestamptz);
`;

async function insert(db, rows) {
  if (!rows.length) return;
  await db.transaction(async tx => {
    await tx.query(`INSERT INTO arrivals
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,number text,arrived timestamptz)`,
      [JSON.stringify(rows)]);
    await tx.exec(`
      INSERT INTO accounts(id,app_id,open_id) SELECT id,'demo',number FROM arrivals;
      INSERT INTO participants(event_id,account_id) SELECT 'demo',id FROM arrivals;
      INSERT INTO cards(event_id,id,code_digest,display_no,batch)
        SELECT 'demo',id,sha256(convert_to(number,'UTF8')),number,'sample' FROM arrivals;
      INSERT INTO bindings(event_id,account_id,card_id,bound_at)
        SELECT 'demo',id,id,arrived FROM arrivals;
      TRUNCATE arrivals;
    `);
  });
}

async function demo() {
  const db = new PGlite();
  await db.exec(readFileSync(path.join(__dirname,'../sql/schema.sql'),'utf8'));
  await db.exec(setup);
  let n=0, seed=1729;
  const random = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
  const arrival = time => ({id:randomUUID(),number:String(++n),arrived:new Date(time)});
  const now=Date.now(), people=[];
  for(let m=179;m>=0;m--) {
    const count = Math.max(1, Math.round(6.5 + 2.9*Math.sin(m*.32) + 1.8*Math.cos(m*.73) + 6*(random()-.5)));
    for(let i=0;i<count;i++) people.push(arrival(now - (m+random())*60000));
  }
  await insert(db,people);
  await db.exec(`
    SELECT setseed(0.42);
    WITH visits AS MATERIALIZED (
      SELECT b.account_id, p.point_id, p.global_points, random() AS chance,
        b.bound_at + CASE p.point_id
          WHEN 'entry' THEN random()*interval '3 min'
          WHEN 'signal' THEN interval '4 min'+random()*interval '28 min'
          ELSE interval '15 min'+random()*interval '42 min' END AS stamp
      FROM bindings b CROSS JOIN scan_points p
    )
    INSERT INTO checkins
      SELECT 'demo',account_id,point_id,stamp,1,global_points,global_points
      FROM visits WHERE stamp < now()
        AND chance < CASE point_id WHEN 'entry' THEN .92 WHEN 'signal' THEN .73 ELSE .49 END;
    WITH plays AS MATERIALIZED (
      SELECT b.account_id, mode, random() AS chance,
        coalesce(c.accepted_at,b.bound_at)+interval '3 min'+random()*interval '30 min' AS stamp,
        random() < .78 AS won
      FROM bindings b CROSS JOIN (VALUES ('contribution'),('free'),('story')) AS m(mode)
      LEFT JOIN checkins c ON c.account_id=b.account_id AND c.point_id='signal' AND mode='story'
      WHERE (mode <> 'story' OR c.account_id IS NOT NULL)
    ), scores AS (
      SELECT *, CASE WHEN NOT won OR mode='free' THEN 0 WHEN mode='story' THEN 15 ELSE 25 END AS score
      FROM plays WHERE stamp < now()
        AND chance < CASE mode WHEN 'contribution' THEN .63 WHEN 'free' THEN .30 ELSE .37 END
    )
    INSERT INTO game_runs(event_id,account_id,mode,rules_version,challenge,started_at,expires_at,
                          finished_at,success,first_clear,personal_points,global_points)
      SELECT 'demo',account_id,mode,1,'{}',stamp-interval '90 sec',stamp+interval '5 min',
             stamp,won,score>0,score,score FROM scores;
    SELECT control_event('demo',1,'demo','release','signal','演示');
    SELECT control_event('demo',2,'demo','release','palace','演示');
  `);
  let tick=0;
  async function advance() {
    tick++;
    if (tick%3===1) await insert(db,[arrival(Date.now())]);
    if (tick%3===2) {
      await db.query(`INSERT INTO game_runs(event_id,account_id,mode,rules_version,challenge,
        started_at,expires_at,finished_at,success) SELECT 'demo',account_id,'free',1,'{}',
        now()-interval '1 min',now()+interval '5 min',now(),true FROM bindings
        WHERE bound_at < now()-interval '1 min' ORDER BY random() LIMIT 1`);
    }
    if (tick%3===0 || tick%2===0) {
      await db.query(`INSERT INTO checkins
        SELECT 'demo',b.account_id,p.point_id,now(),1,p.personal_points,p.global_points
        FROM bindings b CROSS JOIN scan_points p
        WHERE NOT EXISTS (SELECT 1 FROM checkins c WHERE c.account_id=b.account_id AND c.point_id=p.point_id)
        ORDER BY random() LIMIT 2`);
    }
  }
  return {db,advance};
}
module.exports = {demo};
