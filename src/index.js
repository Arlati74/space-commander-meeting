// The meeting point for Space Commander. See README.md for how it talks.
import { DurableObject } from "cloudflare:workers";
import { readLobby } from "./lobbies.js";
export { Lobbies } from "./lobbies.js";
export { Online } from "./online.js";
export { Scores } from "./scores.js";

const LETTERS = "BCDFGHJKMNPQRTVWXY346789"; // none that look alike, no vowels
const CODE_LENGTH = 6;
const MAX_GUESTS = 16;
const MAX_BYTES = 65536;
const BETWEEN_NEWS = 400; // ms; a lobby in the list changes no faster

const pick = (letters, many) => {
  let out = "";
  while (out.length < many) {
    const byte = crypto.getRandomValues(new Uint8Array(1))[0];
    if (byte < 256 - (256 % letters.length)) out += letters[byte % letters.length];
  }
  return out;
};
const isCode = (code) => code.length === CODE_LENGTH && [...code].every((c) => LETTERS.includes(c));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/") return new Response("Space Commander meeting point: ready\n");
    if (url.pathname === "/scores") return env.SCORES.get(env.SCORES.idFromName("all")).fetch(request);
    if (url.pathname === "/lobbies") return env.LOBBIES.get(env.LOBBIES.idFromName("all")).fetch(request);
    if (url.pathname === "/online") return env.ONLINE.get(env.ONLINE.idFromName("all")).fetch(request);
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Not found\n", { status: 404 });
    const code = (url.searchParams.get("code") ?? "").toUpperCase();
    const room = (name) => env.ROOMS.get(env.ROOMS.idFromName(name));
    if (url.pathname === "/join") return isCode(code) ? room(code).fetch(request) : refuse();
    if (url.pathname !== "/host") return new Response("Not found\n", { status: 404 });
    const key = url.searchParams.get("key") ?? "";
    if (isCode(code) && key.length === 24) {
      const back = await room(code).fetch(request);
      if (back.status !== 409) return back;
    }
    for (let tries = 0; tries < 5; tries++) {
      const fresh = new URL(request.url);
      fresh.searchParams.set("code", pick(LETTERS, CODE_LENGTH));
      fresh.searchParams.set("key", pick(LETTERS, 24));
      const answer = await room(fresh.searchParams.get("code")).fetch(new Request(fresh, request));
      if (answer.status !== 409) return answer;
    }
    return new Response("Busy\n", { status: 503 });
  },
};

/** Lets a guest in just to say no, because games cannot read a refused connection. */
function refuse() {
  const [theirs, ours] = Object.values(new WebSocketPair());
  ours.accept();
  ours.send(JSON.stringify({ t: "no", why: "no room" }));
  ours.close(4004, "no room");
  return new Response(null, { status: 101, webSocket: theirs });
}

/** One lobby: its host and the guests on their way in, or relayed. Sleeps while nobody talks. */
export class Room extends DurableObject {
  host() {
    return this.ctx.getWebSockets("host").find((ws) => ws.readyState === WebSocket.OPEN);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const host = this.host();
    if (url.pathname === "/host") {
      const code = url.searchParams.get("code");
      const key = url.searchParams.get("key");
      const listed = host?.deserializeAttachment().listed === true; // until the host says otherwise
      if (host) {
        if (host.deserializeAttachment().key !== key) return new Response(null, { status: 409 });
        host.serializeAttachment({ key: "" }); // so that its closing sends nobody out
        host.close(4000, "replaced");
      }
      return this.open(["host"], { key, code, listed }, { t: "room", code, key });
    }
    if (!host) return refuse();
    const taken = new Set(this.guests().map((ws) => ws.deserializeAttachment().guest));
    if (taken.size >= MAX_GUESTS) return refuse();
    // Numbers go round, so a late packet for someone who left reaches nobody new.
    let guest = ((this.last ?? 0) % 250) + 1;
    while (taken.has(guest)) guest = (guest % 250) + 1;
    this.last = guest;
    return this.open(["guest", `guest ${guest}`], { guest }, { t: "hello" });
  }

  guests() {
    return this.ctx.getWebSockets("guest").filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  open(tags, card, greeting) {
    const [theirs, ours] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(ours, tags);
    ours.serializeAttachment(card);
    ours.send(JSON.stringify(greeting));
    return new Response(null, { status: 101, webSocket: theirs });
  }

  webSocketMessage(ws, message) {
    const { guest } = ws.deserializeAttachment();
    if ((message.length ?? message.byteLength) > MAX_BYTES) return ws.close(1009, "too big");
    if (typeof message === "string") {
      let said;
      try {
        said = JSON.parse(message);
      } catch {
        return;
      }
      if (said === null || typeof said !== "object") return;
      if (guest) this.pass(this.host(), JSON.stringify({ ...said, from: guest }));
      else if (said.t === "open") this.list(ws, said.lobby);
      else if (said.t === "drop") this.find(said.to)?.close(4001, "dropped");
      else this.pass(this.find(said.to), JSON.stringify(said));
      return;
    }
    if (guest) {
      const packet = new Uint8Array(message.byteLength + 1);
      packet[0] = guest;
      packet.set(new Uint8Array(message), 1);
      this.pass(this.host(), packet);
    } else if (message.byteLength > 1) {
      this.pass(this.find(new Uint8Array(message)[0]), message.slice(1));
    }
  }

  /** Puts the lobby in the list for everyone to see, or takes it out. */
  list(ws, lobby) {
    const card = ws.deserializeAttachment();
    const shown = lobby ? readLobby(lobby) : null;
    if (!card.code || (!shown && !card.listed)) return;
    if (shown && Date.now() - (this.listedAt ?? 0) < BETWEEN_NEWS) return;
    this.listedAt = Date.now();
    ws.serializeAttachment({ ...card, listed: shown !== null });
    const lobbies = this.env.LOBBIES.get(this.env.LOBBIES.idFromName("all"));
    this.ctx.waitUntil(shown ? lobbies.show(card.code, shown) : lobbies.hide(card.code));
  }

  find(guest) {
    return this.ctx.getWebSockets(`guest ${guest}`).find((ws) => ws.readyState === WebSocket.OPEN);
  }

  pass(ws, message) {
    try {
      ws?.send(message);
    } catch {
      // It closed in the meantime; webSocketClose tells the other side.
    }
  }

  webSocketClose(ws) {
    this.left(ws);
    try {
      ws.close(1000);
    } catch {
      // Closed already.
    }
  }

  webSocketError(ws) {
    this.left(ws);
  }

  left(ws) {
    const { guest, key } = ws.deserializeAttachment();
    if (guest) this.pass(this.host(), JSON.stringify({ t: "gone", from: guest }));
    else if (key) {
      this.list(ws, null);
      for (const other of this.guests()) other.close(4002, "host left");
    }
  }
}
