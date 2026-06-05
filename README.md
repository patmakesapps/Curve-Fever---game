# Curve Fever

![Curve Fever neon arena hero](assets/curve-fever-hero.png)

A fast local multiplayer Curve Fever-style browser game. Players join from phones or laptops on the same Wi-Fi, steer neon trails around the arena, grab glowing pickups, and try to be the last curve standing.

## Features

- 2-6 player local multiplayer over Wi-Fi
- Real-time browser controls with a lightweight Node.js server
- Neon trails, round scoring, pickups, and match winner flow
- Keyboard controls: left/right arrows or A/D
- No install step beyond Node.js

## Run

```bash
node curve-server.js
```

Open the local URL printed by the server:

```text
http://127.0.0.1:8002
```

For other players on the same Wi-Fi, share the LAN URL printed in the terminal.

## Play

1. Enter a player name and join.
2. Press **Start Round** when everyone is ready.
3. Steer with `Left` / `Right` or `A` / `D`.
4. Avoid trails and collect glowing pickups.
5. First player to 8 points wins the match.

## Files

- `curve-server.js` runs the HTTP server, game state, scoring, and API endpoints.
- `curve.html` contains the browser client, canvas rendering, lobby, controls, and polling.
- `assets/curve-fever-hero.png` is the generated README hero image.
