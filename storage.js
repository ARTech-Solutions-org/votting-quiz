export const schema = [
  'CREATE TABLE IF NOT EXISTS event (id INTEGER PRIMARY KEY CHECK (id = 1), section TEXT NOT NULL, ends_at BIGINT)',
  "INSERT INTO event (id, section, ends_at) VALUES (1, 'CLE', NULL) ON CONFLICT (id) DO NOTHING",
  'CREATE TABLE IF NOT EXISTS votes (section TEXT NOT NULL, phase INTEGER NOT NULL, voter TEXT NOT NULL, answer TEXT NOT NULL, PRIMARY KEY (section, phase, voter))',
  'CREATE TABLE IF NOT EXISTS login_attempts (address TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires BIGINT NOT NULL)',
];

export function votingStore(query, eventLock = '') {
  return {
    async state() {
      const [event] = await query('SELECT section, ends_at AS "endsAt" FROM event WHERE id = 1');
      return { section: event.section, endsAt: event.endsAt === null ? null : Number(event.endsAt), now: Date.now() };
    },
    start(section, now, duration) {
      return query('UPDATE event SET section = ?, ends_at = ? WHERE id = 1 AND (section <> ? OR ends_at IS NULL OR ends_at <= ?)',
        [section, now + duration, section, now]);
    },
    stop(now) {
      return query('UPDATE event SET ends_at = ? WHERE id = 1 AND ends_at > ?', [now, now]);
    },
    async votes(section, voter) {
      const rows = await query('SELECT phase, answer FROM votes WHERE section = ? AND voter = ?', [section, voter]);
      return Object.fromEntries(rows.map(({ phase, answer }) => [phase, answer]));
    },
    async saveVote(section, phase, voter, answer, now) {
      const rows = await query(
        'INSERT INTO votes (section, phase, voter, answer) SELECT ?, ?, ?, ? ' +
        'WHERE EXISTS (SELECT 1 FROM event WHERE id = 1 AND section = ? AND ends_at > ?' + eventLock + ') ' +
        'ON CONFLICT (section, phase, voter) DO UPDATE SET answer = excluded.answer RETURNING phase',
        [section, phase, voter, answer, section, now]
      );
      return rows.length > 0;
    },
    results() {
      return query('SELECT section, phase, answer, CAST(COUNT(*) AS INTEGER) AS count FROM votes GROUP BY section, phase, answer');
    },
    async loginAttempt(address, now) {
      const [row] = await query(
        'INSERT INTO login_attempts (address, attempts, expires) VALUES (?, 1, ?) ' +
        'ON CONFLICT (address) DO UPDATE SET ' +
        'attempts = CASE WHEN login_attempts.expires <= ? THEN 1 ELSE login_attempts.attempts + 1 END, ' +
        'expires = CASE WHEN login_attempts.expires <= ? THEN excluded.expires ELSE login_attempts.expires END RETURNING attempts',
        [address, now + 60_000, now, now]
      );
      return row.attempts;
    },
    clearLoginAttempts(address, now) {
      return query('DELETE FROM login_attempts WHERE address = ? OR expires <= ?', [address, now]);
    },
  };
}
