import {localDate} from './calendar.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Optional for older clients. A retry must reuse the same identity and payload. */
export function validatePreferenceWrite(write, fail) {
  if (write === undefined) return null;
  if (!write || typeof write !== 'object' || Array.isArray(write)
    || Object.keys(write).some(key => !['clientId','sequence'].includes(key))
    || typeof write.clientId !== 'string' || !UUID.test(write.clientId)
    || !Number.isSafeInteger(write.sequence) || write.sequence < 1) {
    fail(400, 'The preference save identifier is invalid. Refresh and try again.');
  }
  return {clientId:write.clientId.toLowerCase(),sequence:write.sequence};
}

/**
 * Only rating/priority handlers call this, after normal authentication, body,
 * rating and active-game validation. Returns null for the unchanged legacy path.
 * The claim and every preference/plan mutation run in ONE atomic D1 batch.
 * A unique server token prevents a duplicate/older request from using an earlier
 * claim. Ordering is per authenticated member and client stream.
 */
export async function applyPreferenceWrite(db, userId, operation, write, fail, now = new Date()) {
  const identity = validatePreferenceWrite(write, fail);
  if (!identity) return null;
  if (!['rating','priority'].includes(operation.type)) throw new Error('Unknown preference write.');
  const {clientId,sequence} = identity;
  const payload = JSON.stringify(operation.type === 'rating'
    ? ['rating',operation.gameId,operation.rating] : ['priority',operation.gameId]);
  const token = crypto.randomUUID(), timestamp = now.getTime();
  const guard = 'EXISTS (SELECT 1 FROM preference_writes WHERE user_id=? AND client_id=? AND sequence=? AND claim_token=?)';
  const claim = [userId,clientId,sequence,token];
  const statement = (sql,...args) => db.prepare(sql).bind(...args);
  const guarded = (sql,...args) => statement(sql,...args,...claim);
  const changes = [statement(
    'INSERT INTO preference_writes(user_id,client_id,sequence,payload_json,claim_token,updated_at) VALUES (?,?,?,?,?,?) '
      + 'ON CONFLICT(user_id,client_id) DO UPDATE SET sequence=excluded.sequence,payload_json=excluded.payload_json,'
      + 'claim_token=excluded.claim_token,updated_at=excluded.updated_at '
      + 'WHERE preference_writes.sequence < excluded.sequence',
    userId,clientId,sequence,payload,token,timestamp
  )];
  const setRating = rating => guarded(
    'INSERT INTO ratings(user_id,game_id,value,updated_at) SELECT ?,?,?,? WHERE ' + guard
      + ' ON CONFLICT(user_id,game_id) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
    userId,operation.gameId,rating,timestamp
  );
  if (operation.type === 'rating') {
    changes.push(operation.rating === null
      ? guarded('DELETE FROM ratings WHERE user_id=? AND game_id=? AND ' + guard,userId,operation.gameId)
      : setRating(operation.rating));
  } else {
    changes.push(guarded('UPDATE members SET priority_game_id=? WHERE user_id=? AND ' + guard,operation.gameId,userId));
  }
  // Preserve the original upcoming-plan rules, including reopening locked plans,
  // while excluding completed, removed and past meetings.
  changes.push(guarded(
    "UPDATE meetings SET plan_json=NULL,status='open',revision=revision+1,updated_at=? WHERE id>=? AND status!='completed' "
      + 'AND NOT EXISTS(SELECT 1 FROM meeting_exclusions x WHERE x.meeting_id=meetings.id) AND ' + guard,
    timestamp,localDate(now)
  ));
  if (operation.type === 'rating' && operation.rating !== 'want') {
    changes.push(guarded('UPDATE members SET priority_game_id=NULL WHERE user_id=? AND priority_game_id=? AND ' + guard,userId,operation.gameId));
  }
  if (operation.type === 'priority' && operation.gameId) changes.push(setRating('want'));
  const result = await db.batch(changes);
  if (result.some(row => row.success === false)) fail(503, 'The preference save could not be confirmed. Retry the same choice.');
  const receipt = status => ({ok:true,write:{clientId,sequence,status}});
  if (Number(result[0]?.meta?.changes) > 0) return receipt('applied');
  const saved = await statement(
    'SELECT sequence,payload_json FROM preference_writes WHERE user_id=? AND client_id=?',userId,clientId
  ).first();
  if (saved?.sequence === sequence && saved.payload_json === payload) return receipt('replayed');
  if (saved && saved.sequence > sequence) fail(409, 'A newer preference from this page is already saved. Refresh before changing it again.');
  if (saved?.sequence === sequence) fail(409, 'This save identifier was used for a different choice. Refresh before saving again.');
  fail(503, 'The preference save could not be confirmed. Retry the same choice.');
}
