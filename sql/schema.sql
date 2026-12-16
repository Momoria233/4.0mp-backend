-- BAO 4.0 设计草案。在空的 PostgreSQL 测试库执行，未接入小程序。
-- 这里约束数据形状和唯一性。登录、权限、活动时段及游戏验算由 API 负责。
BEGIN;

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id text NOT NULL,
  open_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (app_id, open_id)
);

CREATE TABLE sessions (
  token_digest bytea PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_by_account ON sessions (account_id);

CREATE TABLE events (
  id text PRIMARY KEY,
  phase text NOT NULL DEFAULT 'pre' CHECK (phase IN ('pre','in','post')),
  goal bigint NOT NULL CHECK (goal > 0),
  rules_version integer NOT NULL DEFAULT 1 CHECK (rules_version > 0),
  content_version integer NOT NULL DEFAULT 1 CHECK (content_version > 0),
  control_version bigint NOT NULL DEFAULT 1 CHECK (control_version > 0),
  frozen_at timestamptz,
  frozen_points bigint CHECK (frozen_points >= 0),
  ending_id text,
  public_info jsonb NOT NULL DEFAULT '{}',
  programme jsonb NOT NULL DEFAULT '{}',
  CHECK ((frozen_at IS NULL) = (frozen_points IS NULL)),
  CHECK (phase <> 'pre' OR frozen_at IS NULL),
  CHECK (phase <> 'post' OR frozen_at IS NOT NULL),
  CHECK ((phase = 'post') = (ending_id IS NOT NULL)),
  -- 对齐当前可发布清单。若正式纳入另一结局，需要先解决第五幕衔接并升级清单。
  CHECK (ending_id IS NULL OR ending_id = 'ending-a')
);

-- 同一用户可先填资料再领卡，记录按活动和账号归属，换卡不会改变归属。
CREATE TABLE participants (
  event_id text NOT NULL REFERENCES events,
  account_id uuid NOT NULL REFERENCES accounts,
  nickname varchar(16) CHECK (length(trim(nickname)) > 0),
  signature varchar(30) NOT NULL DEFAULT '',
  avatar_key text,
  socials jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (event_id, account_id)
);

-- 扫码与手输使用同一 CDK。只存服务端计算的 HMAC，展示号独立分配。
CREATE TABLE cards (
  event_id text NOT NULL REFERENCES events,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code_digest bytea NOT NULL CHECK (octet_length(code_digest) = 32),
  display_no text NOT NULL CHECK (display_no ~ '^[0-9]+$'),
  batch text NOT NULL,
  disabled_at timestamptz,
  PRIMARY KEY (event_id, id),
  UNIQUE (event_id, code_digest),
  UNIQUE (event_id, display_no)
);

CREATE TABLE bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  account_id uuid NOT NULL,
  card_id uuid NOT NULL,
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz CHECK (revoked_at >= bound_at),
  FOREIGN KEY (event_id, account_id) REFERENCES participants,
  FOREIGN KEY (event_id, card_id) REFERENCES cards
);
CREATE UNIQUE INDEX one_active_card ON bindings (event_id, account_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX one_active_holder ON bindings (event_id, card_id) WHERE revoked_at IS NULL;

-- 同一个点位换码后仍按 point_id 去重。场内互动码与实体卡编号分开校验。
CREATE TABLE scan_points (
  event_id text NOT NULL REFERENCES events,
  point_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('clue','task')),
  title text NOT NULL,
  code_digest bytea NOT NULL CHECK (octet_length(code_digest) = 32),
  enabled boolean NOT NULL DEFAULT true,
  personal_points integer NOT NULL CHECK (personal_points >= 0),
  global_points integer NOT NULL CHECK (global_points >= 0),
  PRIMARY KEY (event_id, point_id),
  UNIQUE (event_id, code_digest)
);

CREATE TABLE checkins (
  event_id text NOT NULL,
  account_id uuid NOT NULL,
  point_id text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  rules_version integer NOT NULL CHECK (rules_version > 0),
  personal_points integer NOT NULL CHECK (personal_points >= 0),
  global_points integer NOT NULL CHECK (global_points >= 0),
  PRIMARY KEY (event_id, account_id, point_id),
  FOREIGN KEY (event_id, account_id) REFERENCES participants,
  FOREIGN KEY (event_id, point_id) REFERENCES scan_points
);

CREATE TABLE game_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  account_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('free','contribution','story')),
  rules_version integer NOT NULL CHECK (rules_version > 0),
  challenge jsonb NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  finished_at timestamptz,
  success boolean,
  first_clear boolean NOT NULL DEFAULT false,
  personal_points integer NOT NULL DEFAULT 0 CHECK (personal_points >= 0),
  global_points integer NOT NULL DEFAULT 0 CHECK (global_points >= 0),
  FOREIGN KEY (event_id, account_id) REFERENCES participants,
  CHECK (expires_at > started_at),
  CHECK (finished_at IS NULL OR (finished_at >= started_at AND finished_at < expires_at)),
  CHECK ((finished_at IS NULL) = (success IS NULL)),
  CHECK (NOT first_clear OR (success IS TRUE AND mode <> 'free')),
  CHECK (first_clear OR (personal_points = 0 AND global_points = 0))
);
CREATE UNIQUE INDEX one_first_clear ON game_runs (event_id, account_id, mode) WHERE first_clear;
CREATE INDEX recent_runs ON game_runs (event_id, account_id, finished_at DESC) WHERE finished_at IS NOT NULL;

-- 多个现场写入可以并行，封榜必须等已接受的写入提交。重试先查询既有回执。
CREATE FUNCTION guard_live_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM events WHERE id = NEW.event_id AND phase = 'in' AND frozen_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SCORING_CLOSED'; END IF;
  PERFORM 1 FROM bindings WHERE event_id = NEW.event_id
    AND account_id = NEW.account_id AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PASS_REQUIRED'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER checkin_window BEFORE INSERT ON checkins
  FOR EACH ROW EXECUTE FUNCTION guard_live_write();
CREATE TRIGGER game_window BEFORE INSERT OR UPDATE ON game_runs
  FOR EACH ROW EXECUTE FUNCTION guard_live_write();

-- 一条有效来源对应一条贡献，不再各写一份全场余额与个人余额。
CREATE VIEW contributions AS
  SELECT event_id, account_id, 'scan' AS source, point_id AS source_key,
         accepted_at, rules_version, personal_points, global_points
    FROM checkins
  UNION ALL
  SELECT event_id, account_id, 'game', mode,
         finished_at, rules_version, personal_points, global_points
    FROM game_runs WHERE first_clear;

CREATE TABLE reading_progress (
  event_id text NOT NULL,
  account_id uuid NOT NULL,
  chapter_id text NOT NULL,
  revision text NOT NULL,
  cursor_index integer NOT NULL CHECK (cursor_index >= 0),
  furthest integer NOT NULL CHECK (furthest >= cursor_index),
  answers jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object'),
  complete boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id, account_id, chapter_id, revision),
  FOREIGN KEY (event_id, account_id) REFERENCES participants
);

CREATE TABLE operator_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id text NOT NULL REFERENCES events,
  actor text NOT NULL,
  action text NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_operations ON operator_log (event_id, created_at DESC);

-- 每场活动选一份已经审核的章节清单。序章在场内自动可读，结局单独随存档发布。
CREATE TABLE act_rules (
  event_id text NOT NULL REFERENCES events,
  chapter_id text NOT NULL CHECK (chapter_id IN ('signal','palace','hill','lake','beacons')),
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 5),
  threshold_bp integer NOT NULL CHECK (threshold_bp BETWEEN 0 AND 10000),
  needs_signal boolean NOT NULL DEFAULT true,
  PRIMARY KEY (event_id, chapter_id),
  UNIQUE (event_id, position)
);

-- 落库的发布决定只追加。调高目标或分数变化不撤回已发布章节。
CREATE TABLE act_releases (
  event_id text NOT NULL,
  chapter_id text NOT NULL,
  rules_version integer NOT NULL CHECK (rules_version > 0),
  points_at_release bigint NOT NULL CHECK (points_at_release >= 0),
  required_points bigint NOT NULL CHECK (required_points >= 0),
  needs_signal boolean NOT NULL,
  operator_id text NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id, chapter_id),
  FOREIGN KEY (event_id, chapter_id) REFERENCES act_rules
);

-- 仅在服务端按 event_id、account_id 查本人的授权。正文另由经过审核的发布清单提供。
CREATE VIEW readable_chapters AS
  SELECT b.event_id, b.account_id, chapters.chapter_id
    FROM bindings b JOIN events e ON e.id = b.event_id
    CROSS JOIN LATERAL (
      SELECT 'arrival'::text AS chapter_id
      UNION ALL
      SELECT r.chapter_id FROM act_releases r
       WHERE r.event_id = b.event_id AND (NOT r.needs_signal OR EXISTS (
         SELECT 1 FROM checkins c WHERE c.event_id = b.event_id
          AND c.account_id = b.account_id AND c.point_id = 'signal'
       ))
      UNION ALL
      SELECT e.ending_id WHERE e.phase = 'post'
    ) chapters
   WHERE b.revoked_at IS NULL AND e.phase IN ('in','post');

CREATE VIEW event_totals AS
  SELECT e.id AS event_id, e.goal, e.phase, e.frozen_at,
         coalesce(e.frozen_points, sum(c.global_points), 0) AS points
    FROM events e LEFT JOIN contributions c ON c.event_id = e.id
   GROUP BY e.id;

-- 只读预演。传入假设的分数和目标，不触发任何正式发布。
CREATE FUNCTION preview_acts(p_event text, p_points bigint, p_goal bigint)
RETURNS TABLE (chapter_id text, position_no smallint, required_points bigint,
               reached boolean, released boolean, is_next boolean)
LANGUAGE sql STABLE AS $$
  WITH candidates AS (
    SELECT a.chapter_id, a.position,
           ceil(p_goal::numeric * a.threshold_bp / 10000)::bigint AS required,
           r.chapter_id IS NOT NULL AS published
      FROM act_rules a LEFT JOIN act_releases r USING (event_id, chapter_id)
     WHERE a.event_id = p_event AND p_goal > 0 AND p_points >= 0
  )
  SELECT c.chapter_id, c.position, c.required, p_points >= c.required, c.published,
         coalesce(c.position = min(c.position) FILTER (WHERE NOT c.published) OVER (), false)
    FROM candidates c ORDER BY c.position;
$$;

-- 控台事务示例。调用者必须先完成角色校验，p_actor 取自后台登录态。
-- 与写入打卡和游戏时的 FOR SHARE 配对，使用 READ COMMITTED。
CREATE FUNCTION control_event(p_event text, p_version bigint, p_actor text,
                              p_action text, p_target text, p_reason text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  ev events%ROWTYPE;
  total bigint;
  candidate record;
BEGIN
  SELECT * INTO STRICT ev FROM events WHERE id = p_event FOR UPDATE;
  IF ev.control_version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'STALE_CONTROL'; END IF;
  IF ev.phase <> 'in' THEN RAISE EXCEPTION 'NOT_LIVE'; END IF;
  SELECT points INTO STRICT total FROM event_totals WHERE event_id = p_event;

  IF p_action IN ('release', 'override') THEN
    SELECT * INTO candidate FROM preview_acts(p_event, total, ev.goal) WHERE is_next;
    IF NOT FOUND OR candidate.chapter_id IS DISTINCT FROM p_target THEN
      RAISE EXCEPTION 'NOT_NEXT_ACT';
    END IF;
    IF NOT candidate.reached AND p_action <> 'override' THEN RAISE EXCEPTION 'BELOW_THRESHOLD'; END IF;
    INSERT INTO act_releases(event_id, chapter_id, rules_version, points_at_release,
                             required_points, needs_signal, operator_id, reason)
      SELECT event_id, chapter_id, ev.rules_version, total, candidate.required_points,
             needs_signal, p_actor, p_reason
        FROM act_rules WHERE event_id = p_event AND chapter_id = p_target;
  ELSIF p_action = 'freeze' THEN
    IF ev.frozen_at IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_FROZEN'; END IF;
    UPDATE events SET frozen_at = clock_timestamp(), frozen_points = total WHERE id = p_event;
  ELSIF p_action = 'archive' THEN
    IF ev.frozen_at IS NULL THEN RAISE EXCEPTION 'NOT_FROZEN'; END IF;
    IF p_target IS DISTINCT FROM 'ending-a' THEN RAISE EXCEPTION 'UNPUBLISHED_ENDING'; END IF;
    UPDATE events SET phase = 'post', ending_id = p_target WHERE id = p_event;
  ELSE
    RAISE EXCEPTION 'BAD_ACTION';
  END IF;

  UPDATE events SET control_version = control_version + 1 WHERE id = p_event;
  INSERT INTO operator_log(event_id, actor, action, reason, details)
    VALUES (p_event, p_actor, p_action, p_reason,
            jsonb_build_object('target', p_target, 'beforeVersion', p_version,
                               'points', total, 'goal', ev.goal, 'rulesVersion', ev.rules_version));
  RETURN p_version + 1;
END;
$$;

-- 权限由迁移时显式授予后台服务角色。
REVOKE EXECUTE ON FUNCTION control_event(text, bigint, text, text, text, text) FROM PUBLIC;

COMMIT;
