import { copyFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const source = resolve('node_modules/stockfish/bin')
const destination = resolve('public/engine')
const files = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
]

await mkdir(destination, { recursive: true })
for (const file of files) {
  await copyFile(resolve(source, file), resolve(destination, file))
}
console.log('Stockfish lite single-threaded engine copied to public/engine.')
