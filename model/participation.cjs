// 数据库设计验证。accountId 来自已验证的会话，不能直接取自小程序请求。
const { createHmac } = require('node:crypto');

function codeDigest(key, eventId, purpose, value) {
  if (!Buffer.isBuffer(key) || key.length < 32) throw Error('INVALID_KEY');
  if (!['card', 'point'].includes(purpose)) throw Error('INVALID_PURPOSE');
  if (typeof value !== 'string' || !value.trim()) throw Error('INVALID_CODE');
  // 在拿到印厂格式说明前，只去掉首尾空白，保留前导零、大小写和连字符。
  return createHmac('sha256', key).update(JSON.stringify([eventId, purpose, value.trim()])).digest();
}

async function first(tx, query, args) {
  return (await tx.query(query, args)).rows[0];
}

async function activate(db, { key, eventId, accountId, value }) {
  const digest = codeDigest(key, eventId, 'card', value);
  return db.transaction(async tx => {
    const event = await first(tx, 'SELECT phase, frozen_at FROM events WHERE id=$1 FOR SHARE', [eventId]);
    if (!event || event.phase === 'post' || event.frozen_at) return { status: 'closed' };
    const who = [eventId, accountId];
    await tx.query('INSERT INTO participants(event_id, account_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', who);
    await first(tx, 'SELECT 1 FROM participants WHERE event_id=$1 AND account_id=$2 FOR UPDATE', who);
    const current = await first(tx,
      'SELECT c.display_no FROM bindings b JOIN cards c ON c.event_id=b.event_id AND c.id=b.card_id ' +
      'WHERE b.event_id=$1 AND b.account_id=$2 AND b.revoked_at IS NULL', who);
    if (current) return { status: 'duplicate', pass: { number: current.display_no } };
    const card = await first(tx,
      'SELECT id, display_no FROM cards WHERE event_id=$1 AND code_digest=$2 AND disabled_at IS NULL FOR UPDATE',
      [eventId, digest]);
    if (!card) return { status: 'unavailable' };
    const added = await first(tx,
      'INSERT INTO bindings(event_id,account_id,card_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
      [...who, card.id]);
    return added ? { status: 'ok', pass: { number: card.display_no } } : { status: 'unavailable' };
  });
}

async function checkIn(db, { key, eventId, accountId, value }) {
  const digest = codeDigest(key, eventId, 'point', value);
  return db.transaction(async tx => {
    const event = await first(tx, 'SELECT phase, frozen_at, rules_version FROM events WHERE id=$1 FOR SHARE', [eventId]);
    if (!event || event.phase === 'pre') return { status: 'closed' };
    const who = [eventId, accountId];
    const active = await first(tx,
      'SELECT 1 FROM bindings WHERE event_id=$1 AND account_id=$2 AND revoked_at IS NULL FOR SHARE', who);
    if (!active) return { status: 'pass_required' };
    if (event.phase === 'post' || event.frozen_at) {
      const prior = await first(tx,
        'SELECT c.point_id FROM checkins c JOIN scan_points p USING(event_id,point_id) ' +
        'WHERE c.event_id=$1 AND c.account_id=$2 AND p.code_digest=$3', [...who, digest]);
      return prior
        ? { status: 'duplicate', id: prior.point_id, points: 0, globalPoints: 0 }
        : { status: 'closed' };
    }
    const point = await first(tx,
      'SELECT point_id, personal_points, global_points FROM scan_points ' +
      'WHERE event_id=$1 AND code_digest=$2 AND enabled FOR SHARE', [eventId, digest]);
    if (!point) return { status: 'invalid' };
    const record = await first(tx,
      'INSERT INTO checkins(event_id,account_id,point_id,rules_version,personal_points,global_points) ' +
      'VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING point_id',
      [...who, point.point_id, event.rules_version, point.personal_points, point.global_points]);
    return record
      ? { status: 'ok', id: point.point_id, points: point.personal_points, globalPoints: point.global_points }
      : { status: 'duplicate', id: point.point_id, points: 0, globalPoints: 0 };
  });
}

module.exports = { codeDigest, activate, checkIn };
