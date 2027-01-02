import {
  addDays,
  buildPlayerWeeks,
  chicagoDateString,
  datesBetween,
  evaluateDay,
  evaluateSeason,
  evaluateWeek,
  splitPotCents,
  weekIndex,
  type DayCell,
  type SeasonPlayerInput,
} from '../rules';

const TARGET = 8000;

// Helpers to build day-cells quickly.
const hit = (date: string, steps = TARGET): DayCell => ({ date, steps });
const miss = (date: string, steps = 0): DayCell => ({ date, steps });

describe('evaluateDay — no rounding games', () => {
  it('exactly the target is a hit', () => {
    expect(evaluateDay(8000, TARGET)).toBe('hit');
  });
  it('one step short is a miss', () => {
    expect(evaluateDay(7999, TARGET)).toBe('miss');
  });
  it('zero is a miss', () => {
    expect(evaluateDay(0, TARGET)).toBe('miss');
  });
  it('well over the target is a hit', () => {
    expect(evaluateDay(25000, TARGET)).toBe('hit');
  });
});

describe('evaluateWeek — mulligan and elimination', () => {
  it('a clean week stays alive', () => {
    const r = evaluateWeek([hit('2027-01-04'), hit('2027-01-05')], TARGET, 1);
    expect(r.status).toBe('alive');
    expect(r.mulligansUsed).toBe(0);
  });

  it('one miss is forgiven by the mulligan', () => {
    const r = evaluateWeek([hit('2027-01-04'), miss('2027-01-05'), hit('2027-01-06')], TARGET, 1);
    expect(r.status).toBe('alive');
    expect(r.mulligansUsed).toBe(1);
    expect(r.missedDays).toEqual(['2027-01-05']);
  });

  it('the second miss eliminates on that day (not at week end)', () => {
    const r = evaluateWeek(
      [miss('2027-01-04'), hit('2027-01-05'), miss('2027-01-06'), hit('2027-01-07')],
      TARGET,
      1,
    );
    expect(r.status).toBe('eliminated');
    expect(r.eliminatedOn).toBe('2027-01-06');
    expect(r.missedDays).toEqual(['2027-01-04', '2027-01-06']);
  });

  it('with zero mulligans the first miss eliminates', () => {
    const r = evaluateWeek([hit('2027-01-04'), miss('2027-01-05')], TARGET, 0);
    expect(r.status).toBe('eliminated');
    expect(r.eliminatedOn).toBe('2027-01-05');
  });
});

describe('buildPlayerWeeks — silence is a miss, lazy due-ness, pre-join grace', () => {
  const season = { startsOn: '2027-01-04', endsOn: '2027-01-31' };

  it('a past day with no verified proof is a 0-step miss', () => {
    const weeks = buildPlayerWeeks(season, '2027-01-04', new Map(), '2027-01-07');
    // Jan 4,5,6 are past (due); Jan 7 is "today" (not due) with no proof -> skipped.
    const flat = weeks.flat();
    expect(flat.map((c) => c.date)).toEqual(['2027-01-04', '2027-01-05', '2027-01-06']);
    expect(flat.every((c) => c.steps === 0)).toBe(true);
  });

  it('skips days before the player joined (no retro-penalty)', () => {
    const weeks = buildPlayerWeeks(season, '2027-01-06', new Map(), '2027-01-10');
    const dates = weeks.flat().map((c) => c.date);
    expect(dates).toEqual(['2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09']);
  });

  it('uses verified steps and counts an early-verified future day', () => {
    const proofs = new Map<string, number>([
      ['2027-01-04', 12000],
      ['2027-01-10', 9000], // today, already verified -> counts
    ]);
    const weeks = buildPlayerWeeks(season, '2027-01-04', proofs, '2027-01-10');
    const byDate = new Map(weeks.flat().map((c) => [c.date, c.steps]));
    expect(byDate.get('2027-01-04')).toBe(12000);
    expect(byDate.get('2027-01-10')).toBe(9000);
  });

  it('groups into Monday-anchored 7-day weeks', () => {
    const weeks = buildPlayerWeeks(season, '2027-01-04', new Map(), '2027-01-31');
    // Jan 4 (Mon) .. Jan 10 (Sun) = week 0; Jan 11.. = week 1, etc.
    expect(weeks[0].map((c) => c.date)[0]).toBe('2027-01-04');
    expect(weeks[0].some((c) => c.date === '2027-01-10')).toBe(true);
    expect(weeks[1].some((c) => c.date === '2027-01-11')).toBe(true);
  });
});

describe('evaluateSeason — pool math (integer cents)', () => {
  it('15 x $10, 3 survivors => $50 each, nothing left over', () => {
    const players: SeasonPlayerInput[] = [];
    // 3 survivors: clean single week.
    for (let i = 0; i < 3; i += 1) players.push({ userId: `s${i}`, weeks: [[hit('2027-01-04')]] });
    // 12 eliminated: two misses in week 1.
    for (let i = 0; i < 12; i += 1)
      players.push({ userId: `e${i}`, weeks: [[miss('2027-01-04'), miss('2027-01-05')]] });

    const r = evaluateSeason(players, { target: TARGET, mulligansPerWeek: 1, potCents: 15000 });
    expect(r.survivors.sort()).toEqual(['s0', 's1', 's2']);
    expect(r.payoutCents).toEqual({ s0: 5000, s1: 5000, s2: 5000 });
    const total = Object.values(r.payoutCents).reduce((a, b) => a + b, 0);
    expect(total).toBe(15000);
  });

  it('uneven split: remainder cents go to the highest-step survivor', () => {
    const players: SeasonPlayerInput[] = [
      { userId: 'low', weeks: [[hit('2027-01-04', 8000)]] },
      { userId: 'mid', weeks: [[hit('2027-01-04', 9000)]] },
      { userId: 'high', weeks: [[hit('2027-01-04', 20000)]] },
    ];
    const r = evaluateSeason(players, { target: TARGET, mulligansPerWeek: 1, potCents: 10000 });
    // 10000 / 3 = 3333 base, remainder 1 -> highest steps ('high').
    expect(r.payoutCents).toEqual({ low: 3333, mid: 3333, high: 3334 });
    const total = Object.values(r.payoutCents).reduce((a, b) => a + b, 0);
    expect(total).toBe(10000);
    expect(Number.isInteger(r.payoutCents.high)).toBe(true);
  });

  it('a single survivor takes the whole pot', () => {
    const players: SeasonPlayerInput[] = [
      { userId: 'win', weeks: [[hit('2027-01-04')]] },
      { userId: 'out', weeks: [[miss('2027-01-04'), miss('2027-01-05')]] },
    ];
    const r = evaluateSeason(players, { target: TARGET, mulligansPerWeek: 1, potCents: 2000 });
    expect(r.payoutCents).toEqual({ win: 2000 });
  });
});

describe('evaluateSeason — everyone eliminated tiebreak', () => {
  it('last standing is fewest misses, then most steps', () => {
    const players: SeasonPlayerInput[] = [
      // a: 2 misses week 1 -> out, 2 total misses
      { userId: 'a', weeks: [[miss('2027-01-04'), miss('2027-01-05')]] },
      // b: 2 misses but more steps on the hit day elsewhere -> still 2 misses
      { userId: 'b', weeks: [[miss('2027-01-04'), miss('2027-01-05'), hit('2027-01-06', 30000)]] },
      // c: eliminated too, but fewest misses wins? all have >=2. Give c higher steps.
      { userId: 'c', weeks: [[hit('2027-01-04', 15000), miss('2027-01-05'), miss('2027-01-06')]] },
    ];
    const r = evaluateSeason(players, { target: TARGET, mulligansPerWeek: 1, potCents: 3000 });
    expect(r.survivors).toEqual([]);
    // All have 2 misses. Tiebreak: most steps. c has 15000, b accrues misses then stops at elimination (no 30000 day counted because out on 2nd miss). So c wins.
    expect(r.payoutCents).toEqual({ c: 3000 });
  });

  it('a genuine tie splits the pot', () => {
    const players: SeasonPlayerInput[] = [
      { userId: 'a', weeks: [[miss('2027-01-04'), miss('2027-01-05')]] },
      { userId: 'b', weeks: [[miss('2027-01-04'), miss('2027-01-05')]] },
    ];
    const r = evaluateSeason(players, { target: TARGET, mulligansPerWeek: 1, potCents: 1000 });
    // identical (2 misses, 0 steps) -> split 500/500.
    expect(r.payoutCents).toEqual({ a: 500, b: 500 });
  });
});

describe('splitPotCents — direct', () => {
  it('empty recipients yields empty map', () => {
    expect(splitPotCents(1000, [])).toEqual({});
  });
  it('remainder tiebreak uses userId when steps equal', () => {
    const out = splitPotCents(100, [
      { userId: 'b', totalSteps: 10 },
      { userId: 'a', totalSteps: 10 },
    ]);
    // 100/2 = 50 each, no remainder.
    expect(out).toEqual({ a: 50, b: 50 });
  });
  it('sums exactly to the pot with odd remainder', () => {
    const out = splitPotCents(101, [
      { userId: 'a', totalSteps: 5 },
      { userId: 'b', totalSteps: 9 },
    ]);
    expect(out.b).toBe(51); // higher steps gets the extra cent
    expect(out.a + out.b).toBe(101);
  });
});

describe('date helpers', () => {
  it('addDays crosses month boundaries', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
  });
  it('datesBetween is inclusive', () => {
    expect(datesBetween('2027-01-04', '2027-01-06')).toEqual(['2027-01-04', '2027-01-05', '2027-01-06']);
  });
  it('weekIndex buckets in 7-day blocks from the start', () => {
    expect(weekIndex('2027-01-04', '2027-01-04')).toBe(0);
    expect(weekIndex('2027-01-04', '2027-01-10')).toBe(0);
    expect(weekIndex('2027-01-04', '2027-01-11')).toBe(1);
    expect(weekIndex('2027-01-04', '2027-01-25')).toBe(3);
  });
  it('chicagoDateString formats YYYY-MM-DD', () => {
    // A fixed UTC instant that is the same calendar day in Chicago.
    expect(chicagoDateString(new Date('2027-01-15T18:00:00Z'))).toBe('2027-01-15');
  });
});
