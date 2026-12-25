// Who is playing right now, and what. See README.md for how it talks.
import { DurableObject } from "cloudflare:workers";

const SHOWN = 50;
const MAX_LINES = 1000;
const MAX_LINES_EACH = 12; // from one address
const MAX_MESSAGE = 500;
const A_MINUTE = 60; // requests from one address, and messages on one line
const FORGET_AFTER = 300_000; // ms without a word; games say something every two minutes

/** As the game does it, and without marks that turn or hide text. */
function clean(name) {
  if (typeof name !== "string") return "";
  const plain = name.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, "").trim();
  return [...plain].slice(0, 16).join("").trim();
}

/** What a game said about its pilot. Without a name, nobody sees them. */
export function readPilot(said) {
  const name = clean(said.name);
  if (!name || typeof said.doing !== "string" || !/^[a-z]{2,12}$/.test(said.doing)) return null;
  const place = typeof said.place === "string" && /^[A-Z][A-Z0-9' -]{0,23}$/.test(said.place) ? said.place : "";
  return { name, doing: said.doing, place };
}

/** One line to every running game. It keeps nothing on disk: whoever hangs up is gone. */
export class Online extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong")); // without waking up
    this.visits = new Map();
    this.minute = 0;
  }

  fetch(request) {
    const address = request.headers.get("CF-Connecting-IP") ?? "";
    if (this.tooMany(address)) return Response.json({ error: "slow down" }, { status: 429 });
    if (request.headers.get("Upgrade") !== "websocket") {
      if (request.method !== "GET") return Response.json({ error: "no such thing" }, { status: 405 });
      return Response.json(this.list());
    }
    const from = `from ${address}`;
    if (this.ctx.getWebSockets(from).length >= MAX_LINES_EACH || this.ctx.getWebSockets().length >= MAX_LINES) {
      return Response.json({ error: "full" }, { status: 503 });
    }
    const [theirs, ours] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(ours, [from]);
    ours.serializeAttachment({ id: crypto.randomUUID().slice(0, 8), since: Date.now(), heard: Date.now(), pilot: null, looking: false });
    return new Response(null, { status: 101, webSocket: theirs });
  }

  tooMany(who) {
    const now = Math.floor(Date.now() / 60000);
    if (now !== this.minute) {
      this.minute = now;
      this.visits.clear();
    }
    const visits = (this.visits.get(who) ?? 0) + 1;
    this.visits.set(who, visits);
    return visits > A_MINUTE;
  }

  webSocketMessage(ws, message) {
    const card = ws.deserializeAttachment();
    if (typeof message !== "string" || message.length > MAX_MESSAGE || this.tooMany(`line ${card.id}`)) return this.end(ws, 1008);
    let said;
    try {
      said = JSON.parse(message);
    } catch {
      return;
    }
    if (said === null || typeof said !== "object") return;
    const pilot = readPilot(said);
    const changed = JSON.stringify(pilot) !== JSON.stringify(card.pilot);
    ws.serializeAttachment({ ...card, heard: Date.now(), pilot, looking: said.looking === true });
    if (changed) this.tell();
    else if (said.looking === true) this.send(ws, this.list());
  }

  /** The list, for everyone who has it on screen. */
  tell() {
    const list = this.list();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState === WebSocket.OPEN && ws.deserializeAttachment().looking) this.send(ws, list);
    }
  }

  send(ws, list) {
    try {
      ws.send(JSON.stringify({ ...list, you: ws.deserializeAttachment().id }));
    } catch {
      // It closed in the meantime.
    }
  }

  /** Those who came last are first. */
  list() {
    const cards = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const card = ws.deserializeAttachment();
      const heard = Math.max(card.heard, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      if (Date.now() - heard > FORGET_AFTER) this.end(ws, 1001); // lost its connection without a goodbye
      else if (card.pilot) cards.push(card);
    }
    cards.sort((a, b) => b.since - a.since);
    return { count: cards.length, pilots: cards.slice(0, SHOWN).map(({ id, pilot }) => ({ id, ...pilot })) };
  }

  end(ws, code) {
    try {
      ws.close(code);
    } catch {
      // Closed already.
    }
  }

  webSocketClose(ws) {
    this.end(ws, 1000);
    if (ws.deserializeAttachment().pilot) this.tell();
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }
}
