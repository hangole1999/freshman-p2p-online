# Freshman P2P Online / 후레쉬맨

An unofficial browser port of **無個性戦隊○○レンジャー**, with solo play, local/online co-op for up to three players, room chat, touch controls and 16 interface languages. Web adaptation and online additions by **hangole**.

## Run locally

Node.js 22.22 or newer and npm are required.

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. This starts the web client and a local signalling server. No account or Cloudflare login is required. Open separate browser windows, create a room and join with its code. Stop both servers with Ctrl+C.

```sh
npm test
npm run build
npm run preview
```

`dist/` contains the static client. Preview serves the build with local signalling. Hosting multiplayer elsewhere requires the Worker at the same origin under `/api`, matching allowed origins and a secure WebSocket proxy. The default setup binds only to this computer; direct WebRTC uses local ICE candidates and local server relay is available. Cross-device hosting requires deliberate network configuration.

## Controls

- Solo/online: arrows move and jump; Z attacks; X uses a special; C assists/switches in solo or finishes in co-op.
- Local co-op: 1P arrows + Z/X/C; 2P A/D/W/S + F/G/H; 3P J/L/I/K + N/M/`,`.
- Enter: online chat. Escape: return to play. Mobile touch controls are available.

## Credits and rights

Original graphics, audio, text, timelines and behaviour data retain their respective rights and embedded credits. Original authorship has not been independently confirmed. This independent project claims no official affiliation or endorsement and grants no blanket licence over the original material or project as a whole. See [credits](public/credits.txt) and [third-party notices](public/third-party-notices.txt).
