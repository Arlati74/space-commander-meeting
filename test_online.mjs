// Tries the list of who is online of a running service:
// node test_online.mjs http://127.0.0.1:8787
const at = process.argv[2];
let failures = 0;
const check = (ok, what) => {
  console.log(ok ? "ok    " : "FAIL  ", what);
  if (!ok) failures++;
};
const rest = (ms = 500) => new Promise((done) => setTimeout(done, ms));
const call = () => new Promise((done) => {
  const line = new WebSocket(at.replace("http", "ws") + "/online");
  line.heard = [];
  line.onmessage = (e) => line.heard.push(e.data === "pong" ? "pong" : JSON.parse(e.data));
  line.onclose = (e) => line.heard.push(e.code);
  line.onopen = () => done(line);
  line.onerror = () => done(null);
});
// Others may be playing on the real service, so look only at the names made here
const names = (list) => list.pilots.filter((p) => p.name.startsWith("Tst")).map((p) => `${p.name} ${p.doing} ${p.place}`.trim()).join();
const get = async () => (await fetch(at + "/online")).json();
const tell = (line, what) => line.send(JSON.stringify(what));

const ana = await call();
await rest();
check(names(await get()) === "" && ana.heard.length === 0, "a line alone shows nobody");
tell(ana, { name: "Tst Ana", doing: "menu", place: "", looking: true });
await rest();
check(names(ana.heard.at(-1)) === "Tst Ana menu", "a pilot is in the list");
check(ana.heard.at(-1).pilots.some((p) => p.id === ana.heard.at(-1).you && p.name === "Tst Ana"), "and knows which one they are");
const ben = await call();
tell(ben, { name: " Tst\u202e\nBen ", doing: "duel", place: "SHATTERED DOME", looking: false });
await rest();
check(names(ana.heard.at(-1)) === "TstBen duel SHATTERED DOME,Tst Ana menu", "others are told, newest first, names cleaned");
check(ben.heard.length === 0, "whoever flies is left alone");
const before = ana.heard.length;
tell(ben, { name: "TstBen", doing: "duel", place: "SHATTERED DOME", looking: false });
await rest();
check(ana.heard.length === before, "no news, no message");
tell(ana, { name: "Tst Ana", doing: "menu", place: "", looking: true });
await rest();
check(ana.heard.length === before + 1, "but whoever looks may ask again");
tell(ben, { name: "TstBen", doing: "low", place: "<b>x</b>", looking: false });
await rest();
check(names(await get()).startsWith("TstBen low,"), "a strange place is left out");
tell(ben, { name: "", doing: "low", place: "", looking: true });
await rest();
check(names(await get()) === "Tst Ana menu" && names(ben.heard.at(-1)) === "Tst Ana menu", "without a name one sees others unseen");
ben.send("ping");
ben.send("{");
ben.send("null");
await rest();
check(ben.heard.at(-1) === "pong", "a ping is answered, nonsense is not");
ben.send("x".repeat(600));
await rest();
check(ben.heard.at(-1) === 1008, "too much ends the line");
const eve = await call();
for (let i = 0; i < 70; i++) tell(eve, { name: `Tst${i}`, doing: "menu" });
await rest(900);
check(eve.heard.at(-1) === 1008 && names(await get()) === "Tst Ana menu", "and so does talking all the time");
const many = [];
for (let i = 0; i < 14; i++) many.push(await call());
check(many.filter(Boolean).length < 14, "one home cannot take all lines");
for (const line of many) line?.close();
ana.close();
await rest();
check(names(await get()) === "", "whoever leaves is gone");
check((await fetch(at + "/online", { method: "POST" })).status === 405, "nothing else can be written");
console.log(`${failures} failed`);
process.exit(failures ? 1 : 0);
