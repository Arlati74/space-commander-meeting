# Meeting point

Lets Space Commander players find each other over the internet. It is one small
Cloudflare Worker, made for the free plan. Matches still run on the host's
computer; this only introduces the two games, and passes their packets along when
their routers will not let them talk directly. It stores nothing.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Arlati74/space-commander/tree/main/meeting)

The game finds it at the address in `scripts/internet.gd` (`MEETING`).
Try it on your own machine: `npx wrangler dev`, then start the game with
`SPACE_COMMANDER_MEETING=ws://127.0.0.1:8787`.

How it talks (WebSocket):
- `/host` opens a room and answers `{"t":"room","code","key"}`. `/host?code=..&key=..` takes the same room back after a dropped connection.
- `/join?code=..` enters it and answers `{"t":"hello"}`, or `{"t":"no","why"}` and closes.
- Text is JSON. The host's messages say which guest they are for in `to`; a guest's reach the host with `from`.
- Bytes are game packets. Between the host and here, the first byte is the guest's number.
- The host hears `{"t":"gone","from"}` when a guest leaves. When the host leaves, the guests are sent out.
