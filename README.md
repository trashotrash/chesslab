# ChessLab

A private, local chess application for playing against Stockfish. The first milestone focuses on a clean, responsive game experience that works on desktop and mobile browsers.

## Current features

- Play as White against Stockfish as Black.
- Legal move validation, check/checkmate and draw detection via chess.js.
- Stockfish 19 running in the browser in a Web Worker (lite, single-threaded WASM build).
- Adjustable opponent strength from 600 to 2400 Elo.
- Move history with optional per-move quality annotations in Coach mode.
- Post-game Stockfish analysis with best-move suggestions, move-by-move review, and a toggleable evaluation bar. Analysis always runs at maximum Stockfish strength, independently of the opponent Elo slider.
- Expected-points-based move labels, using the selected opponent Elo as an approximate player-rating input, plus a local opening-recognition book for common lines. Expected points and special labels (Great, Brilliant, Tricky and Miss) are approximations, not Chess.com's proprietary model. The bundled opening book recognises common opening lines rather than every possible transposition.
- Two game modes: Play and Coach. Both use the same opponent difficulty control.
- Responsive layout for desktop, tablet and phone.
- No accounts, analytics or application backend.

The opponent engine and the separate analysis engine run in the browser on the device opening the page, not on the Raspberry Pi. This keeps the Pi's CPU available for hosting the app. Coach mode analyses moves as you play; post-game review evaluates each position locally and may take some time for long games.

## Run locally

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open the URL printed by Vite. To access it from another device on the same network, use the computer's LAN IP and port `5173`.

The install step copies the two required Stockfish engine files from the npm package into `public/engine`. Those generated files are intentionally excluded from Git.

## Run with Docker

```bash
docker compose up -d --build
```

Then open `http://<raspberry-pi-ip>:8080` from a device on your home network.

## Difficulty

Stockfish's UCI Elo limit is supported from 1320 Elo upwards. The lower beginner presets combine the minimum UCI Elo limit with Stockfish's Skill Level setting, so values below 1320 are approximate rather than calibrated human ratings.

## Technology

- Vue 3 + TypeScript + Vite
- chess.js for chess rules and move validation
- Stockfish.js 19 lite single-threaded WebAssembly engine
- Docker + Nginx for Raspberry Pi deployment

## Notes

Stockfish.js is distributed under GPL-3.0. See the [Stockfish.js project](https://github.com/nmrugg/stockfish.js) and its license for details.
