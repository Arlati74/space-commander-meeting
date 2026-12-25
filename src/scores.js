// The leaderboards. See README.md for how it talks.
import { DurableObject } from "cloudflare:workers";

const SHOWN = 10;
const MAX_BODY = 4096;
const MAX_PILOTS = 20000;
const MAX_BOARDS = 150;
const A_MINUTE = 60; // requests from one address
/** Results outside these did not come from flying. Laps are better when lower. */
const LIMITS = { score: [1, 1e9], run: [1, 1e8], lap: [3, 3600] };

const say = (body, status = 200) => Response.json(body, { status });
const isKey = (key) => typeof key === "string" && /^[0-9a-f]{32}$/.test(key);
const isBoard = (board) => typeof board === "string" && /^(score|run|lap):[a-z]{2,20}$/.test(board);

/** As the game does it, and without marks that turn or hide text. */
function clean(name) {
  if (typeof name !== "string") return "";
  const plain = name.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, "").trim();
  return [...plain].slice(0, 16).join("").trim();
}

async function pilotOf(key) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class Scores extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // `place` sorts every board the same way: lowest first.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS pilots (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS best (board TEXT, pilot TEXT, place REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (board, pilot));
      CREATE INDEX IF NOT EXISTS best_places ON best (board, place, at);
    `);
    this.visits = new Map();
    this.minute = 0;
  }

  async fetch(request) {
    if (this.tooMany(request.headers.get("CF-Connecting-IP") ?? "")) return say({ error: "slow down" }, 429);
    if (request.method === "POST") return this.keep(request);
    const key = request.headers.get("X-Pilot");
    const pilot = isKey(key) ? await pilotOf(key) : "";
    if (request.method === "GET") return this.show(new URL(request.url).searchParams.get("board"), pilot);
    if (request.method === "DELETE") return this.forget(pilot);
    return say({ error: "no such thing" }, 405);
  }

  tooMany(address) {
    const now = Math.floor(Date.now() / 60000);
    if (now !== this.minute) {
      this.minute = now;
      this.visits.clear();
    }
    const visits = (this.visits.get(address) ?? 0) + 1;
    this.visits.set(address, visits);
    return visits > A_MINUTE;
  }

  one(query, ...values) {
    return this.sql.exec(query, ...values).toArray()[0];
  }

  async keep(request) {
    const text = await request.text();
    if (text.length > MAX_BODY) return say({ error: "too big" }, 413);
    let said;
    try {
      said = JSON.parse(text);
    } catch {
      return say({ error: "not JSON" }, 400);
    }
    const name = clean(said?.name);
    const scores = said?.scores;
    if (!isKey(said?.key) || !name || scores === null || typeof scores !== "object") return say({ error: "incomplete" }, 400);
    const pilot = await pilotOf(said.key);
    const known = this.one("SELECT name FROM pilots WHERE id = ?", pilot);
    if (!known && this.one("SELECT count(*) AS n FROM pilots").n >= MAX_PILOTS) return say({ error: "full" }, 507);
    const good = Object.entries(scores).filter(([board, value]) => {
      const [low, high] = LIMITS[board.split(":")[0]] ?? [];
      return isBoard(board) && typeof value === "number" && value >= low && value <= high && this.hasRoom(board);
    });
    if (!known && good.length === 0) return say({ kept: 0 });
    if (known?.name !== name) {
      this.sql.exec("INSERT INTO pilots VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name", pilot, name);
    }
    let kept = 0;
    for (const [board, value] of good) {
      const place = board.startsWith("lap:") ? value : -value;
      const before = this.one("SELECT place FROM best WHERE board = ? AND pilot = ?", board, pilot);
      if (before && before.place <= place) continue;
      this.sql.exec("INSERT OR REPLACE INTO best VALUES (?, ?, ?, ?)", board, pilot, place, Date.now());
      kept++;
    }
    return say({ kept });
  }

  /** Made-up maps must not fill the storage. */
  hasRoom(board) {
    if (this.one("SELECT 1 AS yes FROM best WHERE board = ? LIMIT 1", board)) return true;
    return this.one("SELECT count(DISTINCT board) AS n FROM best").n < MAX_BOARDS;
  }

  show(board, pilot) {
    if (!isBoard(board)) return say({ error: "no such board" }, 400);
    const value = (place) => Math.abs(place);
    const top = this.sql
      .exec("SELECT name, place, pilot FROM best JOIN pilots ON id = pilot WHERE board = ? ORDER BY place, at LIMIT ?", board, SHOWN)
      .toArray()
      .map((row, i) => ({ rank: i + 1, name: row.name, value: value(row.place), me: row.pilot === pilot }));
    const mine = pilot && this.one("SELECT place, at FROM best WHERE board = ? AND pilot = ?", board, pilot);
    const me = mine
      ? { rank: 1 + this.one("SELECT count(*) AS n FROM best WHERE board = ? AND (place < ? OR (place = ? AND at < ?))", board, mine.place, mine.place, mine.at).n, value: value(mine.place) }
      : null;
    return say({ top, me, pilots: this.one("SELECT count(*) AS n FROM best WHERE board = ?", board).n });
  }

  forget(pilot) {
    if (!pilot) return say({ error: "incomplete" }, 400);
    this.sql.exec("DELETE FROM best WHERE pilot = ?", pilot);
    this.sql.exec("DELETE FROM pilots WHERE id = ?", pilot);
    return say({ forgotten: true });
  }
}
