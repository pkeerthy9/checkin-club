import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'

const files = [
  ['/', 'public/index.html', 'text/html'],
  ['/demo', 'public/demo.html', 'text/html'],
  ['/demo.js', 'public/demo.js', 'text/javascript'],
  ['/demo-pass.svg', 'public/demo-pass.svg', 'image/svg+xml'],
  ['/style.css', 'public/style.css', 'text/css'],
  ['/app.js', 'public/app.js', 'text/javascript'],
  ['/help.js', 'public/help.js', 'text/javascript'],
  ['/jsQR.js', 'node_modules/jsqr/dist/jsQR.js', 'text/javascript'],
]
const assets = Object.fromEntries(await Promise.all(files.map(async ([route, file, type]) =>
  [route, [await readFile(file, 'utf8'), type]],
)))
await build({
  entryPoints: ['sites/worker.js'],
  outfile: process.argv[2] || 'dist/server/index.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  plugins: [{
    name: 'check-in-assets',
    setup(builder) {
      builder.onResolve({ filter: /^check-in-assets$/ }, () => ({ path: 'assets', namespace: 'embedded' }))
      builder.onLoad({ filter: /^assets$/, namespace: 'embedded' }, () =>
        ({ contents: 'export default ' + JSON.stringify(assets), loader: 'js' }))
    },
  }],
})
