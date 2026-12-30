/**
 * A compact opening book of common, named opening continuations.
 *
 * A move is labelled Book only while the complete game score remains a prefix
 * of at least one line below. This is a recognition book, not an engine
 * repertoire or a claim that every listed continuation is theoretically best.
 */
const OPENING_LINES: string[][] = [
  // Open games: King's Pawn
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
  ['e4', 'e5', 'Nf3', 'Nf6'],
  ['e4', 'e5', 'Nc3', 'Nf6'],
  ['e4', 'e5', 'f4'],
  ['e4', 'e5', 'd4', 'exd4'],
  ['e4', 'e5', 'Nf3', 'd6'],
  ['e4', 'e5', 'Nf3', 'f5'],
  ['e4', 'e5', 'Nc3', 'Nc6'],
  // Semi-open games
  ['e4', 'c5', 'Nf3', 'd6'],
  ['e4', 'c5', 'Nf3', 'Nc6'],
  ['e4', 'c5', 'Nf3', 'e6'],
  ['e4', 'e6', 'd4', 'd5'],
  ['e4', 'c6', 'd4', 'd5'],
  ['e4', 'd5', 'exd5', 'Qxd5'],
  ['e4', 'Nf6', 'e5', 'Nd5'],
  ['e4', 'd6', 'd4', 'Nf6'],
  ['e4', 'g6', 'd4', 'Bg7'],
  ['e4', 'b6', 'd4', 'Bb7'],
  // Queen's Pawn openings
  ['d4', 'd5', 'c4', 'e6'],
  ['d4', 'd5', 'c4', 'c6'],
  ['d4', 'd5', 'c4', 'dxc4'],
  ['d4', 'Nf6', 'c4', 'g6'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'd5'],
  ['d4', 'Nf6', 'c4', 'c5'],
  ['d4', 'f5'],
  ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4'],
  ['d4', 'Nf6', 'Nf3', 'g6'],
  // Flank openings
  ['c4', 'e5'],
  ['c4', 'Nf6'],
  ['c4', 'c5'],
  ['Nf3', 'd5'],
  ['Nf3', 'Nf6'],
  ['Nf3', 'c5'],
  ['f4', 'd5'],
  ['b3', 'e5'],
  ['g3', 'd5'],
  ['b4', 'e5'],
  // Common continuations
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4'],
  ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6'],
  ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4'],
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'],
  ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'],
]

export function isBookMove(sanHistory: string[]): boolean {
  if (sanHistory.length === 0) return false
  return OPENING_LINES.some((line) =>
    sanHistory.length <= line.length &&
    sanHistory.every((san, index) => san === line[index]),
  )
}
