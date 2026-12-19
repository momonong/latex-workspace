'use strict'
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { lab, post, file, receipt, dir } = require('./lab.cjs')
const { build } = require('./builds.cjs')
const fixed = process.argv[2] === 'private'
const tag = fixed ? 'private' : 'stock'
lab(async ({owner}) => {
  const results = []
  for (const engine of ['pdflatex', 'lualatex']) {
    for (const backend of ['bibtex', 'biber']) {
      const name = [tag, engine, backend].join('-')
      const {id} = await post(owner, '/projects', { name, engine })
      const biber = backend === 'biber'
      const source = [
        '\\documentclass{article}',
        biber ? '\\usepackage[backend=biber]{biblatex}\\addbibresource{refs.bib}' : '',
        '\\begin{document}',
        'A synthetic baseline~\\cite{lab}.',
        biber ? '\\printbibliography' : '\\bibliographystyle{plain}\\bibliography{refs}',
        '\\end{document}', '',
      ].join('\n')
      await file(owner, id, 'main.tex', source)
      await file(owner, id, 'refs.bib', '@book{lab,author={Avery Example},title={Synthetic Results},publisher={Lab Press},year={2026}}\n')
      const {info} = await build(owner, id, name)
      const text = info.pages ? readFileSync(dir + '/' + name + '.txt', 'utf8') : ''
      const complete = info.status === 'success' && !info.unresolved && /Synthetic\s+Results/i.test(text)
      results.push({id, ...info, complete})
      receipt(tag, results)
      if (!complete) process.exitCode = 1
      if (biber && fixed && complete) {
        await file(owner, id, 'refs.bib', '@book{lab,author={Avery Example},title={Revised Results},publisher={Lab Press},year={2026}}\n')
        const warm = await build(owner, id, name + '-update', false)
        const updated = readFileSync(dir + '/' + name + '-update.txt', 'utf8')
        assert.match(updated, /Revised\s+Results/)
        assert.doesNotMatch(updated, /Synthetic\s+Results/)
        results.push({id, ...warm.info, updated: true})
        receipt(tag, results)
      }
    }
  }
})
