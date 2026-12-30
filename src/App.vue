<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Chess, type Square } from 'chess.js'
import { StockfishEngine, toChessMove } from './services/stockfish'

type BoardSquare = {
  name: Square
  light: boolean
  piece: ReturnType<Chess['get']>
}

const engine = new StockfishEngine()
// Chess.js is a mutable class with internal state. Keep it raw to avoid Vue
// recursively proxying its internals; `revision` drives board re-renders.
const game = shallowRef(new Chess())
const revision = ref(0)
const selectedSquare = ref<Square | null>(null)
const legalTargets = ref<Square[]>([])
const lastMove = ref<{ from: Square; to: Square } | null>(null)
const difficulty = ref(1200)
const engineReady = ref(false)
const engineThinking = ref(false)
const engineError = ref('')
const difficultyOptions = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400]

const pieceSymbols: Record<string, string> = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
}

const boardSquares = computed<BoardSquare[]>(() => {
  void revision.value
  const squares: BoardSquare[] = []
  for (let rank = 8; rank >= 1; rank -= 1) {
    for (let file = 0; file < 8; file += 1) {
      const name = `${'abcdefgh'[file]}${rank}` as Square
      squares.push({
        name,
        light: (file + rank - 1) % 2 === 1,
        piece: game.value.get(name),
      })
    }
  }
  return squares
})

const pieceValues: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
const materialAdvantage = computed(() => {
  void revision.value
  let white = 0
  let black = 0
  for (const row of game.value.board()) {
    for (const piece of row) {
      if (!piece) continue
      const value = pieceValues[piece.type]
      if (piece.color === 'w') white += value
      else black += value
    }
  }

  const whiteCaptured: string[] = []
  const blackCaptured: string[] = []
  for (const move of game.value.history({ verbose: true })) {
    if (!move.captured) continue
    const symbol = pieceSymbols[`${move.color === 'w' ? 'b' : 'w'}${move.captured}`]
    ;(move.color === 'w' ? whiteCaptured : blackCaptured).push(symbol)
  }
  const byValue = (a: string, b: string) => {
    const valueOf = (symbol: string) => Object.entries(pieceSymbols).find(([, glyph]) => glyph === symbol)?.[0].slice(1) ?? 'p'
    return (pieceValues[valueOf(b)] ?? 0) - (pieceValues[valueOf(a)] ?? 0)
  }
  whiteCaptured.sort(byValue)
  blackCaptured.sort(byValue)
  const difference = white - black
  return {
    white: difference > 0 ? difference : 0,
    black: difference < 0 ? -difference : 0,
    whiteCaptured,
    blackCaptured,
  }
})

const moveRows = computed(() => {
  void revision.value
  const history = game.value.history({ verbose: true })
  const rows: { number: number; white: string; black: string }[] = []
  for (let index = 0; index < history.length; index += 2) {
    rows.push({
      number: Math.floor(index / 2) + 1,
      white: history[index].san,
      black: history[index + 1]?.san ?? '',
    })
  }
  return rows
})

const gameOver = computed(() => {
  void revision.value
  return game.value.isGameOver()
})

const resultText = computed(() => {
  void revision.value
  if (game.value.isCheckmate()) {
    return game.value.turn() === 'w' ? 'Stockfish wins by checkmate' : 'You win by checkmate'
  }
  if (game.value.isStalemate()) return 'Draw by stalemate'
  if (game.value.isThreefoldRepetition()) return 'Draw by repetition'
  if (game.value.isInsufficientMaterial()) return 'Draw — insufficient material'
  if (game.value.isDraw()) return 'Game drawn'
  return ''
})

const turnText = computed(() => {
  if (engineError.value) return 'Engine unavailable'
  if (!engineReady.value) return 'Preparing your board'
  if (gameOver.value) return resultText.value
  if (engineThinking.value) return 'Stockfish is thinking…'
  return game.value.turn() === 'w' ? 'Your move' : 'Stockfish to move'
})

const statusTone = computed(() => {
  if (engineError.value) return 'error'
  if (gameOver.value) return 'finished'
  if (engineThinking.value) return 'thinking'
  return 'ready'
})

function refreshBoard() {
  revision.value += 1
}

function clearSelection() {
  selectedSquare.value = null
  legalTargets.value = []
}

async function playEngineMove() {
  if (!engineReady.value || game.value.isGameOver()) return
  engineThinking.value = true
  engineError.value = ''

  try {
    const uci = await engine.getBestMove(game.value.fen(), difficulty.value)
    if (uci && game.value.turn() === 'b') {
      const move = game.value.move(toChessMove(uci))
      lastMove.value = { from: move.from, to: move.to }
      clearSelection()
      refreshBoard()
    }
  } catch (error) {
    engineError.value = error instanceof Error ? error.message : 'The engine encountered an error.'
  } finally {
    engineThinking.value = false
    refreshBoard()
  }
}

function handleSquareClick(square: Square) {
  if (!engineReady.value || engineThinking.value || gameOver.value || game.value.turn() !== 'w') return

  const piece = game.value.get(square)

  if (selectedSquare.value && legalTargets.value.includes(square)) {
    const move = game.value.move({
      from: selectedSquare.value,
      to: square,
      promotion: 'q',
    })
    lastMove.value = { from: move.from, to: move.to }
    clearSelection()
    refreshBoard()
    if (!game.value.isGameOver()) void playEngineMove()
    return
  }

  if (piece?.color === 'w') {
    selectedSquare.value = square
    legalTargets.value = game.value.moves({ square, verbose: true }).map((move) => move.to)
  } else {
    clearSelection()
  }
}

function startNewGame() {
  if (engineThinking.value) return
  game.value = new Chess()
  lastMove.value = null
  clearSelection()
  engineError.value = ''
  refreshBoard()
}

function symbolFor(square: BoardSquare) {
  if (!square.piece) return ''
  return pieceSymbols[`${square.piece.color}${square.piece.type}`]
}

onMounted(async () => {
  try {
    await engine.initialize()
    engineReady.value = true
  } catch (error) {
    engineError.value = error instanceof Error ? error.message : 'Stockfish could not be loaded.'
  }
})

onBeforeUnmount(() => engine.destroy())
</script>

<template>
  <main class="app-shell">
    <header class="topbar">
      <a class="brand" href="/" aria-label="ChessLab home">
        <span class="brand-mark">♞</span>
        <span>chess<span class="brand-light">lab</span></span>
      </a>
      <div class="topbar-meta">
        <span class="engine-indicator" :class="{ online: engineReady && !engineError }"></span>
        <span>{{ engineError ? 'Engine offline' : engineReady ? 'Stockfish 19 ready' : 'Loading engine' }}</span>
      </div>
    </header>

    <section class="workspace">
      <div class="intro">
        <div>
          <p class="eyebrow">PLAY · LEARN · IMPROVE</p>
          <h1>One move at a time.</h1>
          <p class="intro-copy">A quiet place to sharpen your game.</p>
        </div>
        <div class="local-tag"><span></span> PRIVATE · LOCAL PLAY</div>
      </div>

      <div class="game-layout">
        <section class="board-panel" aria-label="Chess game">
          <div class="player-row opponent-row">
            <div class="player-avatar engine-avatar">♞</div>
            <div class="player-info">
              <strong>Stockfish</strong>
              <span>Computer opponent</span>
            </div>
            <div v-if="materialAdvantage.blackCaptured.length || materialAdvantage.black > 0" class="material-advantage" aria-label="Pieces captured by Stockfish and material advantage">
              <span v-for="(piece, index) in materialAdvantage.blackCaptured" :key="`black-captured-${index}`" class="captured-piece">{{ piece }}</span>
              <strong v-if="materialAdvantage.black > 0">+{{ materialAdvantage.black }}</strong>
            </div>
            <span class="player-rating">ENGINE</span>
          </div>

          <div class="board-frame">
            <div class="chessboard" role="group" aria-label="Chessboard. You play white.">
              <button
                v-for="square in boardSquares"
                :key="square.name"
                class="board-square"
                :class="[
                  square.light ? 'light-square' : 'dark-square',
                  { selected: selectedSquare === square.name },
                  { 'last-move': lastMove && (lastMove.from === square.name || lastMove.to === square.name) },
                  { 'legal-target': legalTargets.includes(square.name) },
                ]"
                :aria-label="`${square.name}${square.piece ? `, ${square.piece.color === 'w' ? 'white' : 'black'} ${square.piece.type}` : ''}`"
                :disabled="!engineReady || engineThinking || gameOver"
                @click="handleSquareClick(square.name)"
              >
                <span v-if="square.name.startsWith('a')" class="rank-coordinate">{{ square.name[1] }}</span>
                <span v-if="square.name.endsWith('1')" class="file-coordinate">{{ square.name[0] }}</span>
                <span
                  v-if="square.piece"
                  class="piece"
                  :class="square.piece.color === 'w' ? 'white-piece' : 'black-piece'"
                >{{ symbolFor(square) }}</span>
              </button>
            </div>
            <div v-if="!engineReady && !engineError" class="board-overlay">
              <span class="loader"></span>
              <span>Loading Stockfish…</span>
            </div>
            <div v-if="engineError" class="board-overlay error-overlay">
              <strong>Engine unavailable</strong>
              <span>{{ engineError }}</span>
              <span class="overlay-hint">Run npm install to download the engine files.</span>
            </div>
          </div>

          <div class="player-row you-row">
            <div class="player-avatar you-avatar">Y</div>
            <div class="player-info">
              <strong>You</strong>
              <span>Playing as white</span>
            </div>
            <div v-if="materialAdvantage.whiteCaptured.length || materialAdvantage.white > 0" class="material-advantage" aria-label="Pieces captured by you and material advantage">
              <span v-for="(piece, index) in materialAdvantage.whiteCaptured" :key="`white-captured-${index}`" class="captured-piece">{{ piece }}</span>
              <strong v-if="materialAdvantage.white > 0">+{{ materialAdvantage.white }}</strong>
            </div>
            <span class="player-rating">YOU</span>
          </div>
        </section>

        <aside class="side-panel">
          <section class="status-card">
            <div class="status-heading">
              <span class="status-dot" :class="statusTone"></span>
              <span>{{ engineThinking ? 'ENGINE TURN' : gameOver ? 'GAME OVER' : 'GAME STATUS' }}</span>
            </div>
            <h2>{{ turnText }}</h2>
            <p v-if="!gameOver && !engineThinking" class="status-subtitle">
              {{ game.isCheck() ? 'Check!' : 'Take your time. There is no clock.' }}
            </p>
            <p v-else-if="engineThinking" class="status-subtitle">Calculating the next move.</p>
            <p v-else class="status-subtitle">Start a new game whenever you're ready.</p>
          </section>

          <section class="settings-card">
            <div class="section-heading">
              <div>
                <p class="eyebrow">YOUR OPPONENT</p>
                <h3>Difficulty</h3>
              </div>
              <span class="elo-value">{{ difficulty }} <small>ELO</small></span>
            </div>
            <input
              v-model.number="difficulty"
              class="difficulty-slider"
              type="range"
              min="600"
              max="2400"
              step="200"
              :disabled="engineThinking"
              aria-label="Stockfish difficulty in Elo"
            />
            <div class="slider-labels"><span>Beginner</span><span>Advanced</span></div>
            <p class="setting-note">Choose an approximate playing strength. Changes apply to the next engine move.</p>
          </section>

          <section class="moves-card">
            <div class="section-heading moves-heading">
              <div>
                <p class="eyebrow">THE GAME</p>
                <h3>Move history</h3>
              </div>
              <span class="move-count">{{ moveRows.length }} moves</span>
            </div>
            <div v-if="moveRows.length" class="move-list">
              <div v-for="row in moveRows" :key="row.number" class="move-row">
                <span class="move-number">{{ row.number }}.</span>
                <span class="move-san">{{ row.white }}</span>
                <span class="move-san black-san">{{ row.black || '…' }}</span>
              </div>
            </div>
            <div v-else class="empty-history">
              <span class="empty-icon">♙</span>
              <span>Your moves will appear here.</span>
            </div>
          </section>

          <button class="new-game-button" :disabled="engineThinking || !engineReady" @click="startNewGame">
            <span>↻</span> New game
          </button>
          <p class="panel-footnote">No accounts. No tracking. Just chess.</p>
        </aside>
      </div>
    </section>

    <footer class="footer">
      <span>CHESSLAB</span>
      <span>Powered by Stockfish</span>
    </footer>
  </main>
</template>
