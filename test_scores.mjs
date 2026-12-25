// Tries the leaderboards of a running service: node test_scores.mjs http://127.0.0.1:8787
const at = process.argv[2] + "/scores";
let failures = 0;
const check = (ok, what) => {
  console.log(ok ? "ok    " : "FAIL  ", what);
  if (!ok) failures++;
};
const key = (n) => n.toString(16).padStart(32, "0");
const send = async (body) => {
  const r = await fetch(at, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const show = async (board, k) => (await fetch(`${at}?board=${board}`, { headers: k ? { "X-Pilot": k } : {} })).json();

let empty = await show("score:test", key(1));
check(empty.top.length === 0 && empty.me === null, "an empty board");
check((await send({ key: key(1), name: "Ana", scores: { "score:test": 500, "lap:test": 40.5 } })).kept === 2, "two results are kept");
check((await send({ key: key(1), name: "Ana", scores: { "score:test": 400, "lap:test": 50 } })).kept === 0, "worse ones are not");
await send({ key: key(2), name: "Ben", scores: { "score:test": 900, "lap:test": 45 } });
let b = await show("score:test", key(1));
check(b.top.map((r) => r.name).join() === "Ben,Ana" && b.top[1].me && !b.top[0].me, "most points come first");
check(b.me.rank === 2 && b.me.value === 500, "one's own place");
b = await show("lap:test");
check(b.top.map((r) => r.name).join() === "Ana,Ben" && b.top[0].value === 40.5 && b.me === null, "the shortest lap comes first");
check(!JSON.stringify(b).includes(key(1)) && Object.keys(b.top[0]).join() === "rank,name,value,me", "nobody's key is shown");
await send({ key: key(1), name: "  Ana\u202e\n Maria the Greatest ", scores: {} });
check((await show("lap:test")).top[0].name === "Ana Maria the Gr", "a new name, cleaned");
for (let i = 3; i <= 14; i++) await send({ key: key(i), name: `P${i}`, scores: { "score:test": 1000 + i } });
b = await show("score:test", key(1));
check(b.top.length === 10 && b.me.rank === 14 && b.pilots === 14, "ten are shown, and one's own place below them");
const bad = { "score:test": 1e12, "lap:test": 0.1, "run:test": "9", "nonsense:test": 5, "score:../x": 5, __proto__x: 1 };
check((await send({ key: key(2), name: "Ben", scores: bad })).kept === 0, "impossible results are ignored");
check((await send({ key: "x", name: "Eve", scores: {} })).status === 400, "a wrong key is refused");
check((await send("null")).status === 400 && (await send("{")).status === 400, "so is nonsense");
check((await send({ key: key(9), name: "Eve", scores: null })).status === 400, "and missing results");
check((await send("x".repeat(5000))).status === 413, "and too much");
await fetch(at, { method: "DELETE", headers: { "X-Pilot": key(2) } });
check((await show("lap:test")).top.length === 1, "a pilot can be forgotten");
let last = 200;
for (let i = 0; i < 70 && last === 200; i++) last = (await fetch(`${at}?board=lap:test`)).status;
check(last === 429, "too many requests are held back");
console.log(`${failures} failed`);
process.exit(failures ? 1 : 0);
