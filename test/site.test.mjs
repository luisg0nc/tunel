// tunel.luisg.me (`site/`) is one page, the toolkit on MOLDA's bench, published as it is by GitHub Pages. This reads it
// as Pages would serve it: what it links to, what it loads, and that it names no computer's path.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const site = fileURLToPath(new URL('../site/', import.meta.url))
const ORIGIN = 'https://tunel.luisg.me'
const MOLDA = 'https://molda.luisg.me/'
const CHAPTER = 'https://molda.luisg.me/tunel/'
const INSTALL = 'https://molda.luisg.me/install/'
const SOURCE = 'https://github.com/luisg0nc/tunel'

/** The other toolkits, whose sites the strip at the page's foot leads to. */
const KIN = ['torno', 'pino', 'limite', 'tunel'].filter((id) => id !== 'tunel')

const PAGE = ['/', '/index.html']

const images = (at, names) => names.split(' ').map((name) => `${at}/${name}`)

/** Every file the site publishes. The bench's sheet, script and fonts are the same on each toolkit's site;
    `toolkit.css` and `toolkit.js` are this toolkit's own. */
const FILES = [
  ...images('/css', 'bench.css toolkit.css'),
  ...images('/js', 'bench.js toolkit.js'),
  ...images('/fonts', 'barlow-latin-400-normal.woff2 barlow-latin-500-normal.woff2 barlow-latin-600-normal.woff2 barlow-latin-700-normal.woff2 barlow-semi-condensed-latin-600-normal.woff2 barlow-semi-condensed-latin-700-normal.woff2 ibm-plex-mono-latin-400-normal.woff2 ibm-plex-mono-latin-500-normal.woff2 OFL-Barlow.txt OFL-IBM-Plex-Mono.txt'),
  ...images('/icons', 'tunel.svg torno.svg'),
  '/CNAME',
  '/.nojekyll'
]

/** The file GitHub Pages answers an address with, or null for its 404. */
function served(address) {
  const path = address.endsWith('/') ? `${address}index.html` : address
  const file = join(site, path)
  return existsSync(file) && statSync(file).isFile() ? file : null
}

const text = (address) => readFileSync(served(address), 'utf8')

const allFiles = () =>
  readdirSync(site, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `/${relative(site, join(entry.parentPath, entry.name)).split(sep).join('/')}`)

const SIGNATURES = { '.woff2': '774f4632' }

describe('the site', () => {
  it.each([...PAGE, ...FILES])('%s answers', (address) => {
    expect(served(address)).not.toBeNull()
    const signature = SIGNATURES[extname(address)]
    if (signature) expect(readFileSync(served(address)).subarray(0, 4).toString('hex')).toBe(signature)
  })

  it('lists every file it publishes', () => {
    const known = new Set([...PAGE, ...FILES])
    expect(allFiles().filter((file) => !known.has(file))).toEqual([])
  })

  it('is published at its own name', () => {
    expect(text('/CNAME').trim()).toBe(new URL(ORIGIN).host)
  })
})

describe('the page', () => {
  const html = () => text('/')

  it('is the one page', () => {
    expect(html()).toContain('<h1>tunel puts your parts in a wind tunnel.</h1>')
  })

  it('has a button to get MOLDA, one to the manual chapter and one to the source', () => {
    expect(html()).toContain(`<a class="btn primary" href="${INSTALL}">Get MOLDA</a>`)
    expect(html()).toContain(`<a class="btn" href="${CHAPTER}">Read the manual</a>`)
    expect(html()).toContain(`<a class="btn" href="${SOURCE}">`)
  })

  it('leads to the other three toolkits and to MOLDA at its foot', () => {
    const strip = html().match(/<!-- kin -->([\s\S]*)<!-- \/kin -->/)[1]
    for (const id of KIN) expect(strip).toContain(`href="https://${id}.luisg.me/"`)
    expect(strip).toContain(`href="${MOLDA}"`)
    expect(strip).not.toContain(`href="${ORIGIN}/"`)
    expect(strip).toMatch(/<span class="kin-tile" aria-current="page"/)
  })

  it('links to its own anchors and files, and elsewhere only over https', () => {
    const ids = new Set([...html().matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))
    for (const [, href] of html().matchAll(/<a\b[^>]*?\shref="([^"]+)"/g)) {
      if (href.startsWith('#')) expect(ids.has(href.slice(1)), href).toBe(true)
      else if (!href.startsWith('https://')) expect(served(posix.resolve('/', href)), href).not.toBeNull()
    }
  })

  it('names no path of a computer', () => {
    for (const file of allFiles().filter((file) => /\.(html|css|js)$/.test(file))) {
      expect(text(file), file).not.toMatch(/\/home\/|\/Users\/|file:\/\/|[A-Z]:\\\\/)
    }
  })

  it('has no long dash', () => {
    expect(html()).not.toMatch(/[–—]/)
  })

  it('carries both trademark lines at its foot', () => {
    const footer = html().match(/<footer[\s\S]*<\/footer>/)[0].replace(/\s+/g, ' ')
    expect(footer).toContain('This offering is not approved or endorsed by OpenCFD Limited.')
    expect(footer).toContain('OPENFOAM® is a registered trade mark of OpenCFD Limited.')
  })

  it('names OpenFOAM only as the program it runs, never as its own', () => {
    expect(html()).not.toMatch(/OpenFOAM®?\s+(toolkit|by tunel)|tunel'?s OpenFOAM/i)
  })
})

describe('what the site loads', () => {
  const sheets = () => allFiles().filter((file) => file.endsWith('.css'))
  const scripts = () => allFiles().filter((file) => file.endsWith('.js'))
  const htmls = () => allFiles().filter((file) => file.endsWith('.html'))

  /** The addresses a browser fetches by itself: not a link to follow, nor what a preview of the link reads. */
  function fetched(file) {
    const body = text(file)
    // `url(#name)` is a pattern of the page's own drawing, not a file.
    if (file.endsWith('.css')) return [...body.matchAll(/url\(\s*['"]?([^'")#][^'")]*)/g)].map((m) => m[1])
    if (file.endsWith('.js')) return [...body.matchAll(/(?:from\s+|import\s*\(?\s*|href=\\?["'])['"]?([\w./-]+\.(?:js|svg|png|css))/g)].map((m) => m[1])
    return [
      ...[...body.matchAll(/<(?:img|script|source|video|image|iframe|audio)\b[^>]*?\s(?:src|srcset|href|poster)="([^"]+)"/g)].map((m) => m[1]),
      ...[...body.matchAll(/<link\b(?![^>]*rel="canonical")[^>]*?\shref="([^"]+)"/g)].map((m) => m[1])
    ]
  }

  it('is all its own, and all there', () => {
    for (const file of [...htmls(), ...sheets(), ...scripts()]) {
      for (const address of fetched(file)) {
        expect(address, file).not.toMatch(/^([a-z]+:|\/\/)/i)
        expect(served(posix.resolve(posix.dirname(file), address)), `${address} of ${file}`).not.toBeNull()
      }
    }
  })

  it('asks nothing of the network from a sheet or a script', () => {
    for (const file of sheets()) expect(text(file), file).not.toContain('@import')
    for (const file of scripts()) {
      expect(text(file), file).not.toMatch(/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|document\.cookie|localStorage/)
      expect(text(file).replaceAll('http://www.w3.org/2000/svg', ''), file).not.toMatch(/https?:/)
    }
  })

  it('names its own address in full only to a preview of the link', () => {
    for (const [, address] of text('/').matchAll(new RegExp(`content="(${ORIGIN}[^"]*)"`, 'g'))) {
      expect(served(address.slice(ORIGIN.length))).not.toBeNull()
    }
  })
})
