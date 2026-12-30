<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Chess, type Square } from 'chess.js'
import { StockfishEngine, toChessMove } from './services/stockfish'
import { StockfishAnalyzer, type PositionEvaluation, toUci } from './services/analyzer'
import { isBookMove } from './services/openingBook'

type GameMode = 'play' | 'coach'
type MoveQuality = 'Book' | 'Brilliant' | 'Great' | 'Best' | 'Excellent' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Blunder' | 'Miss'
type MoveAnnotation = { quality: MoveQuality; centipawnLoss: number; expectedPointsLost: number; bestMove: string | null; bestMoveSan: string | null; evaluationAfter: PositionEvaluation }
type ReviewedMove = MoveAnnotation & { san: string; color: 'w' | 'b'; from: Square; to: Square; fen: string }

type BoardSquare = {
  name: Square
  light: boolean
  piece: ReturnType<Chess['get']>
}

const engine = new StockfishEngine()
const analyzer = new StockfishAnalyzer()
const mode = ref<GameMode>('play')
const analysisBusy = ref(false)
const analysisOpen = ref(false)
const analysisRunning = ref(false)
const analysisProgress = ref(0)
const analysisError = ref('')
const analysisMoves = ref<ReviewedMove[]>([])
const analysisCursor = ref(0)
const reviewFen = ref<string | null>(null)
const evalBarVisible = ref(true)
const coachBaseline = shallowRef<PositionEvaluation | null>(null)
const moveAnnotations = ref<MoveAnnotation[]>([])
// Chess.js is a mutable class with internal state. Keep it raw to avoid Vue
// recursively proxying its internals; `revision` drives board re-renders.
const game = shallowRef(new Chess())
const revision = ref(0)
const selectedSquare = ref<Square | null>(null)
const pendingPromotion = ref<{ from: Square; to: Square } | null>(null)
const legalTargets = ref<Square[]>([])
const lastMove = ref<{ from: Square; to: Square } | null>(null)
const difficulty = ref(1200)
const engineReady = ref(false)
const engineThinking = ref(false)
const engineError = ref('')
const difficultyOptions = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400]
const promotionChoices = ['q', 'r', 'b', 'n'] as const

const pieceSymbols: Record<string, string> = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
}

const boardSquares = computed<BoardSquare[]>(() => {
  void revision.value
  const displayGame = analysisOpen.value && reviewFen.value ? new Chess(reviewFen.value) : game.value
  const squares: BoardSquare[] = []
  for (let rank = 8; rank >= 1; rank -= 1) {
    for (let file = 0; file < 8; file += 1) {
      const name = `${'abcdefgh'[file]}${rank}` as Square
      squares.push({
        name,
        light: (file + rank - 1) % 2 === 1,
        piece: displayGame.get(name),
      })
    }
  }
  return squares
})

const pieceValues: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 }
const materialAdvantage = computed(() => {
  void revision.value
  let whiteCapturedValue = 0
  let blackCapturedValue = 0
  let whitePromotionBonus = 0
  let blackPromotionBonus = 0
  const whiteCaptured: string[] = []
  const blackCaptured: string[] = []

  for (const move of game.value.history({ verbose: true })) {
    if (move.captured) {
      const value = pieceValues[move.captured] ?? 0
      const symbol = pieceSymbols[`${move.color === 'w' ? 'b' : 'w'}${move.captured}`]
      if (move.color === 'w') {
        whiteCapturedValue += value
        whiteCaptured.push(symbol)
      } else {
        blackCapturedValue += value
        blackCaptured.push(symbol)
      }
    }
    // A promoted pawn adds the difference between the promoted piece and a pawn.
    if (move.promotion) {
      const bonus = (pieceValues[move.promotion] ?? 1) - 1
      if (move.color === 'w') whitePromotionBonus += bonus
      else blackPromotionBonus += bonus
    }
  }

  const byValue = (a: string, b: string) => {
    const valueOf = (symbol: string) => Object.entries(pieceSymbols).find(([, glyph]) => glyph === symbol)?.[0].slice(1) ?? 'p'
    return (pieceValues[valueOf(b)] ?? 0) - (pieceValues[valueOf(a)] ?? 0)
  }
  whiteCaptured.sort(byValue)
  blackCaptured.sort(byValue)

  const difference = whiteCapturedValue - blackCapturedValue + whitePromotionBonus - blackPromotionBonus
  return {
    white: Math.max(0, difference),
    black: Math.max(0, -difference),
    whiteCaptured,
    blackCaptured,
  }
})

type MoveSound = 'select' | 'move' | 'capture' | 'castle' | 'check' | 'promote' | 'gameEnd'
let audioContext: AudioContext | null = null

function playSound(kind: MoveSound) {
  try {
    const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextClass) return
    audioContext ??= new AudioContextClass()
    if (audioContext.state === 'suspended') void audioContext.resume()

    const now = audioContext.currentTime
    const patterns: Record<MoveSound, { frequency: number; duration: number; type: OscillatorType; gain: number; delay?: number }[]> = {
      select: [{ frequency: 520, duration: 0.035, type: 'sine', gain: 0.035 }],
      move: [{ frequency: 420, duration: 0.065, type: 'triangle', gain: 0.075 }],
      capture: [
        { frequency: 240, duration: 0.09, type: 'triangle', gain: 0.11 },
        { frequency: 170, duration: 0.11, type: 'sine', gain: 0.07, delay: 0.045 },
      ],
      castle: [
        { frequency: 390, duration: 0.07, type: 'triangle', gain: 0.075 },
        { frequency: 520, duration: 0.09, type: 'triangle', gain: 0.07, delay: 0.07 },
      ],
      check: [
        { frequency: 660, duration: 0.11, type: 'sine', gain: 0.09 },
        { frequency: 880, duration: 0.15, type: 'sine', gain: 0.08, delay: 0.1 },
      ],
      promote: [
        { frequency: 523, duration: 0.13, type: 'sine', gain: 0.075 },
        { frequency: 659, duration: 0.13, type: 'sine', gain: 0.075, delay: 0.08 },
        { frequency: 784, duration: 0.2, type: 'sine', gain: 0.08, delay: 0.16 },
      ],
      gameEnd: [
        { frequency: 392, duration: 0.18, type: 'sine', gain: 0.075 },
        { frequency: 330, duration: 0.24, type: 'sine', gain: 0.075, delay: 0.16 },
      ],
    }

    for (const note of patterns[kind]) {
      const oscillator = audioContext.createOscillator()
      const gain = audioContext.createGain()
      const begin = now + (note.delay ?? 0)
      oscillator.type = note.type
      oscillator.frequency.setValueAtTime(note.frequency, begin)
      gain.gain.setValueAtTime(0.0001, begin)
      gain.gain.exponentialRampToValueAtTime(note.gain, begin + 0.008)
      gain.gain.exponentialRampToValueAtTime(0.0001, begin + note.duration)
      oscillator.connect(gain)
      gain.connect(audioContext.destination)
      oscillator.start(begin)
      oscillator.stop(begin + note.duration + 0.01)
    }
  } catch {
    // Sound is optional; audio restrictions must never interrupt a chess move.
  }
}

const moveRows = computed(() => {
  void revision.value
  const history = game.value.history({ verbose: true })
  const rows: { number: number; white: string; black: string; whiteAnalysis?: MoveAnnotation; blackAnalysis?: MoveAnnotation }[] = []
  for (let index = 0; index < history.length; index += 2) {
    rows.push({
      number: Math.floor(index / 2) + 1,
      white: history[index].san,
      black: history[index + 1]?.san ?? '',
      whiteAnalysis: moveAnnotations.value[index],
      blackAnalysis: moveAnnotations.value[index + 1],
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
  if (analysisBusy.value) return 'Analysing your move…'
  if (engineThinking.value) return 'Stockfish is thinking…'
  return game.value.turn() === 'w' ? 'Your move' : 'Stockfish to move'
})

const statusTone = computed(() => {
  if (engineError.value) return 'error'
  if (gameOver.value) return 'finished'
  if (engineThinking.value || analysisBusy.value) return 'thinking'
  return 'ready'
})

function refreshBoard() {
  revision.value += 1
}

function qualitySymbol(quality: MoveQuality): string {
  const symbols: Record<MoveQuality, string> = {
    Book: 'B',
    Brilliant: '!!',
    Great: '!!',
    Best: '!',
    Excellent: '!',
    Good: '✓',
    Inaccuracy: '?!',
    Mistake: '?',
    Blunder: '??',
    Miss: '?!',
  }
  return symbols[quality]
}

function expectedPoints(scoreCp: number, playerRating: number): number {
  // A smooth, rating-sensitive approximation of expected game points.
  // Stronger players are modelled as converting a given engine advantage more reliably.
  const scale = 336 - ((Math.max(600, Math.min(2400, playerRating)) - 600) / 1800) * 216
  const boundedScore = Math.max(-3000, Math.min(3000, scoreCp))
  return 1 / (1 + Math.exp(-boundedScore / scale))
}

function classifyMove(
  move: { from: Square; to: Square; promotion?: string; captured?: string; san: string },
  pieceType: string,
  before: PositionEvaluation,
  after: PositionEvaluation,
  beforeFen: string,
  sanHistory: string[],
  playerRating: number,
): MoveAnnotation {
  // UCI scores are side-to-move relative. Negate the post-move score to
  // compare both positions from the perspective of the player who just moved.
  const centipawnLoss = Math.max(0, Math.round(before.scoreCp + after.scoreCp))
  const beforePoints = expectedPoints(before.scoreCp, playerRating)
  const afterPoints = expectedPoints(-after.scoreCp, playerRating)
  const expectedPointsLost = Math.max(0, Math.min(1, beforePoints - afterPoints))
  const playedUci = toUci(move.from, move.to, move.promotion)
  const isBestMove = before.bestMove === playedUci
  let bestMoveSan: string | null = null
  if (before.bestMove) {
    try {
      bestMoveSan = new Chess(beforeFen).move(toChessMove(before.bestMove)).san
    } catch {
      bestMoveSan = before.bestMove
    }
  }

  const opponentCanTakeMovedPiece = after.bestMove?.slice(2, 4) === move.to
  let quality: MoveQuality

  // Opening labels take precedence over engine-quality labels while the played
  // move remains inside one of the recognised opening-book lines.
  if (isBookMove(sanHistory)) {
    quality = 'Book'
  } else if (beforePoints < 0.45 && afterPoints >= 0.5) {
    quality = 'Great'
  } else if (
    isBestMove &&
    expectedPointsLost <= 0.02 &&
    !move.captured &&
    ['n', 'b', 'r', 'q'].includes(pieceType) &&
    opponentCanTakeMovedPiece &&
    beforePoints < 0.9 &&
    afterPoints >= 0.45
  ) {
    quality = 'Brilliant'
  } else if (beforePoints >= 0.6 && afterPoints < 0.5 && expectedPointsLost >= 0.1) {
    quality = 'Miss'
  } else if (move.san.includes('+') && expectedPointsLost > 0.02 && expectedPointsLost <= 0.1 && !isBestMove) {
    // A checking move that remains playable but is not engine-best can be
    // tactically awkward to meet; this is a lightweight Tricky heuristic.
    quality = 'Tricky'
  } else if (isBestMove && expectedPointsLost <= 0.005) {
    quality = 'Best'
  } else if (expectedPointsLost <= 0.02) {
    quality = 'Excellent'
  } else if (expectedPointsLost <= 0.05) {
    quality = 'Good'
  } else if (expectedPointsLost <= 0.1) {
    quality = 'Inaccuracy'
  } else if (expectedPointsLost <= 0.2) {
    quality = 'Mistake'
  } else {
    quality = 'Blunder'
  }

  return { quality, centipawnLoss, expectedPointsLost, bestMove: before.bestMove, bestMoveSan, evaluationAfter: after }
}

async function applyPlayedMove(moveInput: { from: Square; to: Square; promotion?: 'q' | 'r' | 'b' | 'n' }) {
  const beforeFen = game.value.fen()
  const pieceType = game.value.get(moveInput.from)?.type ?? 'p'
  let beforeEvaluation: PositionEvaluation | null = null

  if (mode.value === 'coach') {
    analysisBusy.value = true
    try {
      beforeEvaluation = coachBaseline.value ?? await analyzer.evaluatePosition(beforeFen)
    } catch (error) {
      analysisError.value = error instanceof Error ? error.message : 'Move analysis failed.'
    }
  }

  const move = game.value.move(moveInput)
  lastMove.value = { from: move.from, to: move.to }
  clearSelection()
  playMoveSound(move)

  if (mode.value === 'coach' && beforeEvaluation) {
    try {
      const afterEvaluation = await analyzer.evaluatePosition(game.value.fen())
      moveAnnotations.value[game.value.history().length - 1] = classifyMove(move, pieceType, beforeEvaluation, afterEvaluation, beforeFen, game.value.history(), difficulty.value)
      coachBaseline.value = afterEvaluation
      analysisError.value = ''
    } catch (error) {
      analysisError.value = error instanceof Error ? error.message : 'Move analysis failed.'
      coachBaseline.value = null
    }
  }
  if (mode.value === 'coach') analysisBusy.value = false

  refreshBoard()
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
    if (uci && game.value.turn() === 'b') await applyPlayedMove(toChessMove(uci))
  } catch (error) {
    engineError.value = error instanceof Error ? error.message : 'The engine encountered an error.'
  } finally {
    engineThinking.value = false
    analysisBusy.value = false
    refreshBoard()
  }
}

function playMoveSound(move: ReturnType<Chess['move']>) {
  if (game.value.isCheckmate() || game.value.isStalemate() || game.value.isDraw()) {
    playSound('gameEnd')
  } else if (game.value.isCheck()) {
    playSound('check')
  } else if (move.promotion) {
    playSound('promote')
  } else if (move.isKingsideCastle() || move.isQueensideCastle()) {
    playSound('castle')
  } else if (move.captured) {
    playSound('capture')
  } else {
    playSound('move')
  }
}

async function completePromotion(piece: 'q' | 'r' | 'b' | 'n') {
  if (!pendingPromotion.value) return
  const { from, to } = pendingPromotion.value
  pendingPromotion.value = null
  await applyPlayedMove({ from, to, promotion: piece })
  if (!game.value.isGameOver()) void playEngineMove()
}

async function handleSquareClick(square: Square) {
  if (!engineReady.value || engineThinking.value || analysisBusy.value || analysisOpen.value || gameOver.value || pendingPromotion.value || game.value.turn() !== 'w') return

  const piece = game.value.get(square)

  if (selectedSquare.value && legalTargets.value.includes(square)) {
    const movingPiece = game.value.get(selectedSquare.value)
    if (movingPiece?.type === 'p' && square[1] === '8') {
      pendingPromotion.value = { from: selectedSquare.value, to: square }
      return
    }
    const from = selectedSquare.value
    await applyPlayedMove({ from, to: square })
    if (!game.value.isGameOver()) void playEngineMove()
    return
  }

  if (piece?.color === 'w') {
    selectedSquare.value = square
    legalTargets.value = game.value.moves({ square, verbose: true }).map((move) => move.to)
    playSound('select')
  } else {
    clearSelection()
  }
}

async function startNewGame() {
  if (engineThinking.value || analysisBusy.value || analysisRunning.value) return
  game.value = new Chess()
  playSound('select')
  lastMove.value = null
  clearSelection()
  pendingPromotion.value = null
  moveAnnotations.value = []
  coachBaseline.value = null
  analysisOpen.value = false
  reviewFen.value = null
  analysisError.value = ''
  engineError.value = ''
  refreshBoard()
  if (mode.value === 'coach') {
    analysisBusy.value = true
    try {
      coachBaseline.value = await analyzer.evaluatePosition(game.value.fen())
    } catch (error) {
      analysisError.value = error instanceof Error ? error.message : 'Could not prepare coach mode.'
    } finally {
      analysisBusy.value = false
    }
  }
}

async function setMode(nextMode: GameMode) {
  if (mode.value === nextMode || engineThinking.value || analysisBusy.value || analysisOpen.value || analysisRunning.value) return
  mode.value = nextMode
  if (nextMode === 'coach') moveAnnotations.value = []
  coachBaseline.value = null
  analysisError.value = ''
  if (nextMode === 'coach' && !gameOver.value) {
    analysisBusy.value = true
    try {
      coachBaseline.value = await analyzer.evaluatePosition(game.value.fen())
    } catch (error) {
      analysisError.value = error instanceof Error ? error.message : 'Could not prepare coach mode.'
    } finally {
      analysisBusy.value = false
    }
  }
}

async function analyzeGame() {
  if (analysisRunning.value || !gameOver.value || game.value.history().length === 0) return
  analysisOpen.value = true
  analysisRunning.value = true
  analysisError.value = ''
  analysisMoves.value = []
  analysisProgress.value = 0
  reviewFen.value = new Chess().fen()
  analysisCursor.value = 0
  refreshBoard()

  try {
    const replay = new Chess()
    let previous = await analyzer.evaluatePosition(replay.fen(), 500)
    const history = game.value.history({ verbose: true })
    const reviewed: ReviewedMove[] = []

    for (let index = 0; index < history.length; index += 1) {
      const item = history[index]
      const beforeFen = replay.fen()
      const pieceType = replay.get(item.from)?.type ?? 'p'
      const move = replay.move({ from: item.from, to: item.to, ...(item.promotion ? { promotion: item.promotion } : {}) })
      const after = await analyzer.evaluatePosition(replay.fen(), 350)
      const annotation = classifyMove(move, pieceType, previous, after, beforeFen, replay.history(), difficulty.value)
      reviewed.push({ ...annotation, san: move.san, color: move.color, from: move.from, to: move.to, fen: replay.fen() })
      previous = after
      analysisMoves.value = [...reviewed]
      analysisProgress.value = Math.round(((index + 1) / history.length) * 100)
    }

    moveAnnotations.value = reviewed.map(({ quality, centipawnLoss, expectedPointsLost, bestMove, bestMoveSan, evaluationAfter }) => ({ quality, centipawnLoss, expectedPointsLost, bestMove, bestMoveSan, evaluationAfter }))
    if (reviewed.length) setReviewMove(0)
  } catch (error) {
    analysisError.value = error instanceof Error ? error.message : 'Game analysis failed.'
  } finally {
    analysisRunning.value = false
    refreshBoard()
  }
}

function setReviewMove(index: number) {
  if (index < 0 || index >= analysisMoves.value.length) return
  analysisCursor.value = index
  reviewFen.value = analysisMoves.value[index].fen
  refreshBoard()
}

function closeAnalysis() {
  if (analysisRunning.value) return
  analysisOpen.value = false
  reviewFen.value = null
  refreshBoard()
}

const currentReview = computed(() => analysisMoves.value[analysisCursor.value] ?? null)
const whiteEvaluation = computed(() => {
  const move = currentReview.value
  if (!move) return 0
  return move.color === 'w' ? -move.evaluationAfter.scoreCp : move.evaluationAfter.scoreCp
})
const whiteEvalPercent = computed(() => Math.max(5, Math.min(95, 50 + whiteEvaluation.value / 20)))
const evaluationText = computed(() => {
  const score = whiteEvaluation.value / 100
  return score > 0 ? `+${score.toFixed(1)}` : score.toFixed(1)
})
const displayedLastMove = computed(() => {
  void revision.value
  if (analysisOpen.value && currentReview.value) {
    return { from: currentReview.value.from, to: currentReview.value.to }
  }
  // Read the destination from the actual chess history, not the UI's
  // separate last-move state, so the board marker cannot get out of sync.
  const history = game.value.history({ verbose: true })
  const latest = history[history.length - 1]
  return latest ? { from: latest.from, to: latest.to } : lastMove.value
})
const displayedMoveAnnotation = computed(() => {
  void revision.value
  if (analysisOpen.value) return currentReview.value
  if (mode.value !== 'coach') return null
  return moveAnnotations.value[game.value.history().length - 1] ?? null
})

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

onBeforeUnmount(() => { engine.destroy(); analyzer.destroy() })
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

      <div class="mode-switch" role="group" aria-label="Game mode">
        <button :class="{ active: mode === 'play' }" :disabled="engineThinking || analysisBusy || analysisOpen" @click="setMode('play')">Play</button>
        <button :class="{ active: mode === 'coach' }" :disabled="engineThinking || analysisBusy || analysisOpen" @click="setMode('coach')">Coach</button>
        <span>{{ mode === 'play' ? 'Review your game when it ends.' : 'Get move feedback as you play.' }}</span>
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

          <div class="board-with-eval">
            <div v-if="analysisOpen && evalBarVisible" class="eval-bar" aria-label="Evaluation bar">
              <div class="eval-bar-white" :style="{ height: `${whiteEvalPercent}%` }"></div>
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
                  { 'last-move': displayedLastMove && (displayedLastMove.from === square.name || displayedLastMove.to === square.name) },
                  { 'legal-target': legalTargets.includes(square.name) },
                ]"
                :aria-label="`${square.name}${square.piece ? `, ${square.piece.color === 'w' ? 'white' : 'black'} ${square.piece.type}` : ''}`"
                :disabled="!engineReady || engineThinking || analysisBusy || analysisOpen || gameOver"
                @click="handleSquareClick(square.name)"
              >
                <span v-if="square.name.startsWith('a')" class="rank-coordinate">{{ square.name[1] }}</span>
                <span v-if="square.name.endsWith('1')" class="file-coordinate">{{ square.name[0] }}</span>
                <span
                  v-if="square.piece"
                  class="piece"
                  :class="square.piece.color === 'w' ? 'white-piece' : 'black-piece'"
                >{{ symbolFor(square) }}</span>
                <span
                  v-if="displayedMoveAnnotation && displayedLastMove?.to === square.name"
                  class="move-annotation-float"
                  :class="`quality-${displayedMoveAnnotation.quality.toLowerCase()}`"
                  :title="`${displayedMoveAnnotation.quality} move`"
                  :aria-label="`${displayedMoveAnnotation.quality} move`"
                >{{ qualitySymbol(displayedMoveAnnotation.quality) }}</span>
              </button>
            </div>
            <div v-if="pendingPromotion" class="promotion-overlay" role="dialog" aria-modal="true" aria-labelledby="promotion-title">
              <div class="promotion-dialog">
                <p id="promotion-title">Promote your pawn</p>
                <span class="promotion-subtitle">Choose the piece you want.</span>
                <div class="promotion-choices">
                  <button v-for="choice in promotionChoices" :key="choice" class="promotion-choice" :aria-label="`Promote to ${choice === 'q' ? 'queen' : choice === 'r' ? 'rook' : choice === 'b' ? 'bishop' : 'knight'}`" @click="completePromotion(choice)">
                    {{ pieceSymbols[`w${choice}`] }}
                    <small>{{ choice === 'q' ? 'Queen' : choice === 'r' ? 'Rook' : choice === 'b' ? 'Bishop' : 'Knight' }}</small>
                  </button>
                </div>
                <button class="promotion-cancel" @click="pendingPromotion = null; clearSelection()">Cancel</button>
              </div>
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
              <span>{{ analysisBusy ? 'MOVE ANALYSIS' : engineThinking ? 'ENGINE TURN' : gameOver ? 'GAME OVER' : 'GAME STATUS' }}</span>
            </div>
            <h2>{{ turnText }}</h2>
            <p v-if="analysisBusy" class="status-subtitle">Evaluating the position and grading the move.</p>
            <p v-else-if="!gameOver && !engineThinking" class="status-subtitle">
              {{ game.isCheck() ? 'Check!' : 'Take your time. There is no clock.' }}
            </p>
            <p v-else-if="engineThinking" class="status-subtitle">Calculating the next move.</p>
            <p v-else class="status-subtitle">Start a new game whenever you're ready.</p>
            <p v-if="analysisError && !analysisOpen" class="analysis-error">{{ analysisError }}</p>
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
                <span class="move-cell">
                  <span class="move-san">{{ row.white }}</span>
                  <span v-if="row.whiteAnalysis" class="move-quality" :class="`quality-${row.whiteAnalysis.quality.toLowerCase()}`">{{ qualitySymbol(row.whiteAnalysis.quality) }} {{ row.whiteAnalysis.quality }}</span>
                </span>
                <span class="move-cell">
                  <span class="move-san black-san">{{ row.black || '…' }}</span>
                  <span v-if="row.blackAnalysis" class="move-quality" :class="`quality-${row.blackAnalysis.quality.toLowerCase()}`">{{ qualitySymbol(row.blackAnalysis.quality) }} {{ row.blackAnalysis.quality }}</span>
                </span>
              </div>
            </div>
            <div v-else class="empty-history">
              <span class="empty-icon">♙</span>
              <span>Your moves will appear here.</span>
            </div>
          </section>

          <button v-if="gameOver && moveRows.length && !analysisOpen" class="analyse-game-button" :disabled="analysisRunning || analysisBusy" @click="analyzeGame">
            <span>✦</span> Analyse game
          </button>

          <section v-if="analysisOpen" class="analysis-card">
            <div class="section-heading">
              <div>
                <p class="eyebrow">GAME REVIEW</p>
                <h3>Move analysis</h3>
              </div>
              <button class="text-button" :disabled="analysisRunning" @click="closeAnalysis">Close</button>
            </div>
            <div v-if="analysisRunning" class="analysis-progress">
              <div class="progress-track"><span :style="{ width: `${analysisProgress}%` }"></span></div>
              <span>Analysing moves… {{ analysisProgress }}%</span>
            </div>
            <p v-if="analysisError" class="analysis-error">{{ analysisError }}</p>
            <template v-if="currentReview">
              <div class="review-result">
                <span class="move-quality large-quality" :class="`quality-${currentReview.quality.toLowerCase()}`">{{ qualitySymbol(currentReview.quality) }} {{ currentReview.quality }}</span>
                <strong>{{ currentReview.san }}</strong>
                <span class="centipawn-loss">{{ (currentReview.expectedPointsLost * 100).toFixed(1) }} EP loss</span>
              </div>
              <p class="best-move-note">Engine's top move: <strong>{{ currentReview.bestMoveSan ?? currentReview.bestMove ?? 'No legal move' }}</strong></p>
              <div class="evaluation-row">
                <span>Position evaluation</span>
                <strong>{{ evaluationText }}</strong>
              </div>
              <button class="toggle-eval-button" @click="evalBarVisible = !evalBarVisible">
                {{ evalBarVisible ? 'Hide evaluation bar' : 'Show evaluation bar' }}
              </button>
              <div class="analysis-navigation">
                <button :disabled="analysisCursor === 0" @click="setReviewMove(analysisCursor - 1)">← Previous</button>
                <span>{{ analysisCursor + 1 }} / {{ analysisMoves.length }}</span>
                <button :disabled="analysisCursor >= analysisMoves.length - 1" @click="setReviewMove(analysisCursor + 1)">Next →</button>
              </div>
            </template>
            <p v-else-if="!analysisRunning && !analysisError" class="setting-note">Preparing game review…</p>
          </section>

          <button class="new-game-button" :disabled="engineThinking || analysisBusy || analysisRunning || !engineReady" @click="startNewGame">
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
