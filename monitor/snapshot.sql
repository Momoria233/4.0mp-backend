-- 单条只读语句。同一快照内聚合场次，无需向浏览器发送身份、原始凭证或操作人。
WITH activity AS MATERIALIZED (
  SELECT bound_at AS at, 'activation' AS kind, '数字身份激活' AS label, 0 AS points
    FROM bindings WHERE event_id=$1 AND revoked_at IS NULL
  UNION ALL
  SELECT c.accepted_at, 'scan', p.title, c.global_points
    FROM checkins c JOIN scan_points p USING(event_id, point_id) WHERE c.event_id=$1
  UNION ALL
  SELECT finished_at, 'game',
         CASE mode WHEN 'free' THEN '自由游玩' WHEN 'story' THEN '剧情挑战' ELSE '贡献挑战' END
         || CASE WHEN first_clear THEN ' · 首次通关' WHEN success THEN ' · 已完成' ELSE ' · 未达标' END,
         global_points
    FROM game_runs WHERE event_id=$1 AND finished_at IS NOT NULL
  UNION ALL
  SELECT created_at, 'ops',
         CASE action WHEN 'release' THEN '主线章节发布' WHEN 'override' THEN '提前开放章节'
           WHEN 'archive' THEN '活动存档' WHEN 'freeze' THEN '全场封榜'
           WHEN 'open' THEN '活动开场' ELSE '现场操作' END, 0
    FROM operator_log WHERE event_id=$1
), buckets AS (
  SELECT floor(extract(epoch FROM (now() - at)) / 60)::int AS age,
         count(*) FILTER (WHERE kind='activation') AS activation,
         count(*) FILTER (WHERE kind='scan') AS scan,
         count(*) FILTER (WHERE kind='game') AS game, sum(points) AS points
    FROM activity WHERE at > now() - interval '180 minutes' AND at <= now()
    GROUP BY 1
), recent AS (
  SELECT * FROM activity ORDER BY at DESC, kind, label, points DESC LIMIT 100
), point_counts AS (
  SELECT p.title, p.enabled, count(c.account_id) AS hits, coalesce(sum(c.global_points),0) AS points
    FROM scan_points p LEFT JOIN checkins c USING(event_id,point_id)
    WHERE p.event_id=$1 GROUP BY p.point_id,p.title,p.enabled
)
SELECT json_build_object(
  'time', now(), 'phase', t.phase, 'frozenAt', t.frozen_at,
  'goal', t.goal, 'points', t.points,
  'activation', (SELECT count(*) FROM activity WHERE kind='activation'),
  'scan', (SELECT count(*) FROM activity WHERE kind='scan'),
  'game', (SELECT count(*) FROM activity WHERE kind='game'),
  'buckets', coalesce((SELECT json_agg(b) FROM buckets b),'[]'),
  'recent', coalesce((SELECT json_agg(r ORDER BY at DESC, kind, label, points DESC) FROM recent r),'[]'),
  'stations', coalesce((SELECT json_agg(p ORDER BY hits DESC,title) FROM point_counts p),'[]'),
  'acts', coalesce((SELECT json_agg(a ORDER BY position_no)
    FROM preview_acts(t.event_id,t.points,t.goal) a),'[]')
) AS snapshot FROM event_totals t WHERE t.event_id=$1;
