import type { Square } from 'chess.js'

type PendingMove = {
  resolve: (move: string | null) => void
  reject: (error: Error) => void
  timeout: number
}

export class StockfishEngine {
  private worker: Worker | null = null
  private readyPromise: Promise<void> | null = null
  private pendingMove: PendingMove | null = null

  initialize(): Promise<void> {
    if (this.readyPromise) return this.readyPromise

    this.readyPromise = new Promise((resolve, reject) => {
      const worker = new Worker('/engine/stockfish-19-lite-single.js')
      this.worker = worker

      worker.onmessage = (event: MessageEvent<string>) => {
        const line = String(event.data).trim()

        if (line === 'uciok') {
          worker.postMessage('isready')
          return
        }

        if (line === 'readyok') {
          resolve()
          return
        }

        const bestMove = line.match(/^bestmove\s+(\S+)/)
        if (bestMove && this.pendingMove) {
          window.clearTimeout(this.pendingMove.timeout)
          const pending = this.pendingMove
          this.pendingMove = null
          pending.resolve(bestMove[1] === '(none)' ? null : bestMove[1])
        }
      }

      worker.onerror = () => {
        const error = new Error('Stockfish could not be loaded. Check that the engine files are present in public/engine.')
        reject(error)
        this.pendingMove?.reject(error)
        this.pendingMove = null
      }

      worker.postMessage('uci')
    })

    return this.readyPromise
  }

  async getBestMove(fen: string, elo: number): Promise<string | null> {
    await this.initialize()
    if (!this.worker) throw new Error('Stockfish is not available.')
    if (this.pendingMove) throw new Error('Stockfish is already thinking.')

    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.pendingMove = null
        reject(new Error('Stockfish took too long to respond.'))
      }, 20_000)

      this.pendingMove = { resolve, reject, timeout }

      // Stockfish's UCI_Elo option starts at 1320. Below that, Skill Level
      // provides the beginner range while UCI_LimitStrength remains enabled.
      const engineElo = Math.max(1320, Math.min(3190, elo))
      const skillLevel = elo < 1320
        ? Math.max(0, Math.min(20, Math.round((elo - 400) / 80)))
        : 20

      this.worker!.postMessage('setoption name UCI_LimitStrength value true')
      this.worker!.postMessage(`setoption name UCI_Elo value ${engineElo}`)
      this.worker!.postMessage(`setoption name Skill Level value ${skillLevel}`)
      this.worker!.postMessage('ucinewgame')
      this.worker!.postMessage(`position fen ${fen}`)
      this.worker!.postMessage('go movetime 900')
    })
  }

  destroy(): void {
    if (this.pendingMove) {
      window.clearTimeout(this.pendingMove.timeout)
      this.pendingMove.reject(new Error('Engine stopped.'))
      this.pendingMove = null
    }
    this.worker?.terminate()
    this.worker = null
    this.readyPromise = null
  }
}

export function toChessMove(uci: string): {
  from: Square
  to: Square
  promotion?: 'q' | 'r' | 'b' | 'n'
} {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    ...(uci.length > 4
      ? { promotion: uci[4] as 'q' | 'r' | 'b' | 'n' }
      : {}),
  }
}
