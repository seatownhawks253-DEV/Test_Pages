/**
 * Regression checks for the regular-season slate.
 * Games are identified by ESPN id. A team pairing is not unique.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/league.js"), "utf8"), { window });
const audit = window.League.auditSlate;
let failed = 0;

function check(name, condition) {
  if (condition) {
    console.log(`ok ${name}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${name}`);
}

function game(id, home, away, status, extra) {
  return Object.assign({ id, home, away, status: status || "pre", postponed: false, neutral: false }, extra || {});
}

const rematch = audit({
  schedules: {
    SEA: [game("1", "SF", "SEA", "post"), game("2", "SEA", "SF", "pre")],
    SF: [game("1", "SF", "SEA", "post"), game("2", "SEA", "SF", "pre")],
  },
  completed: [{ id: "1", home: "SF", away: "SEA", homeScore: 27, awayScore: 7 }],
  scoreboard: [
    { id: "1", status: "post", neutral: false, home: "SF", away: "SEA" },
    { id: "2", status: "pre", neutral: true, home: "SEA", away: "SF" },
  ],
  expectedGames: 2,
});
check("divisional rematch stays on the slate", rematch.remaining.length === 1 && rematch.remaining[0].id === "2");
check("neutral site follows the remaining game id", rematch.remaining[0].neutral === true);
check("completed plus remaining equals the slate", rematch.issues.length === 0 && rematch.byTeam.SEA.completed + rematch.byTeam.SEA.remaining === 2);

const bothOpen = audit({
  schedules: {
    SEA: [game("a", "SF", "SEA", "pre"), game("b", "SEA", "SF", "pre")],
    SF: [game("a", "SF", "SEA", "pre"), game("b", "SEA", "SF", "pre")],
  },
  completed: [],
  scoreboard: [
    { id: "a", status: "pre", neutral: false, home: "SF", away: "SEA" },
    { id: "b", status: "pre", neutral: true, home: "SEA", away: "SF" },
  ],
  expectedGames: 2,
});
const bothIds = bothOpen.remaining.map((item) => item.id).sort().join(",");
check("both meetings of a pair are kept", bothIds === "a,b");
check("each meeting keeps its own neutral flag", bothOpen.remaining.find((item) => item.id === "a").neutral === false && bothOpen.remaining.find((item) => item.id === "b").neutral === true);

const staleSchedule = audit({
  schedules: {
    SEA: [game("9", "SEA", "SF", "post")],
    SF: [game("9", "SEA", "SF", "post")],
  },
  completed: [],
  scoreboard: [{ id: "9", status: "pre", neutral: false, home: "SEA", away: "SF" }],
  expectedGames: 1,
});
check("scoreboard status wins over a stale schedule", staleSchedule.remaining.length === 1 && staleSchedule.remaining[0].id === "9" && staleSchedule.issues.length === 0);

const missing = audit({
  schedules: {
    SEA: [game("1", "SEA", "ARI", "post"), game("2", "SF", "SEA", "post")],
  },
  completed: [{ id: "1", home: "SEA", away: "ARI", homeScore: 20, awayScore: 10 }],
  scoreboard: [{ id: "1", status: "post", home: "SEA", away: "ARI" }],
  expectedGames: 2,
});
check("a final with no result is not treated as remaining", missing.remaining.length === 0 && missing.byTeam.SEA.missing === 1);
check("a missing result is flagged", missing.issues.some((text) => text.startsWith("SEA") && text.includes("missing a result")));

const duplicate = audit({
  schedules: {
    SEA: [game("4", "SEA", "LAR", "pre"), game("4", "SEA", "LAR", "pre")],
    LAR: [game("4", "SEA", "LAR", "pre")],
  },
  completed: [],
  scoreboard: [{ id: "4", status: "pre", neutral: false, home: "SEA", away: "LAR" }],
  expectedGames: 1,
});
check("the same id is one remaining game", duplicate.remaining.length === 1 && duplicate.remaining[0].id === "4");
check("a repeated id is recorded", duplicate.duplicates.some((item) => item.abbr === "SEA" && item.id === "4"));
check("a repeated id is flagged", duplicate.issues.some((text) => text.includes("lists game 4 more than once")));

const postponed = audit({
  schedules: {
    SEA: [game("1", "SEA", "ARI", "post"), game("5", "SEA", "LAR", "pre", { postponed: true })],
  },
  completed: [{ id: "1", home: "SEA", away: "ARI", homeScore: 24, awayScore: 20 }],
  scoreboard: [
    { id: "1", status: "post", home: "SEA", away: "ARI" },
    { id: "5", status: "pre", postponed: true, home: "SEA", away: "LAR" },
  ],
  expectedGames: 2,
});
check("a postponed game is not simulated as remaining", postponed.remaining.length === 0 && postponed.postponed.indexOf("5") !== -1);
check("a postponed game still counts toward the slate", postponed.byTeam.SEA.completed + postponed.byTeam.SEA.remaining + postponed.byTeam.SEA.live + postponed.byTeam.SEA.postponed === 2 && !postponed.issues.some((text) => text.startsWith("SEA")));

const tied = audit({
  schedules: {
    SEA: [game("7", "SEA", "SF", "post")],
    SF: [game("7", "SEA", "SF", "post")],
  },
  completed: [{ id: "7", home: "SEA", away: "SF", homeScore: 17, awayScore: 17 }],
  scoreboard: [{ id: "7", status: "post", home: "SEA", away: "SF" }],
  standings: {
    SEA: { wins: 1, losses: 0, ties: 0, summary: "1-0" },
    SF: { wins: 0, losses: 0, ties: 1, summary: "0-0-1" },
  },
  expectedGames: 1,
});
check("a tie is completed and not remaining", tied.ties.indexOf("7") !== -1 && tied.remaining.length === 0);
check("a tie that standings omit is flagged", tied.discrepancies.some((item) => item.abbr === "SEA" && item.reconstructed === "0-0-1" && item.standings === "1-0"));
check("a matching tie is not a discrepancy", !tied.discrepancies.some((item) => item.abbr === "SF"));

const list = [];
const completed = [];
const scoreboard = [];
for (let index = 1; index <= 10; index += 1) {
  const id = `c${index}`;
  const opponent = index % 2 ? "SF" : "LAR";
  list.push(game(id, "SEA", opponent, "post"));
  completed.push({ id, home: "SEA", away: opponent, homeScore: 20, awayScore: 10 });
  scoreboard.push({ id, status: "post", home: "SEA", away: opponent });
}
for (let index = 1; index <= 7; index += 1) {
  const id = `r${index}`;
  const home = index % 2 ? "ARI" : "SEA";
  const away = home === "SEA" ? "ARI" : "SEA";
  list.push(game(id, home, away, "pre"));
  scoreboard.push({ id, status: "pre", neutral: false, home, away });
}
const full = audit({
  schedules: { SEA: list },
  completed,
  scoreboard,
  standings: { SEA: { wins: 10, losses: 0, ties: 0, summary: "10-0" } },
  expectedGames: 17,
});
check("seventeen games produce no slate flag", full.issues.length === 0 && full.discrepancies.length === 0);
check("ten completed and seven remaining", full.byTeam.SEA.completed === 10 && full.byTeam.SEA.remaining === 7 && full.remaining.length === 7);

const short = audit({
  schedules: { SEA: [game("1", "SEA", "SF", "pre")] },
  completed: [],
  scoreboard: [{ id: "1", status: "pre", home: "SEA", away: "SF" }],
  expectedGames: 17,
});
check("a short schedule is flagged", short.issues.some((text) => text.startsWith("SEA") && text.includes("lists 1")));

const live = audit({
  schedules: {
    SEA: [game("8", "SEA", "GB", "in")],
    GB: [game("8", "SEA", "GB", "in")],
  },
  completed: [],
  scoreboard: [{ id: "8", status: "in", home: "SEA", away: "GB" }],
  expectedGames: 1,
});
check("a live game is counted and not simulated yet", live.remaining.length === 0 && live.live.indexOf("8") !== -1 && live.issues.length === 0);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("slate checks passed");
