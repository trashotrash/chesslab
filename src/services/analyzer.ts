import type { Square } from 'chess.js'

export type PositionEvaluation = {
  /** Centipawns from the side-to-move perspective. Mate scores are mapped to +/- 10000. */
  scoreCp: number
  bestMove: string | null
}

type PendingEvaluation = {
  resolve: (evaluation: PositionEvaluation) => void
  reject: (error: Error) => void
  timeout: number
}

export class StockfishAnalyzer {
  private worker: Worker | null = null
  private readyPromise: Promise<void> | null = null
  private pending: PendingEvaluation | null = null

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

        if (this.pending && line.startsWith('info ')) {
          const cp = line.match(/\bscore cp (-?\d+)/)
          const mate = line.match(/\bscore mate (-?\d+)/)
          if (cp) this.latestScore = Number(cp[1])
          else if (mate) {
            const distance = Number(mate[1])
            this.latestScore = distance === 0 ? 10000 : Math.sign(distance) * (10000 - Math.min(999, Math.abs(distance)))
          }
        }

        const bestMove = line.match(/^bestmove\s+(\S+)/)
        if (bestMove && this.pending) {
          window.clearTimeout(this.pending.timeout)
          const pending = this.pending
          this.pending = null
          pending.resolve({
            scoreCp: this.latestScore ?? 0,
            bestMove: bestMove[1] === '(none)' ? null : bestMove[1],
          })
        }
      }

      worker.onerror = () => {
        const error = new Error('Stockfish analysis worker failed to load.')
        reject(error)
        if (this.pending) {
          window.clearTimeout(this.pending.timeout)
          this.pending.reject(error)
          this.pending = null
        }
      }

      worker.postMessage('uci')
    })

    return this.readyPromise
  }

  private latestScore: number | null = null

  async evaluatePosition(fen: string, moveTime = 350): Promise<PositionEvaluation> {
    await this.initialize()
    if (!this.worker) throw new Error('Stockfish analysis is unavailable.')
    if (this.pending) throw new Error('An analysis is already running.')

    this.latestScore = null
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        const pending = this.pending
        this.pending = null
        this.worker?.terminate()
        this.worker = null
        this.readyPromise = null
        pending?.reject(new Error('Position analysis timed out.'))
      }, 15_000)

      this.pending = { resolve, reject, timeout }
      // Analysis always uses Stockfish's strongest playing setting. The
      // opponent Elo slider is never passed to this worker.
      this.worker!.postMessage('setoption name UCI_LimitStrength value false')
      this.worker!.postMessage('setoption name Skill Level value 20')
      this.worker!.postMessage('setoption name MultiPV value 1')
      this.worker!.postMessage('setoption name Hash value 128')
      this.worker!.postMessage('ucinewgame')
      this.worker!.postMessage(`position fen ${fen}`)
      this.worker!.postMessage(`go movetime ${moveTime}`)
    })
  }

  destroy(): void {
    if (this.pending) {
      window.clearTimeout(this.pending.timeout)
      this.pending.reject(new Error('Analysis stopped.'))
      this.pending = null
    }
    this.worker?.terminate()
    this.worker = null
    this.readyPromise = null
  }
}

export function toUci(from: Square, to: Square, promotion?: string): string {
  return `${from}${to}${promotion ?? ''}`
}
