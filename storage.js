export const schema = [
  'CREATE TABLE IF NOT EXISTS votes (section TEXT NOT NULL, phase INTEGER NOT NULL, voter TEXT NOT NULL, answer TEXT NOT NULL, PRIMARY KEY (section, phase, voter))',
  'CREATE TABLE IF NOT EXISTS voter_sessions (section TEXT NOT NULL, voter TEXT NOT NULL, round_opened_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, PRIMARY KEY (section, voter))',
  'CREATE TABLE IF NOT EXISTS ballot_versions (section TEXT PRIMARY KEY, version INTEGER NOT NULL)',
  "INSERT INTO ballot_versions (section, version) VALUES ('CLE', 0), ('SLE', 0) ON CONFLICT (section) DO NOTHING",
  'CREATE TABLE IF NOT EXISTS login_attempts (address TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires BIGINT NOT NULL)',
];

export function votingStore(query, transaction, sectionLock = '') {
  const voterLock = sectionLock ? sectionLock + ' FOR UPDATE OF session' : '';
  return {
    startVoterSession(section, voter, version, expiresAt) {
      // Keep round_opened_at for compatibility with existing voter sessions.
      return query(
        'INSERT INTO voter_sessions (section, voter, round_opened_at, expires_at) ' +
        'SELECT ballot.section, ?, 0, ? FROM ballot_versions AS ballot WHERE ballot.section = ? AND ballot.version = ?' + sectionLock + ' ' +
        'ON CONFLICT (section, voter) DO NOTHING',
        [voter, expiresAt, section, version]
      );
    },
    async ballot(section, voter) {
      const rows = await query(
        'SELECT ballot.version, session.expires_at, vote.phase, vote.answer FROM ballot_versions AS ballot ' +
        'LEFT JOIN voter_sessions AS session ON session.section = ballot.section AND session.voter = ? ' +
        'LEFT JOIN votes AS vote ON vote.section = ballot.section AND vote.voter = ? WHERE ballot.section = ?',
        [voter, voter, section]
      );
      const [{ version, expires_at: expiresAt }] = rows;
      return {
        version,
        endsAt: expiresAt === null ? null : Number(expiresAt),
        now: Date.now(),
        votes: Object.fromEntries(rows.filter(({ phase }) => phase !== null).map(({ phase, answer }) => [phase, answer])),
      };
    },
    async saveVote(section, phase, voter, answer, version, now, phaseCount) {
      // Take the voter lock before reading the answer count so concurrent requests see completed ballots.
      const [, rows] = await transaction([
        [
          'SELECT session.voter FROM ballot_versions AS ballot JOIN voter_sessions AS session ON session.section = ballot.section ' +
          'WHERE ballot.section = ? AND ballot.version = ? AND session.voter = ?' + voterLock,
          [section, version, voter],
        ],
        [
          'INSERT INTO votes (section, phase, voter, answer) SELECT ?, ?, ?, ? ' +
          'WHERE EXISTS (SELECT 1 FROM ballot_versions AS ballot JOIN voter_sessions AS session ON session.section = ballot.section ' +
          'WHERE ballot.section = ? AND ballot.version = ? AND session.voter = ? AND session.expires_at > ?' + sectionLock + ') ' +
          'AND (SELECT COUNT(*) FROM votes WHERE section = ? AND voter = ? AND phase < ?) = ? ' +
          'ON CONFLICT (section, phase, voter) DO UPDATE SET answer = excluded.answer ' +
          'WHERE votes.answer = excluded.answer OR ' +
          '(SELECT COUNT(*) FROM votes AS saved WHERE saved.section = excluded.section AND saved.voter = excluded.voter) < ? ' +
          'RETURNING phase',
          [section, phase, voter, answer, section, version, voter, now, section, voter, phase, phase, phaseCount],
        ],
      ]);
      return rows.length > 0;
    },
    results() {
      return query('SELECT section, phase, answer, CAST(COUNT(*) AS INTEGER) AS count FROM votes GROUP BY section, phase, answer');
    },
    clearVotes(section) {
      return transaction([
        ['UPDATE ballot_versions SET version = version + 1 WHERE section = ?', [section]],
        ['DELETE FROM votes WHERE section = ?', [section]],
        ['DELETE FROM voter_sessions WHERE section = ?', [section]],
      ]);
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
