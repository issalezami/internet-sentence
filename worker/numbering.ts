// Word numbers: every word takes the next number, decided inside SQL.

// ───────────── milestone words ─────────────
// Word numbers 1, 100, 1,000 … 1,000,000 are celebrated on the site. They go to whoever reaches them
// first: there are no reserved seats. The number is chosen inside the INSERT statement itself, and the
// sequence of the AUTOINCREMENT table moves with each insert, so two words arriving at once can't collide.
export const MILESTONES = [1, 100, 1000, 10000, 100000, 1000000];
export const SEQ = `COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'words'), 0)`;
export const NEXT_NUMBER = `(${SEQ} + 1)`;
