// League state: teams, schedule, standings, rankings, playoff, recruiting and the offseason.
import { TEAMS, POSITIONS, POS_ORDER, ROSTER_MAX, ROSTER_TARGET, CONFERENCES } from './teams.js?v=1796444901';
import { rng, makeRoster, autoDepth, repairDepth, units, clamp, gauss, makeName, pick, recruitPot } from './players.js?v=1796444901';
import { CAMPUS, STATE_LOC, miles, pickState, pairNoise } from './geo.js?v=1796444901';
import { simGame, OFFENSES, DEFENSES, DEFAULT_PLAN } from './sim.js?v=1796444901';

// Orient regular-season games so every team gets home games equal to half its schedule
// (6 of 12). Every team plays an even number of games, so an Euler circuit through the
// "who plays whom" graph gives each team exactly as many home games as road games.
function balanceHomeAway(games, r) {
  const reg = games.filter(g => g.kind === 'reg' && !g.neutral);
  const adj = {};
  reg.forEach((g, i) => { (adj[g.h] = adj[g.h] || []).push(i); (adj[g.a] = adj[g.a] || []).push(i); });
  for (const k in adj) adj[k] = shuffle(r, adj[k]);
  const used = new Array(reg.length).fill(false);
  const ptr = {};
  for (const start of shuffle(r, Object.keys(adj).map(Number))) {
    const stack = [start];
    while (stack.length) {
      const v = stack[stack.length - 1];
      const list = adj[v];
      let p = ptr[v] || 0;
      while (p < list.length && used[list[p]]) p++;
      ptr[v] = p;
      if (p === list.length) { stack.pop(); continue; }
      const g = reg[list[p]];
      used[list[p]] = true;
      const u = g.h === v ? g.a : g.h;
      g.a = v; g.h = u;                // travelling v -> u: u hosts
      stack.push(u);
    }
  }
}

const SAVE_KEY = 'cfb-coach-save-v1';
export const REG_WEEKS = 12;
export const RECRUIT_POINTS = 100;   // weekly base, scaled by prestige
export const BOARD_MAX = 30;   // uncommitted prospects you can chase at once

export class League {
  static create(userTeamId, coachName) {
    const L = new League();
    L.seed = (Math.random() * 2 ** 32) >>> 0;
    L.tick = 1;
    L.nextPid = 1;
    L.year = 2026;
    const r = L.r();
    L.teams = TEAMS.map(t => {
      const roster = makeRoster(r, L, t);
      const team = { id: t.id, prestige: t.prestige, roster, depth: autoDepth(roster), plan: null, elo: 1500 + (t.prestige - 70) * 12, history: [] };
      team.plan = aiPlan(team, r);
      return team;
    });
    L.user = { teamId: userTeamId, name: coachName || 'Coach', rep: clamp(TEAMS[userTeamId].prestige - 10, 30, 90), seasons: [], hotSeat: 0, titles: 0, jobs: [{ team: userTeamId, from: 2026 }] };
    L.history = [];   // champions per year
    L.startSeason();
    return L;
  }

  r() { return rng((this.seed ^ Math.imul(this.tick++, 2654435761)) >>> 0); }
  team(id) { return this.teams[id]; }
  meta(id) { return TEAMS[id]; }
  get userTeam() { return this.teams[this.user.teamId]; }

  // ---------------- Season ----------------
  startSeason() {
    const r = this.r();
    this.week = 1;
    this.phase = 'regular';           // regular | ccg | playoff | done | offseason
    this.games = [];                  // {id, week, h, a, neutral, kind, box, score}
    this.stats = {};                  // pid -> season stat totals
    this.news = [];
    this.newsLabel = null;
    for (const t of this.teams) { t.w = 0; t.l = 0; t.rw = 0; t.rl = 0; t.cw = 0; t.cl = 0; t.pf = 0; t.pa = 0; t.depth = repairDepth(t.depth, t.roster); t._byId = null; }
    this.makeSchedule(r);
    this.potV2 = true;
    this.schemeV2 = true;
    this.kpV2 = true;
    this._ret = null;
    this.recruits = makeRecruitClass(this, r);
    this.board = [];                  // user's recruit ids
    this.manualAlloc = false;
    this.rankings = this.computeRankings(true);
    this.preseasonRank = Object.fromEntries(this.rankings.map((id, i) => [id, i + 1]));
    // Expected wins (for job security) from preseason strength rank.
    for (const t of this.teams) t.expect = clamp(Math.round(11 - (this.preseasonRank[t.id] - 1) * (7 / 60)), 3, 11);
  }

  makeSchedule(r) {
    const ids = this.teams.map(t => t.id);
    const confOf = (id) => TEAMS[id].conf;
    let gid = 1;
    const add = (week, h, a, kind = 'reg', neutral = false) => this.games.push({ id: gid++, week, h, a, kind, neutral, box: null });
    // Weeks 1-3: non-conference (random matching, avoid same conference).
    for (let w = 1; w <= 3; w++) {
      let pool = shuffle(r, ids.slice());
      for (let tries = 0; tries < 50; tries++) {
        let ok = true;
        for (let i = 0; i < pool.length; i += 2) if (confOf(pool[i]) === confOf(pool[i + 1]) && confOf(pool[i]) !== 'IND') { ok = false; break; }
        if (ok) break;
        pool = shuffle(r, pool);
      }
      for (let i = 0; i < pool.length; i += 2) add(w, pool[i], pool[i + 1]);
    }
    // Weeks 4-12: 9 conference rounds (circle method). Notre Dame plays the ACC team on a bye.
    const confs = {};
    for (const id of ids) if (confOf(id) !== 'IND') (confs[confOf(id)] = confs[confOf(id)] || []).push(id);
    const nd = ids.find(id => confOf(id) === 'IND');
    for (const members of Object.values(confs)) {
      const list = shuffle(r, members.slice());
      if (list.length % 2) list.push(null);
      const n = list.length;
      for (let round = 0; round < 9; round++) {
        for (let i = 0; i < n / 2; i++) {
          const a = list[i], b = list[n - 1 - i];
          const week = 4 + round;
          if (a == null || b == null) { add(week, (a ?? b), nd); continue; }
          if ((round + i) % 2) add(week, a, b); else add(week, b, a);
        }
        list.splice(1, 0, list.pop()); // rotate all but the first
      }
    }
    // Notre Dame may have gaps (weeks without an ACC bye): fill against no one (bye) is fine.
    balanceHomeAway(this.games, r);
  }

  // Offensive/defensive playbooks are set before the season and locked once your first game is played.
  playbookLocked() { return this.games.some(g => g.box && (g.h === this.user.teamId || g.a === this.user.teamId)); }
  weekGames(week = this.week) { return this.games.filter(g => g.week === week); }
  userGames() { return this.games.filter(g => g.h === this.user.teamId || g.a === this.user.teamId); }
  nextUserGame() { return this.userGames().find(g => !g.box); }

  // Simulate the current week (all games), then advance.
  simWeek() {
    if (this.phase === 'done' || this.phase === 'offseason') return null;
    const r = this.r();
    // News covers only the week being simmed: clear last week's.
    this.news = [];
    this.newsLabel = this.phase === 'regular' ? `Week ${this.week}` : this.phase === 'ccg' ? 'Championship week' : (['', 'Playoff first round', 'Quarterfinals', 'Semifinals', 'National Championship'][this.round] || 'Playoffs');
    const games = this.weekGames().filter(g => !g.box);
    const preRank = (id) => this.rankOf(id);   // rankings going into the week
    for (const g of games) this.playGame(g, r);
    // Upsets: a Top 25 team loses to an unranked team, or to a team ranked 8+ spots lower.
    for (const g of games) {
      const hw = g.score[0] > g.score[1];
      const W = hw ? g.h : g.a, Lo = hw ? g.a : g.h;
      const rw = preRank(W), rl = preRank(Lo);
      if (rl <= 25 && (rw > 25 || rw - rl >= 8)) {
        const tag = (id, rk) => `${rk <= 25 ? `#${rk} ` : 'Unranked '}${TEAMS[id].name}`;
        const sc = `${Math.max(...g.score)}-${Math.min(...g.score)}`;
        this.news.push(`🚨 Upset: ${tag(W, rw)} beat ${tag(Lo, rl)} ${sc}${g.overtimes ? ' (OT)' : ''}.`);
      }
    }
    // Recruiting runs through the postseason; every prospect has signed by the title game.
    const finalWeek = this.phase === 'playoff' && this.round === 4;
    this.recruitingWeek(r);
    if (finalWeek) this.signingDay(r, true);
    this.rankings = this.computeRankings();
    const played = games;
    this.advanceWeek();
    return played;
  }

  playGame(g, r) {
    const H = this.teams[g.h], A = this.teams[g.a];
    const box = simGame(H, A, r, { neutral: g.neutral });
    g.box = compactBox(box);
    g.score = [box.score.h, box.score.a];
    const hw = box.score.h > box.score.a;
    const W = hw ? H : A, Lo = hw ? A : H;
    if (g.kind === 'reg') {
      W.w++; Lo.l++; W.rw++; Lo.rl++;
      if (TEAMS[g.h].conf === TEAMS[g.a].conf && TEAMS[g.h].conf !== 'IND') { W.cw++; Lo.cl++; }
    } else { W.w++; Lo.l++; }
    H.pf += box.score.h; H.pa += box.score.a; A.pf += box.score.a; A.pa += box.score.h;
    // Elo with margin of victory.
    const diff = Math.abs(box.score.h - box.score.a);
    const exp = 1 / (1 + 10 ** ((Lo.elo - W.elo) / 400));
    const k = 30 * Math.log(diff + 1) * 0.6;
    W.elo += k * (1 - exp); Lo.elo -= k * (1 - exp);
    // Season stats.
    for (const line of Object.values(box.players)) {
      const s = this.stats[line.id] = this.stats[line.id] || { id: line.id, team: line.side === 'h' ? g.h : g.a, g: 0 };
      s.g++;
      for (const [k2, v] of Object.entries(line)) if (typeof v === 'number' && k2 !== 'id') s[k2] = (k2 === 'long' ? Math.max(s[k2] || 0, v) : (s[k2] || 0) + v);
    }
  }

  advanceWeek() {
    if (this.phase === 'regular') {
      if (this.week < REG_WEEKS) { this.week++; return; }
      this.setupConfChampionships();
      return;
    }
    if (this.phase === 'ccg') { this.setupPlayoff(); return; }
    if (this.phase === 'playoff') { this.advancePlayoff(); }
  }

  confStandings(conf) {
    const ids = this.teams.filter(t => TEAMS[t.id].conf === conf).map(t => t.id);
    const rank = Object.fromEntries(this.rankings.map((id, i) => [id, i]));
    return ids.sort((a, b) => {
      const A = this.teams[a], B = this.teams[b];
      return (B.cw - B.cl) - (A.cw - A.cl) || (B.w - B.l) - (A.w - A.l) || rank[a] - rank[b];
    });
  }

  setupConfChampionships() {
    this.phase = 'ccg';
    this.week = 13;
    let gid = Math.max(...this.games.map(g => g.id)) + 1;
    for (const conf of ['SEC', 'B1G', 'ACC', 'B12']) {
      const [a, b] = this.confStandings(conf);
      this.games.push({ id: gid++, week: 13, h: a, a: b, kind: 'ccg', conf, neutral: true, box: null });
    }
  }

  // 12-team playoff: four conference champions guaranteed, seeded by ranking; top four seeds get byes.
  setupPlayoff() {
    const champs = this.games.filter(g => g.kind === 'ccg').map(g => (g.score[0] > g.score[1] ? g.h : g.a));
    this.champs = champs;
    this.rankings = this.computeRankings();
    const field = [...champs];
    for (const id of this.rankings) { if (field.length >= 12) break; if (!field.includes(id)) field.push(id); }
    const rank = Object.fromEntries(this.rankings.map((id, i) => [id, i]));
    // Seeds 1-4: the four highest-ranked conference champions; 5-12: everyone else by ranking.
    const topChamps = champs.slice().sort((a, b) => rank[a] - rank[b]);
    const rest = field.filter(id => !topChamps.includes(id)).sort((a, b) => rank[a] - rank[b]);
    this.seeds = [...topChamps, ...rest];
    this.phase = 'playoff';
    this.week = 14;
    this.round = 1;
    let gid = Math.max(...this.games.map(g => g.id)) + 1;
    const s = this.seeds;
    for (const [hi, lo] of [[4, 11], [5, 10], [6, 9], [7, 8]]) this.games.push({ id: gid++, week: 14, h: s[hi], a: s[lo], kind: 'cfp', round: 1, seedH: hi + 1, seedA: lo + 1, neutral: false, box: null });
    this.news.push(`The playoff field is set. ${TEAMS[s[0]].name} is the No. 1 seed.`);
  }

  advancePlayoff() {
    const winner = (g) => (g.score[0] > g.score[1] ? g.h : g.a);
    const seedOf = (id) => this.seeds.indexOf(id) + 1;
    let gid = Math.max(...this.games.map(g => g.id)) + 1;
    const cur = this.games.filter(g => g.kind === 'cfp' && g.round === this.round);
    if (this.round === 1) {
      // Quarterfinals: 1 v 8/9 winner, 2 v 7/10, 3 v 6/11, 4 v 5/12.
      const w = cur.map(winner); // order: 5v12, 6v11, 7v10, 8v9
      const pairs = [[this.seeds[0], w[3]], [this.seeds[1], w[2]], [this.seeds[2], w[1]], [this.seeds[3], w[0]]];
      this.round = 2; this.week = 15;
      for (const [a, b] of pairs) this.games.push({ id: gid++, week: 15, h: a, a: b, kind: 'cfp', round: 2, seedH: seedOf(a), seedA: seedOf(b), neutral: true, box: null });
    } else if (this.round === 2) {
      const w = cur.map(winner);
      this.round = 3; this.week = 16;
      for (const [a, b] of [[w[0], w[3]], [w[1], w[2]]]) this.games.push({ id: gid++, week: 16, h: a, a: b, kind: 'cfp', round: 3, seedH: seedOf(a), seedA: seedOf(b), neutral: true, box: null });
    } else if (this.round === 3) {
      const w = cur.map(winner);
      this.round = 4; this.week = 17;
      this.games.push({ id: gid++, week: 17, h: w[0], a: w[1], kind: 'cfp', round: 4, seedH: seedOf(w[0]), seedA: seedOf(w[1]), neutral: true, box: null });
    } else {
      this.champion = winner(cur[0]);
      this.phase = 'done';
      this.endOfSeason();
    }
  }

  // Poll: Elo plus record, so undefeated teams climb.
  computeRankings(preseason = false) {
    const score = (t) => preseason ? units(t).ovr * 10 + t.prestige * 2 : t.elo + 22 * (t.w - 1.4 * t.l);
    return this.teams.slice().sort((a, b) => score(b) - score(a)).map(t => t.id);
  }
  rankOf(id) { return this.rankings.indexOf(id) + 1; }

  // ---------------- Recruiting ----------------
  weeklyPoints() { return Math.round(RECRUIT_POINTS * (0.8 + this.userTeam.prestige / 250)); }
  openSpots(teamId) {
    const t = this.teams[teamId];
    // Seniors plus juniors good enough that they'll likely declare for the draft.
    const leaving = t.roster.filter(p => p.yr >= 4 || (p.yr === 3 && p.ovr >= 88)).length;
    return Math.max(0, Math.min(25, ROSTER_TARGET - t.roster.length + leaving));
  }
  userCommits() { return this.recruits.filter(c => c.commit === this.user.teamId); }

  // Committed prospects (to you or anyone else) drop off the board so the slot frees up.
  // Your own commits move to "My class". Prospects who commit elsewhere stay on the board
  // (marked) until you remove them; they don't count toward the board limit or get points.
  pruneBoard() {
    this.board = this.board.filter(id => { const c = this.recruits.find(x => x.id === id); return c && c.commit !== this.user.teamId; });
    const n = this.activeBoard().length;
    if (n !== this._activeN) { this._activeN = n; this.boardChanged(); }
  }
  // Points never move on their own when the board changes; the only automatic split is week 1 (see recruitingWeek).
  boardChanged() {}
  spreadAlloc() {
    const act = this.activeBoard(), W = this.weeklyPoints();
    if (!act.length) return;
    const base = Math.floor(W / act.length), extra = W - base * act.length;
    act.forEach((c, i) => { c.alloc = base + (i < extra ? 1 : 0); });
  }
  addToBoard(id) {
    this.pruneBoard();
    if (this.board.includes(id) || this.activeBoard().length >= BOARD_MAX) return false;
    this.board.push(id);
    const c = this.recruits.find(x => x.id === id);
    if (c) {
      c.alloc = 0;
    }
    return true;
  }
  removeFromBoard(id) { this.board = this.board.filter(x => x !== id); this.boardChanged(); }
  // Points: you choose exactly how many of your weekly points each board recruit gets.
  activeBoard() { return this.board.map(id => this.recruits.find(x => x.id === id)).filter(x => x && x.commit == null); }
  allocated() { return this.activeBoard().reduce((s, c) => s + (c.alloc || 0), 0); }
  pointsLeft() { return this.weeklyPoints() - this.allocated(); }
  setAlloc(id, v) {
    const c = this.recruits.find(x => x.id === id);
    if (!c || c.commit != null) return;
    this.manualAlloc = true;
    const max = (c.alloc || 0) + this.pointsLeft();
    c.alloc = clamp(Math.round(v), 0, max);
  }
  // Older saves used 1-3 effort weights: convert to a points split once.
  migrateAlloc() {
    const act = this.activeBoard();
    if (!act.length || act.every(c => c.alloc != null)) return;
    const tot = act.reduce((s, c) => s + (c.effort || 1), 0);
    for (const c of act) c.alloc = Math.floor(this.weeklyPoints() * (c.effort || 1) / tot);
  }

  // How much a recruit likes a school beyond prestige: closeness to home, a path to playing time,
  // and his own taste (random per recruit and school). Roughly 0.55 (far, buried, cold) to 2.1 (home, open, keen).
  fitInfo(teamId, c) {
    const camp = CAMPUS[TEAMS[teamId].short], home = STATE_LOC[c.state] || STATE_LOC.TX;
    const mi = Math.round(miles(camp, home));
    const distF = 0.8 + 0.5 * Math.max(0, 1 - mi / 1500) + (camp[2] === c.state ? 0.1 : 0);
    // Young players (FR/SO now) still on campus in his 2nd year whose ceiling is at least as high as his.
    const ret = this.returning(teamId, c.pos);
    const ahead = ret.filter(pot => pot >= c.pot - 1).length, n = POSITIONS[c.pos][1];
    const ptF = ahead < n ? 1.25 : ahead === n ? 1.0 : Math.max(0.7, 1 - 0.1 * (ahead - n));
    const taste = 0.8 + 0.4 * pairNoise(c.id, teamId, (this.seed || 0) + this.year);
    return { mi, ahead, n, depth: ahead < n ? 'open' : ahead === n ? 'battle' : 'crowded', fit: distF * ptF * taste };
  }
  fit(teamId, c) {
    if (c._f && c._f[0] === teamId) return c._f[1];
    const f = this.fitInfo(teamId, c).fit;
    c._f = [teamId, f];
    return f;
  }
  returning(teamId, pos) {
    this._ret = this._ret || {};
    const k = teamId + ':' + pos;
    return this._ret[k] || (this._ret[k] = this.teams[teamId].roster.filter(p => p.pos === pos && p.yr <= 2).map(p => p.pot));
  }

  // User interest vs. the recruit's leading other suitor: share in 0..1.
  // Elite recruits cost more effort, and a big prestige gap to their favourite makes them much harder to flip.
  interest(c, extraPts = 0) {
    const myP = this.userTeam.prestige, theirP = c.aiTeam >= 0 ? this.teams[c.aiTeam].prestige : 55;
    const gap = clamp((myP / theirP) ** (c.stars * 0.8), 0.15, 1.1);
    const userPull = (pullFor(myP, c) * 20 * STAR_DEMAND[c.stars] * this.fit(this.user.teamId, c) + (c.userPts + extraPts) / STAR_COST[c.stars]) * gap;
    const total = userPull + c.aiPull;
    return total ? userPull / total : 0;
  }

  // AI class sizes are limited: if a recruit's favourite is full, his next suitor takes over.
  aiCommitsFor(teamId) { return this.recruits.filter(c => c.commit === teamId).length; }
  commitName(c) { return c.commit === -1 ? 'a non-P4 school' : TEAMS[c.commit].name; }
  ensureSuitorHasRoom(c, r) {
    const full = (id) => this.aiCommitsFor(id) >= this.openSpots(id);
    if (!full(c.aiTeam)) return;
    const choice = chooseSuitor(this, c, r, (t) => t.id !== this.user.teamId && !full(t.id));
    if (choice) { c.aiTeam = choice.id; c.aiPull = choice.pull; }
    else c.aiTeam = -1;   // every Power 4 class is full: he signs with a non-P4 program
  }

  recruitingWeek(r) {
    // Each board recruit gets the points you assigned him (unassigned points are wasted).
    this.migrateAlloc();
    // Week 1 only: if you haven't assigned any points yourself, they're split evenly across your board.
    if (this.phase === 'regular' && this.week === 1 && !this.manualAlloc) this.spreadAlloc();
    for (const c of this.activeBoard()) c.userPts += c.alloc || 0;
    this.manualAlloc = true;
    // Commitments: as the season goes on, recruits pick a side.
    const spots = this.openSpots(this.user.teamId);
    for (const c of this.recruits) {
      if (c.commit != null) continue;
      const wk = this.phase === 'regular' ? this.week : this.phase === 'ccg' ? REG_WEEKS + 1 : REG_WEEKS + 1 + this.round;
      const p = 0.02 + wk * 0.014;
      if (r() > p) continue;
      const share = this.interest(c);
      if (share > 0.55 && this.board.includes(c.id) && this.userCommits().length < spots) {
        c.commit = this.user.teamId;
        this.news.push(`⭐ ${'★'.repeat(c.stars)} ${c.pos} ${c.n} committed to ${TEAMS[this.user.teamId].name}!`);
      } else if (share < 0.45 || !this.board.includes(c.id)) {
        this.ensureSuitorHasRoom(c, r);
        c.commit = c.aiTeam;
        if (this.board.includes(c.id)) this.news.push(`❌ Board recruit ${'★'.repeat(c.stars)} ${c.pos} ${c.n} committed to ${this.commitName(c)}.`);
      }
    }
    this.pruneBoard();
  }

  // National signing day: everyone remaining signs. Then classes are added to rosters in the offseason.
  signingDay(r, announce = false) {
    const spots = this.openSpots(this.user.teamId);
    for (const c of this.recruits) {
      if (c.commit != null) continue;
      if (this.board.includes(c.id) && this.interest(c) > 0.5 && this.userCommits().length < spots) {
        c.commit = this.user.teamId;
        if (announce) this.news.push(`✍️ ${'★'.repeat(c.stars)} ${c.pos} ${c.n} signed with ${TEAMS[this.user.teamId].name}!`);
      } else {
        this.ensureSuitorHasRoom(c, r); c.commit = c.aiTeam;
        if (announce && this.board.includes(c.id)) this.news.push(`❌ Board recruit ${'★'.repeat(c.stars)} ${c.pos} ${c.n} signed with ${this.commitName(c)}.`);
      }
    }
    if (announce) this.news.push('📝 National Signing Day: every remaining recruit has signed.');
  }

  // ---------------- End of season & offseason ----------------
  endOfSeason() {
    const u = this.userTeam;
    const madePO = this.seeds.includes(u.id);
    const won = this.champion === u.id;
    const confChamp = (this.champs || []).includes(u.id);
    const summary = { year: this.year, team: u.id, w: u.w, l: u.l, rw: u.rw, expect: u.expect, rank: this.rankOf(u.id), playoff: madePO, champion: won, confChamp };
    this.user.seasons.push(summary);
    if (won) this.user.titles++;
    this.history.push({ year: this.year, champion: this.champion, heisman: this.heisman() });
    for (const t of this.teams) t.history.push({ year: this.year, w: t.w, l: t.l, rank: this.rankOf(t.id) });
  }

  heisman() {
    let best = null, bs = -1;
    for (const s of Object.values(this.stats)) {
      const t = this.teams[s.team];
      const v = (s.pyd || 0) * 0.025 + (s.ptd || 0) * 4 - (s.int || 0) * 3 + (s.ryd || 0) * 0.05 + (s.rtd || 0) * 5 + (s.recyd || 0) * 0.04 + (s.rectd || 0) * 4 + t.w * 4;
      if (v > bs) { bs = v; best = s; }
    }
    if (!best) return null;
    const p = this.teams[best.team].roster.find(x => x.id === best.id);
    return p ? { name: p.n, pos: p.pos, team: best.team, line: statLine(best) } : null;
  }

  // Runs the whole offseason; returns a report for the UI (job status, offers, departures, class).
  runOffseason() {
    const r = this.r();
    this.signingDay(r);
    const report = { year: this.year, departures: [], classes: {}, offers: [], fired: false };
    const u = this.userTeam;
    const s = this.user.seasons[this.user.seasons.length - 1];

    // Prestige moves with results vs expectations and postseason success.
    for (const t of this.teams) {
      const delta = (t.rw - t.expect) * 1.1 + (this.champion === t.id ? 5 : 0) + ((this.seeds || []).includes(t.id) ? 1.5 : 0) + (70 - t.prestige) * 0.06;
      t.prestige = clamp(Math.round(t.prestige + delta), 35, 99);
    }
    // Coach reputation and job security.
    const perf = (s.rw - s.expect) + (s.playoff ? 2 : 0) + (s.champion ? 5 : 0) + (s.confChamp ? 1 : 0);
    this.user.rep = clamp(Math.round(this.user.rep + perf * 2.5), 10, 100);
    this.user.hotSeat = perf < -1 ? this.user.hotSeat + (perf < -3 ? 2 : 1) : Math.max(0, this.user.hotSeat - 1);
    report.perf = perf;
    report.hotSeat = this.user.hotSeat;
    if (this.user.hotSeat >= 2) { report.fired = true; }

    // Players leave: seniors graduate, some elite juniors declare for the draft.
    for (const t of this.teams) {
      const leaving = t.roster.filter(p => p.yr >= 4 || (p.yr === 3 && p.ovr >= 88 && r() < 0.6));
      if (t.id === u.id) report.departures = leaving.map(p => ({ n: p.n, pos: p.pos, ovr: p.ovr, yr: p.yr, draft: p.yr === 3 }));
      t.roster = t.roster.filter(p => !leaving.includes(p));
      // Progression for returning players.
      if (t.id === u.id) report.training = t.roster.map(p => ({ id: p.id, n: p.n, pos: p.pos, yr: p.yr, from: p.ovr, pot: p.pot }));
      for (const p of t.roster) {
        // Players close a big chunk of the gap to their potential each year and never pass it.
        const gap = Math.max(0, p.pot - p.ovr);
        const grow = gap * (0.38 + r() * 0.22) + gauss(r) * 1 + (t.prestige - 70) * 0.03;
        p.ovr = clamp(Math.round(p.ovr + Math.max(0, grow)), 35, p.pot);
        p.yr++;
      }
    }
    if (report.training) for (const x of report.training) { const p = u.roster.find(q => q.id === x.id); x.to = p ? p.ovr : x.from; }
    // Signed classes join as freshmen.
    for (const c of this.recruits) {
      if (c.commit == null || c.commit < 0) continue;
      const t = this.teams[c.commit];
      if (t.roster.length >= ROSTER_MAX) continue;
      if ((c.pos === 'K' || c.pos === 'P') && t.roster.some(p => p.pos === c.pos)) { trimSpecialists(t, c, this); continue; }
      t.roster.push({ id: this.nextPid++, n: c.n, pos: c.pos, yr: 1, ovr: c.ovr, pot: c.pot, stars: c.stars });
      (report.classes[c.commit] = report.classes[c.commit] || []).push(c);
    }
    // Transfer portal fills any position below its minimum (quality tracks program prestige).
    report.transfers = [];
    for (const t of this.teams) {
      for (const pos of POS_ORDER) {
        const need = POSITIONS[pos][0] - t.roster.filter(p => p.pos === pos).length;
        for (let i = 0; i < need; i++) {
          const ovr = clamp(Math.round(58 + t.prestige * 0.16 + gauss(r) * 5), 45, 88);
          const p = { id: this.nextPid++, n: makeName(r), pos, yr: 2 + Math.floor(r() * 3), ovr, pot: clamp(ovr + Math.round(r() * 5), ovr, 99), stars: 0, portal: true };
          t.roster.push(p);
          if (t.id === u.id) report.transfers.push(p);
        }
      }
      t.depth = repairDepth(t.id === u.id ? t.depth : null, t.roster);
      if (t.id !== u.id) { t.depth = autoDepth(t.roster); t.plan = aiPlan(t, r); }
    }
    // Class rankings (by average stars, weighted by count).
    report.classRank = Object.entries(report.classes).map(([id, cl]) => [+id, cl.reduce((s2, c) => s2 + c.stars ** 2, 0)]).sort((a, b) => b[1] - a[1]).map(x => x[0]);

    // Coaching carousel: underperforming programs open up. Offers depend on your reputation.
    const openings = this.teams.filter(t => t.id !== u.id && (t.rw < t.expect - 2 || r() < 0.06));
    for (const t of openings) {
      if (t.prestige <= this.user.rep + 12 || report.fired) report.offers.push(t.id);
    }
    if (report.fired) report.offers = this.teams.filter(t => t.id !== u.id && t.prestige < Math.max(50, this.user.rep)).sort(() => r() - 0.5).slice(0, 3).map(t => t.id);
    report.offers = report.offers.sort((a, b) => this.teams[b].prestige - this.teams[a].prestige).slice(0, 4);
    this.offseason = report;
    this.phase = 'offseason';
    return report;
  }

  // Accept a job (or stay with -1). Then the next season starts.
  finishOffseason(newTeamId = -1) {
    if (newTeamId >= 0) {
      this.user.teamId = newTeamId;
      this.user.hotSeat = 0;
      this.user.jobs.push({ team: newTeamId, from: this.year + 1 });
      this.userTeam.depth = autoDepth(this.userTeam.roster);
    }
    this.year++;
    this.offseason = null;
    this.startSeason();
  }

  // ---------------- Persistence ----------------
  save() {
    try {
      const data = JSON.stringify(this, (k, v) => (k.startsWith('_') ? undefined : v));   // _caches are rebuilt
      localStorage.setItem(SAVE_KEY, data);
      return data.length;
    } catch (e) { return 0; }
  }
  static load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const L = Object.assign(new League(), JSON.parse(raw));
      // Older saves had lopsided home/away splits: re-balance if the season hasn't started.
      if (L.phase === 'regular' && L.games.every(g => !g.box)) balanceHomeAway(L.games, Math.random);
      L.pruneBoard();
      L.migrateAlloc();
      // One kicker and one punter per team: keep the best of each.
      if (!L.kpV2) { for (const t of L.teams) { for (const pos of ['K', 'P']) { const ps = t.roster.filter(p => p.pos === pos).sort((a, b) => b.ovr - a.ovr); t.roster = t.roster.filter(p => p.pos !== pos || p === ps[0]); } t._byId = null; t.depth = repairDepth(t.id === L.user.teamId ? t.depth : null, t.roster); } L.kpV2 = true; }
      // v2 potentials: older saves handed out A+ ceilings far too freely.
      // v2 schemes: AI coaches re-pick playbooks under the personnel model.
      if (!L.schemeV2) { const r = Math.random; for (const t of L.teams) if (t.id !== L.user.teamId) t.plan = aiPlan(t, r); L.schemeV2 = true; }
      if (!L.potV2) {
        const r = Math.random;
        for (const c of L.recruits) c.pot = recruitPot(r, c.stars, c.ovr);
        for (const t of L.teams) for (const p of t.roster) p.pot = clamp(Math.min(p.pot, p.ovr + 12 - (p.yr - 1) * 2.5), p.ovr, 99);
        L.potV2 = true;
      }
      return L;
    } catch (e) { return null; }
  }
  static clear() { try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } }
}

// ---------------- Helpers ----------------
function shuffle(r, a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// AI picks schemes that fit its roster.
// AI coaches pick the playbook that best fits their roster (with a little personality).
export function aiPlan(team, r) {
  const saved = team.plan;
  const tryPlan = (plan) => { team.plan = plan; const u = units(team); team.plan = saved; return u; };
  let off = 'pro', bo = -1e9;
  for (const [k, o] of Object.entries(OFFENSES)) {
    const u = tryPlan({ ...DEFAULT_PLAN, off: k });
    const sc = (u.pass - 80.5) * o.passRate + (u.rush - 80.8) * (1 - o.passRate) + gauss(r) * 0.8;
    if (sc > bo) { bo = sc; off = k; }
  }
  let def = 'd43', bd = -1e9;
  for (const k of Object.keys(DEFENSES)) {
    const u = tryPlan({ ...DEFAULT_PLAN, def: k });
    const sc = u.passD * 0.5 + u.rushD * 0.5 + gauss(r) * 0.8 - (k === 'd335' ? 0.3 : 0);
    if (sc > bd) { bd = sc; def = k; }
  }
  return { off, def, tempo: Math.floor(r() * 3), fourth: Math.floor(r() * 3), blitz: def === 'd335' ? 2 : Math.floor(r() * 3) };
}

// How much a program's prestige appeals to a recruit (stars matter: elite recruits want elite programs).
function pullFor(prestige, c) { return (prestige / 100) ** (1 + c.stars * 0.4); }
// How hard the competition fights for each star level.
const STAR_DEMAND = { 5: 1, 4: 0.8, 3: 0.55, 2: 0.35 };
const STAR_COST = { 5: 6, 4: 2.5, 3: 1.6, 2: 1 };
// Pick an AI suitor weighted toward prestige (more so for higher-star recruits).
function chooseSuitor(L, c, r, ok = () => true) {
  const stars = c.stars;
  const cands = L.teams.filter(ok);
  if (!cands.length) return null;
  const fits = cands.map(t => L.fit(t.id, c));
  const w = cands.map((t, i) => (t.prestige / 100) ** (stars * 2.2) * fits[i] ** 2);
  let x = r() * w.reduce((a, b) => a + b, 0), i = 0;
  for (; i < cands.length - 1; i++) { x -= w[i]; if (x <= 0) break; }
  const t = cands[i];
  return { id: t.id, pull: pullFor(t.prestige, { stars }) * (0.6 + r() * 0.8) * 40 * STAR_DEMAND[stars] * fits[i] };
}

// A national recruiting class (~1,500 prospects). Each has an AI favourite and that suitor's pull.
function makeRecruitClass(L, r) {
  // Pool sized to ~1.3x the open Power 4 scholarships so the best programs fill up and the rest sign elsewhere.
  const spots = L.teams.reduce((s2, t) => s2 + L.openSpots(t.id), 0);
  const k = (spots * 1.3) / 1250;
  const counts = { 5: Math.round(30 * k), 4: Math.round(300 * k), 3: Math.round(650 * k), 2: Math.round(270 * k) };
  const posWeights = POS_ORDER.map(p => [p, POSITIONS[p][0]]);
  const totalW = posWeights.reduce((s, [, w]) => s + w, 0);
  const out = [];
  let id = 1;
  for (const [stars, n] of Object.entries(counts)) {
    const st = +stars;
    for (let i = 0; i < n; i++) {
      let x = r() * totalW, pos = 'QB';
      for (const [p, w] of posWeights) { x -= w; if (x <= 0) { pos = p; break; } }
      const ovr = Math.round(({ 5: 76, 4: 68, 3: 60, 2: 52 })[st] + r() * 8);
      const pot = recruitPot(r, st, ovr);
      const c = { id: id++, n: makeName(r), pos, stars: st, ovr, pot, state: pickState(r), aiTeam: -1, aiPull: 0, userPts: 0, alloc: 0, commit: null };
      // Top prospects draw several suitors; the strongest leads. Suitors favour nearby schools with playing time.
      let s = null;
      for (let k = 0; k < ({ 5: 3, 4: 2, 3: 1, 2: 1 })[st]; k++) { const c2 = chooseSuitor(L, c, r, (t) => t.id !== L.user.teamId); if (!s || c2.pull > s.pull) s = c2; }
      c.aiTeam = s.id; c.aiPull = s.pull;
      out.push(c);
    }
  }
  // National rank by stars then ovr+pot.
  out.sort((a, b) => b.stars - a.stars || (b.ovr + b.pot) - (a.ovr + a.pot));
  out.forEach((c, i) => { c.rank = i + 1; });
  return out;
}

// A signed K/P joins only if he's better than the incumbent, who then leaves (one of each per team).
function trimSpecialists(t, c, L) {
  const cur = t.roster.find(p => p.pos === c.pos);
  if (cur && c.ovr <= cur.ovr && cur.yr < 4) return;
  t.roster = t.roster.filter(p => p !== cur);
  t.roster.push({ id: L.nextPid++, n: c.n, pos: c.pos, yr: 1, ovr: c.ovr, pot: c.pot, stars: c.stars });
}

function compactBox(b) {
  return { q: b.q, ot: b.ot || null, team: b.team, players: Object.values(b.players).filter(p => p.att || p.car || p.rec || p.sack || p.defint || p.fga), score: [b.score.h, b.score.a] };
}

export function statLine(s) {
  if (s.att) return `${s.cmp}/${s.att}, ${s.pyd} yds, ${s.ptd || 0} TD, ${s.int || 0} INT${s.car ? ` · ${s.ryd} rush` : ''}`;
  if (s.car) return `${s.car} car, ${s.ryd} yds, ${s.rtd || 0} TD`;
  if (s.rec) return `${s.rec} rec, ${s.recyd} yds, ${s.rectd || 0} TD`;
  if (s.sack || s.defint) return `${s.sack || 0} sacks, ${s.defint || 0} INT`;
  return '';
}

export { OFFENSES, DEFENSES, DEFAULT_PLAN, CONFERENCES };
