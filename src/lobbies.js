// The list of lobbies that anyone may join. See README.md for how it talks.
import { DurableObject } from "cloudflare:workers";

const SHOWN = 30;
const MAX_LISTED = 500;
const FORGET_AFTER = 150_000; // ms without news from the host
const A_MINUTE = 60; // requests from one address

const isWord = (text) => typeof text === "string" && /^[a-z][a-z_ ]{1,19}$/.test(text);
const isCount = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;

/** The lobby as its host described it, with nothing else in it, or null. */
export function readLobby(said) {
  if (said === null || typeof said !== "object" || typeof said.name !== "string") return null;
  const plain = said.name.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, "").trim();
  const name = [...plain].slice(0, 26).join("").trim();
  if (!name || !isWord(said.mode) || !isWord(said.map)) return null;
  if (!isCount(said.uid, 0, Number.MAX_SAFE_INTEGER) || !isCount(said.v, 1, 1e6)) return null;
  if (!isCount(said.size, 1, 4) || !isCount(said.players, 1, 8)) return null;
  const { uid, v, mode, map, size, players } = said;
  return { uid, v, name, mode, map, size, players, locked: said.locked === true, playing: said.playing === true };
}

export class Lobbies extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS lobbies (code TEXT PRIMARY KEY, lobby TEXT NOT NULL, room INTEGER NOT NULL, opened INTEGER NOT NULL, heard INTEGER NOT NULL)");
    this.visits = new Map();
    this.minute = 0;
  }

  /** Called by the lobby's own room, so the code is right. */
  show(code, lobby) {
    const now = Date.now();
    const free = lobby.players < lobby.size * 2 && !lobby.playing ? 1 : 0;
    const known = this.sql.exec("SELECT 1 FROM lobbies WHERE code = ?", code).toArray().length > 0;
    if (!known) {
      this.sql.exec("DELETE FROM lobbies WHERE heard < ?", now - FORGET_AFTER);
      if (this.sql.exec("SELECT count(*) AS n FROM lobbies").one().n >= MAX_LISTED) return;
    }
    this.sql.exec(
      "INSERT INTO lobbies VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT (code) DO UPDATE SET lobby = ?2, room = ?3, heard = ?4",
      code, JSON.stringify(lobby), free, now,
    );
  }

  hide(code) {
    this.sql.exec("DELETE FROM lobbies WHERE code = ?", code);
  }

  fetch(request) {
    if (request.method !== "GET") return Response.json({ error: "no such thing" }, { status: 405 });
    if (this.tooMany(request.headers.get("CF-Connecting-IP") ?? "")) return Response.json({ error: "slow down" }, { status: 429 });
    const lobbies = this.sql
      .exec("SELECT code, lobby FROM lobbies WHERE heard >= ? ORDER BY room DESC, opened DESC LIMIT ?", Date.now() - FORGET_AFTER, SHOWN)
      .toArray()
      .map((row) => ({ code: row.code, ...JSON.parse(row.lobby) }));
    return Response.json({ lobbies });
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
}
