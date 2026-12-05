// Player generation, depth charts and unit ratings.
import { FIRST_NAMES, LAST_NAMES, POSITIONS, POS_ORDER } from './teams.js?v=1796442907';

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// One letter scale for both current rating (OVR) and ceiling (potential).
const GRADES = [[93, 'A+'], [89, 'A'], [86, 'A-'], [83, 'B+'], [79, 'B'], [76, 'B-'], [73, 'C+'], [69, 'C'], [66, 'C-'], [63, 'D+'], [59, 'D'], [55, 'D-']];
export const grade = (v) => { for (const [min, g] of GRADES) if (v >= min) return g; return 'F'; };
export const gradeCls = (v) => (v >= 86 ? 'g-a' : v >= 76 ? 'g-b' : v >= 66 ? 'g-c' : 'g-d');
// Recruit ceiling by star rating: elite (A+) potential is rare, even among 5-stars.
export const recruitPot = (r, stars, ovr) => clamp(Math.round(({ 5: 88, 4: 82, 3: 74, 2: 66 })[stars] + r() * 8 + gauss(r) * 2.5), ovr + 3, 99);
export const gauss = (r) => (r() + r() + r() + r() - 2) / 0.8165; // ~N(0,1)

export function makeName(r) { return `${pick(r, FIRST_NAMES)} ${pick(r, LAST_NAMES)}`; }

// A rostered player. ovr 40-99, pot = ceiling, yr 1-4 (FR..SR).
export function makePlayer(r, league, pos, yr, teamPrestige) {
  // Better programs have better rosters; upperclassmen have developed more.
  const base = 52 + teamPrestige * 0.22 + (yr - 1) * 4.5;
  const ovr = clamp(Math.round(base + gauss(r) * 6), 40, 97);
  const pot = clamp(Math.round(ovr + 2 + r() * 10 - (yr - 1) * 2.5), ovr, 99);
  const stars = ovr >= 84 ? 5 : ovr >= 76 ? 4 : ovr >= 66 ? 3 : 2;
  return { id: league.nextPid++, n: makeName(r), pos, yr, ovr, pot, stars };
}

export function makeRoster(r, league, team) {
  const roster = [];
  for (const pos of POS_ORDER) {
    const [count] = POSITIONS[pos];
    for (let i = 0; i < count; i++) roster.push(makePlayer(r, league, pos, 1 + (i % 4), team.prestige));
  }
  return roster;
}

// Depth chart: pos -> [player ids], best first.
export function autoDepth(roster) {
  const depth = {};
  for (const pos of POS_ORDER) {
    depth[pos] = roster.filter(p => p.pos === pos).sort((a, b) => b.ovr - a.ovr).map(p => p.id);
  }
  return depth;
}

// Keep a (possibly user-edited) depth chart valid after roster changes.
export function repairDepth(depth, roster) {
  const out = {};
  const byPos = {};
  for (const p of roster) (byPos[p.pos] = byPos[p.pos] || []).push(p);
  for (const pos of POS_ORDER) {
    const ids = new Set((byPos[pos] || []).map(p => p.id));
    const kept = (depth && depth[pos] || []).filter(id => ids.has(id));
    const rest = (byPos[pos] || []).filter(p => !kept.includes(p.id)).sort((a, b) => b.ovr - a.ovr).map(p => p.id);
    out[pos] = [...kept, ...rest];
  }
  return out;
}

// Who's on the field depends on the playbook. Offense: RB/WR/TE counts (QB 1, OL 5).
// Defense: DL/LB/CB counts (S 2). K and P always 1.
export const PERSONNEL = {
  off: {
    airraid: { RB: 1, WR: 4, TE: 0 },   // 10 personnel
    spread:  { RB: 1, WR: 3, TE: 1 },   // 11
    pro:     { RB: 1, WR: 2, TE: 2 },   // 12
    power:   { RB: 2, WR: 1, TE: 2 },   // 22 (2nd RB as fullback)
    option:  { RB: 2, WR: 2, TE: 1 },   // 21
  },
  def: {
    d43:    { DL: 4, LB: 3, CB: 2 },
    d34:    { DL: 3, LB: 4, CB: 2 },
    nickel: { DL: 4, LB: 2, CB: 3 },
    d335:   { DL: 3, LB: 3, CB: 3 },
  },
};
export const personnelLabel = (kind, key) => Object.entries(PERSONNEL[kind][key]).map(([p, n]) => `${n} ${p}`).join(' · ');
// Starters at a position for this team's playbook (or the base template when base = true).
export function starterCount(team, pos, base = false) {
  if (base || !team.plan) return POSITIONS[pos][1];
  const o = PERSONNEL.off[team.plan.off], d = PERSONNEL.def[team.plan.def];
  if (o && pos in o) return o[pos];
  if (d && pos in d) return d[pos];
  return POSITIONS[pos][1];
}
export function starters(team, pos, base = false) {
  const n = starterCount(team, pos, base);
  const byId = team._byId || (team._byId = new Map(team.roster.map(p => [p.id, p])));
  return team.depth[pos].slice(0, n).map(id => byId.get(id)).filter(Boolean);
}
const avg = (arr) => (arr.length ? arr.reduce((s, p) => s + p.ovr, 0) / arr.length : 40);
const wavg = (pairs) => { let s = 0, w = 0; for (const [p, k] of pairs) { s += p.ovr * k; w += k; } return w ? s / w : 40; };

// Unit ratings from the players actually on the field in this team's playbook.
// Extra receivers help the pass game; extra blockers (TE/2nd RB) and bigger fronts help the run game.
export function units(team) {
  team._byId = null;
  const S = (pos) => starters(team, pos);
  const QB = avg(S('QB')), OL = avg(S('OL')), K = avg(S('K')), P = avg(S('P'));
  const rbs = S('RB'), wrs = S('WR'), tes = S('TE');
  const RB = rbs.length ? rbs[0].ovr : 40;
  const REC = wavg([...wrs.map(p => [p, 1]), ...tes.map(p => [p, 0.8]), ...rbs.slice(0, 1).map(p => [p, 0.25])]);
  const BLOCK = wavg([...S('OL').map(p => [p, 1]), ...tes.map(p => [p, 0.6]), ...rbs.slice(1).map(p => [p, 0.5])]);
  const targets = wrs.length + tes.length * 0.5, blockers = tes.length + rbs.length - 1;
  const option = team.plan && team.plan.off === 'option';
  const dls = S('DL'), lbs = S('LB'), cbs = S('CB'), ss = S('S');
  const COVER = wavg([...cbs.map(p => [p, 1]), ...ss.map(p => [p, 0.9]), ...lbs.map(p => [p, 0.25])]);
  const FRONT = wavg([...dls.map(p => [p, 1]), ...lbs.map(p => [p, 0.8]), ...ss.map(p => [p, 0.2])]);
  const box = dls.length + lbs.length, dbs = cbs.length + ss.length;
  const rushPass = wavg([...dls.map(p => [p, 1]), ...lbs.map(p => [p, 0.4])]);
  return {
    pass: QB * 0.45 + REC * 0.35 + BLOCK * 0.2 + (targets - 3.5) * 1.2,
    rush: (option ? RB * 0.3 + BLOCK * 0.4 + QB * 0.3 : RB * 0.4 + BLOCK * 0.45 + QB * 0.15) + (blockers - 1) * 1.2 - 2.3,   // centred so run and pass units average out the same
    passD: COVER * 0.65 + rushPass * 0.35 + (dbs - 4.5) * 1.2,
    rushD: FRONT * 0.8 + COVER * 0.2 + (box - 6.5) * 1.2,
    rushPass,
    K, P,
    ovr: baseOvr(team),
  };
}
// Overall team rating from the base lineup (independent of playbook), for rankings and expectations.
function baseOvr(team) {
  const S = (pos) => avg(starters(team, pos, true));
  return (S('QB') * 2 + S('RB') + S('WR') * 1.5 + S('TE') * 0.5 + S('OL') * 2 + S('DL') * 2 + S('LB') * 1.5 + S('CB') * 1.5 + S('S') + S('K') * 0.3) / 13.3;
}
