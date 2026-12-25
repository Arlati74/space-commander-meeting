# Meeting point

Lets Space Commander players find each other over the internet. It is one small
Cloudflare Worker, made for the free plan. Matches still run on the host's
computer; this only introduces the two games, and passes their packets along when
their routers will not let them talk directly. Of matches it stores nothing.

It also keeps the leaderboards: for each pilot a name and their best result on each
map, nothing else.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Arlati74/space-commander/tree/main/meeting)

The game finds it at the address in `scripts/internet.gd` (`MEETING`).
Try it on your own machine: `npx wrangler dev`, then start the game with
`SPACE_COMMANDER_MEETING=ws://127.0.0.1:8787`.

How it talks (WebSocket):
- `/host` opens a room and answers `{"t":"room","code","key"}`. `/host?code=..&key=..` takes the same room back after a dropped connection.
- `/join?code=..` enters it and answers `{"t":"hello"}`, or `{"t":"no","why"}` and closes.
- Text is JSON. The host's messages say which guest they are for in `to`; a guest's reach the host with `from`.
- Bytes are game packets. Between the host and here, the first byte is the guest's number.
- The host says `{"t":"open","lobby":{..}}` to put the lobby in the list for everyone, again whenever it changes and at least every two minutes, and `{"t":"open","lobby":null}` to take it out. It is also taken out when the host leaves.
- The host hears `{"t":"gone","from"}` when a guest leaves. When the host leaves, the guests are sent out.

Open lobbies (HTTP, JSON), kept in the one object of the class `Lobbies`:
- `GET /lobbies` answers `{"lobbies":[{"code","uid","v","name","mode","map","size","players","locked","playing"}]}`, those with a free seat first, then the newest. Only lobbies whose host chose ANYONE are in it.

Leaderboards (HTTP, JSON), kept in the one object of the class `Scores`:
- `POST /scores` with `{"key","name","scores":{board: value}}` keeps what is better than before, and the newest name.
- `GET /scores?board=..` answers `{"top":[{"rank","name","value","me"}],"me":{"rank","value"} or null,"pilots"}`. The header `X-Pilot` holds the key, to find one's own place.
- `DELETE /scores` with the header `X-Pilot` forgets that pilot.
- Boards are `score:MAP` and `run:MAP` (metres) for low flying and `lap:MAP` (seconds) for free flight. New maps need no change here.
- The key is made up by the game and is all that says who a pilot is. Only its hash is stored.

The game reports its own results, so someone determined can send a false one. To take an
entry or a rude name off: Cloudflare dashboard, Workers, this Worker, Durable Objects,
`Scores`, Data Studio, and delete the pilot's rows from `best` and `pilots`.

Test: `npx wrangler dev --port 8787`, then `node test_lobbies.mjs http://127.0.0.1:8787` and `node test_scores.mjs http://127.0.0.1:8787` (needs a fresh `.wrangler` folder).
