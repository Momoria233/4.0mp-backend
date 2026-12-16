-- 在已加载 schema.sql 的空测试库运行。所有示例数据、发布和存档随最后的 ROLLBACK 撤销。
BEGIN;
INSERT INTO events(id, phase, goal) VALUES ('dry-run','in',100);
INSERT INTO act_rules(event_id, chapter_id, position, threshold_bp) VALUES
  ('dry-run','signal',1,1000), ('dry-run','palace',2,3000),
  ('dry-run','hill',3,5000), ('dry-run','lake',4,7000), ('dry-run','beacons',5,9000);

DO $$
DECLARE
  a uuid;
  b uuid;
  x uuid;
  y uuid;
  t timestamptz := clock_timestamp();
BEGIN
  INSERT INTO accounts(app_id,open_id) VALUES ('test','alpha') RETURNING id INTO a;
  INSERT INTO accounts(app_id,open_id) VALUES ('test','beta') RETURNING id INTO b;
  INSERT INTO participants(event_id,account_id) VALUES ('dry-run',a),('dry-run',b);
  -- 占位字节串模拟摘要，非真实卡码。
  INSERT INTO cards(event_id,code_digest,display_no,batch)
    VALUES ('dry-run',decode(repeat('01',32),'hex'),'0007','test') RETURNING id INTO x;
  INSERT INTO cards(event_id,code_digest,display_no,batch)
    VALUES ('dry-run',decode(repeat('02',32),'hex'),'0008','test') RETURNING id INTO y;
  INSERT INTO bindings(event_id,account_id,card_id) VALUES ('dry-run',a,x);
  BEGIN
    INSERT INTO bindings(event_id,account_id,card_id) VALUES ('dry-run',b,x);
    RAISE EXCEPTION '同卡被第二个账号绑定';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO bindings(event_id,account_id,card_id) VALUES ('dry-run',a,y);
    RAISE EXCEPTION '同账号绑了两张卡';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO bindings(event_id,account_id,card_id) VALUES ('dry-run',b,y);

  INSERT INTO scan_points VALUES
    ('dry-run','signal','clue','会场线索',decode(repeat('03',32),'hex'),true,20,20),
    ('dry-run','entry','task','入口签到',decode(repeat('04',32),'hex'),true,10,10);
  INSERT INTO checkins(event_id,account_id,point_id,rules_version,personal_points,global_points)
    VALUES ('dry-run',a,'signal',1,20,20), ('dry-run',a,'signal',1,20,20),
           ('dry-run',b,'entry',1,10,10) ON CONFLICT DO NOTHING;
  IF (SELECT count(*) FROM checkins WHERE event_id='dry-run') <> 2 THEN
    RAISE EXCEPTION '打卡去重错误';
  END IF;
  INSERT INTO game_runs(event_id,account_id,mode,rules_version,challenge,started_at,
                        expires_at,finished_at,success,first_clear,personal_points,global_points)
    VALUES ('dry-run',a,'contribution',1,'{}',t,t+interval '5 min',t,true,true,25,25),
           ('dry-run',a,'contribution',1,'{}',t,t+interval '5 min',t,true,false,0,0),
           ('dry-run',a,'free',1,'{}',t,t+interval '5 min',t,true,false,0,0),
           ('dry-run',b,'contribution',1,'{}',t,t+interval '5 min',t,false,false,0,0);
  BEGIN
    UPDATE game_runs SET first_clear=true WHERE event_id='dry-run' AND mode='contribution' AND NOT first_clear;
    RAISE EXCEPTION '重复首通';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    UPDATE game_runs SET global_points=9 WHERE event_id='dry-run' AND mode='free';
    RAISE EXCEPTION '自由局不应计分';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF (SELECT sum(personal_points) FROM contributions WHERE event_id='dry-run' AND account_id=a) IS DISTINCT FROM 45
    OR (SELECT points FROM event_totals WHERE event_id='dry-run') IS DISTINCT FROM 55 THEN
    RAISE EXCEPTION '汇总错误';
  END IF;
END;
$$;

-- 55 分分别按目标 100 和 200 预演，达标幕数应从 3 减到 1。
SELECT * FROM preview_acts('dry-run',55,100);
SELECT * FROM preview_acts('dry-run',55,200);

DO $$
BEGIN
  IF (SELECT count(*) FROM preview_acts('dry-run',55,100) WHERE reached) <> 3
    OR (SELECT count(*) FROM preview_acts('dry-run',55,200) WHERE reached) <> 1
    OR EXISTS (SELECT FROM act_releases WHERE event_id='dry-run') THEN
    RAISE EXCEPTION '预演结果或隔离错误';
  END IF;
  IF EXISTS (SELECT FROM preview_acts('dry-run',10,101) WHERE reached) THEN
    RAISE EXCEPTION '10 / 101 仍未达 10%%';
  END IF;
  BEGIN
    PERFORM control_event('dry-run',1,'director','release','palace','测试跳幕');
    RAISE EXCEPTION '未阻止跳幕';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'NOT_NEXT_ACT' THEN RAISE; END IF; END;
  PERFORM control_event('dry-run',1,'director','release','signal','舞台已就绪');
  BEGIN
    PERFORM control_event('dry-run',1,'director','release','palace','模拟旧页面误点');
    RAISE EXCEPTION '旧版本写入成功';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'STALE_CONTROL' THEN RAISE; END IF; END;
  PERFORM control_event('dry-run',2,'director','release','palace','第二幕');
  PERFORM control_event('dry-run',3,'director','release','hill','第三幕');
  BEGIN
    PERFORM control_event('dry-run',4,'director','release','lake','测试未达标');
    RAISE EXCEPTION '未达标正常放行';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'BELOW_THRESHOLD' THEN RAISE; END IF; END;
  PERFORM control_event('dry-run',4,'director','override','lake','舞台提前，手动开放');
  IF (SELECT count(*) FROM preview_acts('dry-run',55,200) WHERE released) <> 4 THEN
    RAISE EXCEPTION '已开放章节被目标变更撤回';
  END IF;
  BEGIN
    PERFORM control_event('dry-run',5,'director','archive','ending-a','提前归档');
    RAISE EXCEPTION '未封榜即存档';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'NOT_FROZEN' THEN RAISE; END IF; END;
  PERFORM control_event('dry-run',5,'director','freeze',NULL,'停止计分');
  BEGIN
    INSERT INTO checkins(event_id,account_id,point_id,rules_version,personal_points,global_points)
      SELECT event_id, account_id, 'entry', 1, 10, 10 FROM checkins
       WHERE event_id='dry-run' AND point_id='signal';
    RAISE EXCEPTION '封榜后仍可新增打卡';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'SCORING_CLOSED' THEN RAISE; END IF; END;
  PERFORM control_event('dry-run',6,'director','override','beacons','现场演出进入第五幕');
  BEGIN
    PERFORM control_event('dry-run',7,'director','archive','ending-b','不可发布内部稿');
    RAISE EXCEPTION '内部稿被发布';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'UNPUBLISHED_ENDING' THEN RAISE; END IF; END;
  PERFORM control_event('dry-run',7,'director','archive','ending-a','舞台已公布');
  IF NOT EXISTS (SELECT FROM events WHERE id='dry-run' AND phase='post' AND frozen_points=55
                  AND ending_id='ending-a' AND control_version=8)
    OR (SELECT count(*) FROM operator_log WHERE event_id='dry-run') <> 7 THEN
    RAISE EXCEPTION '存档结果或审计错误';
  END IF;
END;
$$;
SELECT phase, frozen_points, ending_id, control_version FROM events WHERE id='dry-run';
ROLLBACK;
