export const schema = [
  'CREATE TABLE IF NOT EXISTS votes (section TEXT NOT NULL, phase INTEGER NOT NULL, voter TEXT NOT NULL, answer TEXT NOT NULL, PRIMARY KEY (section, phase, voter))',
  'CREATE TABLE IF NOT EXISTS voter_sessions (section TEXT NOT NULL, voter TEXT NOT NULL, round_opened_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, PRIMARY KEY (section, voter))',
  'CREATE TABLE IF NOT EXISTS login_attempts (address TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires BIGINT NOT NULL)',
];

export function votingStore(query) {
  return {
    startVoterSession(section, voter, expiresAt) {
      // Keep round_opened_at for compatibility with existing voter sessions.
      return query(
        'INSERT INTO voter_sessions (section, voter, round_opened_at, expires_at) VALUES (?, ?, 0, ?) ' +
        'ON CONFLICT (section, voter) DO NOTHING',
        [section, voter, expiresAt]
      );
    },
    async ballot(section, voter) {
      const rows = await query(
        'SELECT session.expires_at, vote.phase, vote.answer FROM (SELECT 1) AS ballot ' +
        'LEFT JOIN voter_sessions AS session ON session.section = ? AND session.voter = ? ' +
        'LEFT JOIN votes AS vote ON vote.section = ? AND vote.voter = ?',
        [section, voter, section, voter]
      );
      const [{ expires_at: expiresAt }] = rows;
      return {
        endsAt: expiresAt === null ? null : Number(expiresAt),
        now: Date.now(),
        votes: Object.fromEntries(rows.filter(({ phase }) => phase !== null).map(({ phase, answer }) => [phase, answer])),
      };
    },
    async saveVote(section, phase, voter, answer, now) {
      const rows = await query(
        'INSERT INTO votes (section, phase, voter, answer) SELECT ?, ?, ?, ? ' +
        'WHERE EXISTS (SELECT 1 FROM voter_sessions WHERE section = ? AND voter = ? AND expires_at > ?) ' +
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
