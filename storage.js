export const schema = [
  'CREATE TABLE IF NOT EXISTS voting_round (id INTEGER PRIMARY KEY CHECK (id = 1), section TEXT NOT NULL, opened_at BIGINT NOT NULL, is_open INTEGER NOT NULL)',
  "INSERT INTO voting_round (id, section, opened_at, is_open) VALUES (1, 'CLE', 0, 0) ON CONFLICT (id) DO NOTHING",
  'CREATE TABLE IF NOT EXISTS votes (section TEXT NOT NULL, phase INTEGER NOT NULL, voter TEXT NOT NULL, answer TEXT NOT NULL, PRIMARY KEY (section, phase, voter))',
  'CREATE TABLE IF NOT EXISTS voter_sessions (section TEXT NOT NULL, voter TEXT NOT NULL, round_opened_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, PRIMARY KEY (section, voter))',
  'CREATE TABLE IF NOT EXISTS login_attempts (address TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires BIGINT NOT NULL)',
];

export function votingStore(query, eventLock = '') {
  return {
    async state() {
      const [round] = await query('SELECT section, is_open FROM voting_round WHERE id = 1');
      return { section: round.section, open: round.is_open === 1, now: Date.now() };
    },
    start(section, now) {
      return query(
        'UPDATE voting_round SET section = ?, opened_at = CASE WHEN opened_at >= ? THEN opened_at + 1 ELSE ? END, is_open = 1 ' +
        'WHERE id = 1 AND (section <> ? OR is_open = 0)',
        [section, now, now, section]
      );
    },
    stop() {
      return query('UPDATE voting_round SET is_open = 0 WHERE id = 1');
    },
    joinRound(section, voter, expiresAt) {
      return query(
        'INSERT INTO voter_sessions (section, voter, round_opened_at, expires_at) ' +
        'SELECT section, ?, opened_at, ? FROM voting_round WHERE id = 1 AND section = ? AND is_open = 1' + eventLock + ' ' +
        'ON CONFLICT (section, voter) DO UPDATE SET round_opened_at = excluded.round_opened_at, expires_at = excluded.expires_at ' +
        'WHERE voter_sessions.round_opened_at < excluded.round_opened_at',
        [voter, expiresAt, section]
      );
    },
    async ballot(section, voter) {
      const rows = await query(
        'SELECT round.section, round.is_open, session.expires_at, vote.phase, vote.answer FROM voting_round AS round ' +
        'LEFT JOIN voter_sessions AS session ON session.section = round.section AND session.section = ? AND session.voter = ? ' +
        'AND session.round_opened_at = round.opened_at ' +
        'LEFT JOIN votes AS vote ON vote.section = ? AND vote.voter = ? WHERE round.id = 1',
        [section, voter, section, voter]
      );
      const [round] = rows;
      return {
        section: round.section,
        open: round.is_open === 1,
        endsAt: round.expires_at === null ? null : Number(round.expires_at),
        now: Date.now(),
        votes: Object.fromEntries(rows.filter(({ phase }) => phase !== null).map(({ phase, answer }) => [phase, answer])),
      };
    },
    async saveVote(section, phase, voter, answer, now) {
      const rows = await query(
        'INSERT INTO votes (section, phase, voter, answer) SELECT ?, ?, ?, ? ' +
        'WHERE EXISTS (SELECT 1 FROM voting_round AS round JOIN voter_sessions AS session ' +
        'ON session.section = round.section AND session.round_opened_at = round.opened_at ' +
        'WHERE round.id = 1 AND round.section = ? AND round.is_open = 1 AND session.voter = ? AND session.expires_at > ?' + eventLock + ') ' +
        'ON CONFLICT (section, phase, voter) DO UPDATE SET answer = excluded.answer RETURNING phase',
        [section, phase, voter, answer, section, voter, now]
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
