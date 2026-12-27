// Skip whole calendar months after the month of play. Start at day one to avoid
// the 29th–31st overflowing into a later month. Zero means immediate opt-in.
export function replayResumeMonth(playedOn, months) {
  if (!months) return null;
  const [year, month] = playedOn.split('-').map(Number);
  return new Date(Date.UTC(year, month + months, 1)).toISOString().slice(0, 7);
}

const statement = (db, sql, ...args) => db.prepare(sql).bind(...args);

// A delayed opt-in stores the chosen rating immediately, but only makes it
// effective for meetings in or after the return month. No login or job needed.
export const eligibleRating = (monthSql = '?') => `NOT EXISTS (
  SELECT 1 FROM replay_choices rc WHERE rc.user_id=r.user_id AND rc.game_id=r.game_id
    AND (rc.resume_month IS NULL OR rc.resume_month>${monthSql})
)`;

// Append to the history batch before marking the meeting completed. Recording an
// older meeting late must never undo a choice made for a more recent play.
export function recordReplays(db, target, today, now) {
  const guarded = (sql, ...args) => statement(db, sql +
    " AND EXISTS (SELECT 1 FROM meetings WHERE id=? AND revision=? AND status='locked')",
    ...args, target.id, target.revision);
  return [
    statement(db, `INSERT INTO replay_choices(user_id,game_id,played_on,rating,status)
      SELECT h.user_id,h.game_id,h.meeting_id,h.rating,'pending' FROM history h
      JOIN meetings m ON m.id=h.meeting_id
      WHERE m.id=? AND m.status='locked' AND m.revision=?
        AND NOT EXISTS (SELECT 1 FROM history newer WHERE newer.user_id=h.user_id
          AND newer.game_id=h.game_id AND newer.meeting_id>h.meeting_id)
      ON CONFLICT(user_id,game_id) DO UPDATE SET played_on=excluded.played_on,
        rating=excluded.rating,status='pending',months=NULL,resume_month=NULL
      WHERE replay_choices.played_on<excluded.played_on`, target.id, target.revision),
    guarded(`DELETE FROM ratings WHERE (user_id,game_id) IN
      (SELECT user_id,game_id FROM replay_choices WHERE played_on=?)`, target.id),
    guarded(`UPDATE members SET priority_game_id=NULL WHERE (user_id,priority_game_id) IN
      (SELECT user_id,game_id FROM replay_choices WHERE played_on=?)`, target.id),
    guarded(`UPDATE meetings SET plan_json=NULL,status='open',revision=revision+1,updated_at=?
      WHERE id>? AND id>=? AND status!='completed'
        AND NOT EXISTS(SELECT 1 FROM meeting_exclusions x WHERE x.meeting_id=meetings.id)`,
      now, target.id, today),
  ];
}

export async function saveReplay(db, userId, body, meetingDate, today, fail) {
  const {gameId, playedOn, months, rating} = body;
  if (typeof gameId !== 'string' || !gameId || typeof playedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(playedOn)) {
    fail(409, 'Refresh your games to see the latest replay choices.');
  }
  const off = months === null;
  if (!off && (!Number.isInteger(months) || months < 0 || months > 12 || !['want','will'].includes(rating))) {
    fail(400, 'Choose Want or Will play and a pause of 0 to 12 months.');
  }
  const resumeMonth = replayResumeMonth(playedOn, months);
  const key = [userId, gameId, playedOn, meetingDate.slice(0,7)];
  const match = `user_id=? AND game_id=? AND played_on=?
    AND (resume_month IS NULL OR resume_month>?)
    AND EXISTS (SELECT 1 FROM games g WHERE g.id=replay_choices.game_id AND g.archived_at IS NULL)`;
  const guard = 'EXISTS (SELECT 1 FROM replay_choices WHERE ' + match + ')';
  const guarded = (sql, ...args) => statement(db, sql + ' AND ' + guard, ...args, ...key);
  const now = Date.now();
  // Only reopen plans for dates where either the old or new rating can count.
  // Dismissing the default prompt should never unconfirm a table.
  const changes = [
    statement(db, `UPDATE meetings SET plan_json=NULL,status='open',revision=revision+1,updated_at=?
      WHERE id>=? AND status!='completed'
        AND NOT EXISTS (SELECT 1 FROM meeting_exclusions x WHERE x.meeting_id=meetings.id)
        AND EXISTS (SELECT 1 FROM replay_choices WHERE ${match}
          AND (substr(meetings.id,1,7)>=resume_month OR substr(meetings.id,1,7)>=?))`,
      now, today, ...key, off ? null : resumeMonth ?? today.slice(0,7)),
    off ? guarded('DELETE FROM ratings WHERE user_id=? AND game_id=?',userId,gameId)
      : statement(db, `INSERT INTO ratings(user_id,game_id,value,updated_at)
          SELECT ?,?,?,? WHERE ${guard} ON CONFLICT(user_id,game_id)
          DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`, userId, gameId, rating, now, ...key),
    guarded('UPDATE members SET priority_game_id=NULL WHERE user_id=? AND priority_game_id=?',userId,gameId),
    months === 0 ? statement(db, 'DELETE FROM replay_choices WHERE ' + match, ...key)
      : statement(db, `UPDATE replay_choices SET status=?,rating=COALESCE(?,rating),
          months=?,resume_month=? WHERE ${match}`, off ? 'off' : 'paused', off ? null : rating, months, resumeMonth, ...key),
  ];
  const results = await db.batch(changes);
  if (!results.at(-1).meta.changes) fail(409, 'This replay choice has changed. Refresh your games and try again.');
}
