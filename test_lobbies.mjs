// Tries rooms and the list of open lobbies of a running service:
// node test_lobbies.mjs http://127.0.0.1:8787
const at = process.argv[2];
let failures = 0;
const check = (ok, what) => {
  console.log(ok ? "ok    " : "FAIL  ", what);
  if (!ok) failures++;
};
const rest = (ms) => new Promise((done) => setTimeout(done, ms));
const call = (path) => new Promise((done) => {
  const line = new WebSocket(at.replace("http", "ws") + path);
  line.binaryType = "arraybuffer";
  line.heard = [];
  line.onmessage = (e) => line.heard.push(typeof e.data === "string" ? JSON.parse(e.data) : [...new Uint8Array(e.data)]);
  line.onclose = (e) => line.heard.push(e.code);
  line.onopen = line.onerror = () => done(line);
});
const tell = (line, what) => line.send(JSON.stringify(what));
// Other lobbies may be open on the real service, so look only at the ones made here
const made = [];
const list = async () => (await (await fetch(at + "/lobbies")).json()).lobbies.filter((l) => made.includes(l.code));
const lobby = { uid: 2 ** 40, v: 9, name: "Ana's lobby", mode: "duel", map: "random", size: 1, players: 1, locked: false, playing: false };
const WAIT = 900;

const no = await call("/join?code=BCDFGH");
await rest(WAIT);
check(no.heard[0].t === "no" && no.heard[1] === 4004, "a wrong code is refused");
const host = await call("/host");
await rest(WAIT);
const { code, key } = host.heard[0];
made.push(code);
check((await list()).length === 0, "a new lobby is not in the list");
const guest = await call("/join?code=" + code.toLowerCase());
await rest(WAIT);
guest.send(new Uint8Array([7, 8]));
tell(guest, { t: "open", lobby });
await rest(WAIT);
check(JSON.stringify(host.heard[1]) === "[1,7,8]", "a guest is heard");
check((await list()).length === 0, "but cannot put the lobby in the list");
host.send(new Uint8Array([1, 5]));
await rest(WAIT);
check(JSON.stringify(guest.heard.at(-1)) === "[5]", "and hears the host");

tell(host, { t: "open", lobby });
await rest(WAIT);
check(JSON.stringify(await list()) === JSON.stringify([{ code, ...lobby }]), "the host can");
tell(host, { t: "open", lobby: { ...lobby, players: 2, name: "  A\u202e\nB", secret: 1 } });
await rest(WAIT);
let shown = (await list())[0];
check(shown.players === 2 && shown.name === "AB" && !("secret" in shown), "changes are shown, and cleaned");
tell(host, { t: "open", lobby: { ...lobby, size: 99 } });
await rest(WAIT);
shown = (await list())[0];
check(!shown || shown.size === 1, "nonsense is not");
tell(host, { t: "open", lobby: { ...lobby, players: 2 } });
const other = await call("/host");
await rest(WAIT);
made.unshift(other.heard[0].code);
tell(other, { t: "open", lobby: { ...lobby, mode: "race", map: "random planet" } });
await rest(WAIT);
check((await list()).map((l) => l.code).join() === `${other.heard[0].code},${code}`, "lobbies with a free seat come first");
tell(other, { t: "open", lobby: null });
await rest(WAIT);
check((await list()).length === 1, "a lobby can be taken out again");
const back = await call(`/host?code=${code}&key=${key}`);
await rest(WAIT);
check(back.heard[0].code === code && (await list()).length === 1, "it stays while its host comes back");
back.close();
await rest(WAIT);
check((await list()).length === 0, "and goes when the host does");
check((await fetch(at + "/lobbies", { method: "POST" })).status === 405, "the list only comes from hosts");
other.close();
console.log(`${failures} failed`);
process.exit(failures ? 1 : 0);
