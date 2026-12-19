'use strict'
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync, mkdirSync, mkdtempSync } = require('node:fs')
const { createHash } = require('node:crypto')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { lab, api, get, post, create, file, source, receipt, dir } = require('./lab.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')
const unzip = (path, name) => execFileSync('unzip', ['-p', path, name])
const zip = (files) => {
  const cwd = mkdtempSync(join(dir, 'fixture-'))
  mkdirSync(join(cwd, 'parts'))
  for (const [name, content] of Object.entries(files)) writeFileSync(join(cwd, name), content)
  return execFileSync('zip', ['-q', '-', ...Object.keys(files)], { cwd })
}
async function build(ctx, id, name, clean = true) {
  const start = Date.now()
  const res = await post(ctx, '/projects/' + id + '/compile', { clean })
  const wallMs = Date.now() - start
  const url = '/projects/' + id + '/builds/' + res.buildId + '/'
  const info = { name, start, status: res.status, workerMs: res.durationMs, wallMs }
  if (res.status !== 'success') console.log(res.message, res.diagnostics.slice(0, 2))
  for (const ext of ['pdf', 'log', 'blg', 'synctex.gz']) {
    if (!res.outputFiles.includes('output.' + ext)) continue
    const data = await get(ctx, url + 'output.' + ext)
    const path = join(dir, name + '.' + ext)
    writeFileSync(path, data)
    if (ext === 'log') {
      info.engine = data.toString().split('\n')[0].split(' (')[0]
      info.unresolved = /There were undefined|Citation .+ undefined|Reference .+ undefined|Missing character:/.test(data)
    }
    if (ext === 'blg') info.bibliography = data.toString().match(/BibTeX|Biber/i)?.[0]
    if (ext === 'pdf') {
      info.bytes = data.length
      info.pages = Number(execFileSync('pdfinfo', [path]).toString().match(/Pages:\s+(\d+)/)[1])
      const text = execFileSync('pdftotext', ['-layout', path, '-']).toString()
      writeFileSync(join(dir, name + '.txt'), text)
      info.unknownRefs = text.includes('??')
    }
  }
  console.log(info)
  return { info, url }
}
async function importAndCheck(ctx, name, bytes, files) {
  const { project, warnings } = await api(ctx, 'POST', '/projects/import?name=' + name, bytes, 'application/zip')
  const path = join(dir, name + '-out.zip')
  writeFileSync(path, await get(ctx, '/projects/' + project.id + '/download.zip'))
  const names = execFileSync('unzip', ['-Z1', path]).toString().trim().split('\n').filter(n => !n.endsWith('/'))
  assert.deepEqual(names.sort(), Object.keys(files).sort())
  for (const n of names) assert.equal(hash(unzip(path, n)), hash(files[n]), n)
  return { id: project.id, warnings, root: project.rootFile, identical: names.length }
}
async function matrix({ owner }) {
  const original = process.argv[2]
  const report = process.argv[3] === 'private' ? 'matrix-private' : 'builds'
  assert.equal(hash(readFileSync(original)), 'a2809826671d27b96dd4f789b0ac39dab1db3539ed64767533e5e6986c129ac1')
  const image = unzip(original, '1pixel.png')
  const archive = await importAndCheck(owner, 'original', readFileSync(original), {
    'main.tex': 'Test', '1pixel.png': image,
  })
  const results = { archive, compiles: [] }
  console.log('Original archive', archive)
  for (const name of ['pdftex', 'xetex', 'luatex', 'ieee-conference', 'ieee-journal', 'acm-sigconf', 'acm-journal', 'elsevier', 'elsevier-cas-dc']) {
    let id, files
    if (name.endsWith('tex')) {
      const cjk = name === 'xetex'
      const biber = name === 'luatex'
      const header = cjk ? '\\usepackage{xeCJK}\n\\setCJKmainfont{Noto Serif CJK TC}' :
        biber ? '\\usepackage[backend=biber]{biblatex}\n\\addbibresource{refs.bib}' : ''
      const main = [
        biber ? '% !TEX program = lualatex' : '% Keep comment and whitespace.',
        '\\documentclass{article}', '\\usepackage{amsmath,graphicx}', header,
        '\\newcommand{\\demo}[1]{\\textbf{#1}}',
        '\\begin{document}', '\\section{Evaluation}\\label{sec:eval}',
        cjk ? '繁體中文與 English 混排，臺灣學術研究。' : 'Synthetic manuscript.',
        '\\input{parts/methods}', biber ? '\\printbibliography' : '\\bibliographystyle{plain}\\bibliography{refs}',
        '\\end{document}', '',
      ].join('\n')
      files = { 'main.tex': main, '1pixel.png': image,
        'parts/methods.tex': [
          'We measured the \\demo{baseline} response in Table~\\ref{tab:a}.',
          'Figure~\\ref{fig:a} illustrates Equation~\\eqref{eq:a} in Section~\\ref{sec:eval}~\\cite{lab}.',
          '\\begin{equation}\\label{eq:a}E=mc^2\\end{equation}',
          '\\begin{table}[ht]\\centering\\begin{tabular}{lr}Trial & Value \\\\ A & 42\\end{tabular}\\caption{Readings}\\label{tab:a}\\end{table}',
          '\\begin{figure}[ht]\\centering\\includegraphics[height=8mm]{1pixel.png}\\caption{Sample}\\label{fig:a}\\end{figure}',
        ].join('\n'),
        'refs.bib': '@book{lab,author={Avery Example},title={Synthetic Results},publisher={Lab Press},year={2026}}\n',
      }
      const imported = await importAndCheck(owner, name, zip(files), files)
      results[name] = imported
      id = imported.id
    } else id = (await create(owner, name, name)).id
    const { info, url } = await build(owner, id, name)
    results.compiles.push(info)
    receipt(report, results)
    if (info.status !== 'success' || !info.pages || info.unknownRefs || info.unresolved) process.exitCode = 1
    if (name.endsWith('tex') && info.pages && info.status === 'success') {
      const text = readFileSync(join(dir, name + '.txt'), 'utf8').replace(/\s/g, '')
      assert.match(text, /SyntheticResults/i)
      assert.match(text, /Figure1/)
      assert.match(text, /Table1/)
      if (name === 'xetex') assert.match(text, /繁體中文與English混排，臺灣學術研究/)
      if (name === 'pdftex') {
        const { positions } = await get(owner, url + 'synctex/pdf?file=parts/methods.tex&line=1')
        assert.ok(positions.length)
        const { page, h, v } = positions[0]
        results.sync = (await get(owner, url + 'synctex/code?' + new URLSearchParams({ page, h, v }))).position
        const { width, height } = positions[0]
        const center = { page, h: h + width / 2, v: v - height / 2 }
        results.center = (await get(owner, url + 'synctex/code?' + new URLSearchParams(center))).position
        console.log('SyncTeX', positions.length, results.sync, results.center)
        results.compiles.push((await build(owner, id, 'warm', false)).info)
        const exported = await get(owner, '/projects/' + id + '/download.zip')
        const again = await importAndCheck(owner, 'reimport', exported, files)
        results.compiles.push((await build(owner, again.id, 'reimport')).info)
      }
    }
    if (name === 'elsevier-cas-dc') {
      const original = await source(owner, id)
      const abstract = [
        'We evaluated draft consistency using an artificial manuscript that contained a table, a figure, and linked references.',
        'The test involved independent editing sessions, separated by a short network interruption.',
        'After reconnecting, we compared each stored file with its expected text and verified the compiled document.',
        'The synthetic example illustrates how the space reserved for an abstract interacts with author keywords and floating tables.',
      ].join(' ')
      const modified = original.replace('State the problem, what you did, and the main result in a few sentences.', abstract)
      assert.notEqual(modified, original)
      await file(owner,id,'main.tex',modified)
      results.compiles.push((await build(owner,id,'cas-longer-abstract')).info)
    }
    receipt(report, results)
  }
  if (results.compiles.some(r => r.status !== 'success' || !r.pages || r.unknownRefs || r.unresolved)) process.exitCode = 1
}
if (require.main === module) lab(matrix)
module.exports = { build, unzip }
