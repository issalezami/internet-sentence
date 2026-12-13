// Word numbers: milestone seats for gold words, next free number. All decided inside SQL.

// ───────────── milestone words: gold only ─────────────
// Word numbers 1, 100, 1,000 … 1,000,000 can only be gold words ($10). When the count reaches one and
// the next word isn't gold, that word skips ahead one number and the milestone seat stays reserved;
// the next gold word bought takes the earliest open seat, so it lands back in its place in the sentence.
// Both choices are made inside the INSERT statement itself, so two words arriving at once can't collide.
export const MILESTONES = [1, 100, 1000, 10000, 100000, 1000000];
export const SEQ = `COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'words'), 0)`;
export const OPEN_SEATS = `SELECT column1 AS m FROM (VALUES ${MILESTONES.map((m) => `(${m})`).join(',')})
  WHERE column1 <= ${SEQ} AND NOT EXISTS (SELECT 1 FROM words AS taken WHERE taken.number = column1) ORDER BY column1`;
export const NEXT_PLAIN = `(CASE WHEN ${SEQ} + 1 IN (${MILESTONES.join(',')}) THEN ${SEQ} + 2 ELSE ${SEQ} + 1 END)`;
export const NEXT_GOLD = `COALESCE((${OPEN_SEATS} LIMIT 1), ${SEQ} + 1)`;
