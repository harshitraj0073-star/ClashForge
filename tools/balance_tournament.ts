import {
  AiPracticeBot,
  CHARACTER_CLASS_LIST,
  FIXED_DT_MS,
  WEAPON_LIST,
  createMatchState,
  startMatch,
  stepMatch,
} from "../packages/shared/src/index.js";
import type { CharacterClassId, Difficulty, WeaponId } from "../packages/shared/src/index.js";

interface Loadout {
  key: string;
  classId: CharacterClassId;
  weaponId: WeaponId;
}

interface Stats {
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  rounds: number;
  totalRoundActiveMs: number;
  hitsLanded: number;
  parries: number;
  guardBreaks: number;
  timeoutsOrDraws: number;
}

function emptyStats(): Stats {
  return {
    matches: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    rounds: 0,
    totalRoundActiveMs: 0,
    hitsLanded: 0,
    parries: 0,
    guardBreaks: 0,
    timeoutsOrDraws: 0,
  };
}

function mergeStats(target: Stats, src: Stats): void {
  target.matches += src.matches;
  target.wins += src.wins;
  target.losses += src.losses;
  target.draws += src.draws;
  target.rounds += src.rounds;
  target.totalRoundActiveMs += src.totalRoundActiveMs;
  target.hitsLanded += src.hitsLanded;
  target.parries += src.parries;
  target.guardBreaks += src.guardBreaks;
  target.timeoutsOrDraws += src.timeoutsOrDraws;
}

interface MatchOutcome {
  winnerSlot: 0 | 1 | null;
  rounds: number;
  totalRoundActiveMs: number;
  timeoutsOrDraws: number;
  hits: [number, number];
  parries: [number, number];
  guardBreaks: [number, number];
}

function simulateMatch(
  l0: Loadout,
  l1: Loadout,
  difficulty: Difficulty,
  seed: number,
): MatchOutcome {
  let state = startMatch(
    createMatchState("p0", l0.weaponId, "p1", l1.weaponId, l0.classId, l1.classId),
  );
  const bot0 = new AiPracticeBot(difficulty, seed);
  const bot1 = new AiPracticeBot(difficulty, (seed ^ 0x9e3779b9) >>> 0);

  let prevPhase = state.phase;
  let prevRound = state.roundNumber;
  let rounds = 0;
  let totalRoundActiveMs = 0;
  let timeoutsOrDraws = 0;
  const hits: [number, number] = [0, 0];
  const parries: [number, number] = [0, 0];
  const guardBreaks: [number, number] = [0, 0];

  const MAX_TICKS = 25_000;
  for (let tick = 0; tick < MAX_TICKS && state.phase !== "MATCH_END"; tick++) {
    if (state.roundNumber !== prevRound) {
      bot0.reset();
      bot1.reset();
      prevRound = state.roundNumber;
    }

    const wasActive = state.phase === "ACTIVE";
    const i0 = bot0.computeInput(state, "p0", FIXED_DT_MS);
    const i1 = bot1.computeInput(state, "p1", FIXED_DT_MS);
    const res = stepMatch(state, { p0: i0, p1: i1 }, FIXED_DT_MS);
    state = res.nextState;

    if (wasActive) {
      totalRoundActiveMs += FIXED_DT_MS;
    }

    for (const ev of res.events) {
      const slot = ev.actorId === "p0" ? 0 : 1;
      if (ev.type === "HIT") hits[slot] += 1;
      else if (ev.type === "PARRY") parries[slot] += 1;
      else if (ev.type === "GUARD_BREAK") guardBreaks[slot] += 1;
    }

    if (prevPhase === "ACTIVE" && (state.phase === "ROUND_END" || state.phase === "MATCH_END")) {
      rounds += 1;
      if (state.lastRoundReason === "TIMEOUT" || state.lastRoundReason === "DRAW") {
        timeoutsOrDraws += 1;
      }
    }
    prevPhase = state.phase;
  }

  const winnerSlot =
    state.matchWinnerId === "p0" ? 0 : state.matchWinnerId === "p1" ? 1 : null;

  return {
    winnerSlot,
    rounds: Math.max(1, rounds),
    totalRoundActiveMs,
    timeoutsOrDraws,
    hits,
    parries,
    guardBreaks,
  };
}

function recordOutcome(
  s0: Stats,
  s1: Stats,
  outcome: MatchOutcome,
): void {
  s0.matches += 1;
  s1.matches += 1;
  if (outcome.winnerSlot === 0) {
    s0.wins += 1;
    s1.losses += 1;
  } else if (outcome.winnerSlot === 1) {
    s1.wins += 1;
    s0.losses += 1;
  } else {
    s0.draws += 1;
    s1.draws += 1;
  }

  for (const [idx, st] of ([s0, s1] as const).entries()) {
    st.rounds += outcome.rounds;
    st.totalRoundActiveMs += outcome.totalRoundActiveMs;
    st.hitsLanded += outcome.hits[idx]!;
    st.parries += outcome.parries[idx]!;
    st.guardBreaks += outcome.guardBreaks[idx]!;
    st.timeoutsOrDraws += outcome.timeoutsOrDraws;
  }
}

function winPct(s: Stats): number {
  return s.matches > 0 ? (s.wins / s.matches) * 100 : 0;
}

function formatRow(label: string, s: Stats): string {
  const avgRoundSec = s.rounds > 0 ? s.totalRoundActiveMs / s.rounds / 1000 : 0;
  const avgHits = s.matches > 0 ? s.hitsLanded / s.matches : 0;
  const avgParries = s.matches > 0 ? s.parries / s.matches : 0;
  const avgGB = s.matches > 0 ? s.guardBreaks / s.matches : 0;
  const toDrawPct = s.rounds > 0 ? (s.timeoutsOrDraws / s.rounds) * 100 : 0;
  return [
    label.padEnd(28),
    `${String(s.wins).padStart(3)}-${String(s.losses).padStart(3)}-${String(s.draws).padStart(2)}`,
    `${winPct(s).toFixed(1).padStart(5)}%`,
    `${avgRoundSec.toFixed(1).padStart(5)}s`,
    avgHits.toFixed(1).padStart(6),
    avgParries.toFixed(1).padStart(6),
    avgGB.toFixed(2).padStart(6),
    `${toDrawPct.toFixed(1).padStart(5)}%`,
  ].join(" | ");
}

function printTable(title: string, rows: Array<[string, Stats]>): void {
  console.log(`\n=== ${title} ===`);
  console.log(
    [
      "Loadout / Group".padEnd(28),
      " W - L - D",
      " Win% ",
      "Rnd(s)",
      "Hits/M",
      "Pry/M ",
      " GB/M ",
      "TO/Drw",
    ].join(" | "),
  );
  console.log("-".repeat(94));
  for (const [label, st] of rows) {
    console.log(formatRow(label, st));
  }
}

function main(): void {
  const t0 = Date.now();
  const loadouts: Loadout[] = [];
  for (const cls of CHARACTER_CLASS_LIST) {
    for (const wpn of WEAPON_LIST) {
      loadouts.push({
        key: `${cls.id} + ${wpn.id}`,
        classId: cls.id,
        weaponId: wpn.id,
      });
    }
  }

  // 1. Main Tournament: medium vs medium, 2 seeds per ordered non-mirror pair (264 matches)
  const loadoutStats = new Map<string, Stats>();
  for (const l of loadouts) loadoutStats.set(l.key, emptyStats());

  const SEEDS = [101, 202];
  let totalMatches = 0;
  for (let i = 0; i < loadouts.length; i++) {
    for (let j = 0; j < loadouts.length; j++) {
      if (i === j) continue; // exclude mirrors from W-L-D
      const l0 = loadouts[i]!;
      const l1 = loadouts[j]!;
      for (let sIdx = 0; sIdx < SEEDS.length; sIdx++) {
        const seed = SEEDS[sIdx]! + i * 31 + j * 17;
        const outcome = simulateMatch(l0, l1, "medium", seed);
        recordOutcome(loadoutStats.get(l0.key)!, loadoutStats.get(l1.key)!, outcome);
        totalMatches += 1;
      }
    }
  }

  const sortedLoadouts = [...loadoutStats.entries()].sort(
    (a, b) => winPct(b[1]) - winPct(a[1]),
  );
  printTable(`MAIN TOURNAMENT: MEDIUM vs MEDIUM (${totalMatches} non-mirror matches)`, sortedLoadouts);

  // Class-level summary
  const classStats = new Map<CharacterClassId, Stats>();
  for (const cls of CHARACTER_CLASS_LIST) classStats.set(cls.id, emptyStats());
  for (const l of loadouts) {
    mergeStats(classStats.get(l.classId)!, loadoutStats.get(l.key)!);
  }
  printTable(
    "CLASS-LEVEL SUMMARY (MEDIUM vs MEDIUM)",
    [...classStats.entries()].sort((a, b) => winPct(b[1]) - winPct(a[1])),
  );

  // Weapon-level summary
  const weaponStats = new Map<WeaponId, Stats>();
  for (const wpn of WEAPON_LIST) weaponStats.set(wpn.id, emptyStats());
  for (const l of loadouts) {
    mergeStats(weaponStats.get(l.weaponId)!, loadoutStats.get(l.key)!);
  }
  printTable(
    "WEAPON-LEVEL SUMMARY (MEDIUM vs MEDIUM)",
    [...weaponStats.entries()].sort((a, b) => winPct(b[1]) - winPct(a[1])),
  );

  // 2. Hard vs Hard outlier check: juggernaut + great_sword vs all other 11 loadouts (both sides, 2 seeds)
  const juggGs = loadouts.find(
    (l) => l.classId === "juggernaut" && l.weaponId === "great_sword",
  )!;
  const hardJuggStats = emptyStats();
  const hardOppStats = new Map<string, Stats>();
  let hardMatches = 0;
  for (const opp of loadouts) {
    if (opp.key === juggGs.key) continue;
    const oppSt = emptyStats();
    for (let sIdx = 0; sIdx < SEEDS.length; sIdx++) {
      const baseSeed = 700 + SEEDS[sIdx]! + hardMatches * 13;
      const o1 = simulateMatch(juggGs, opp, "hard", baseSeed);
      recordOutcome(hardJuggStats, oppSt, o1);
      const o2 = simulateMatch(opp, juggGs, "hard", baseSeed + 5);
      recordOutcome(oppSt, hardJuggStats, o2);
      hardMatches += 2;
    }
    hardOppStats.set(opp.key, oppSt);
  }

  printTable(
    `HARD vs HARD OUTLIER CHECK: juggernaut + great_sword (${hardMatches} matches)`,
    [
      ["juggernaut + great_sword", hardJuggStats],
      ...[...hardOppStats.entries()].sort((a, b) => winPct(b[1]) - winPct(a[1])),
    ],
  );

  // 3. Direct verdict
  const juggGsMed = loadoutStats.get(juggGs.key)!;
  const vanguardMed = classStats.get("vanguard")!;
  const duelistMed = classStats.get("duelist")!;
  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  console.log("\n=== JUGGERNAUT + GREAT_SWORD VERDICT ===");
  console.log(
    `Medium vs Medium: ${winPct(juggGsMed).toFixed(1)}% (${juggGsMed.wins}-${juggGsMed.losses}-${juggGsMed.draws}) vs Overall 50.0% | Vanguard avg ${winPct(vanguardMed).toFixed(1)}% | Duelist avg ${winPct(duelistMed).toFixed(1)}%`,
  );
  console.log(
    `Hard vs Hard:     ${winPct(hardJuggStats).toFixed(1)}% (${hardJuggStats.wins}-${hardJuggStats.losses}-${hardJuggStats.draws}) across ${hardMatches} matches vs all 11 other loadouts`,
  );
  console.log(`Completed in ${elapsedSec}s.`);
}

main();
