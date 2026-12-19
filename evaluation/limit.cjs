'use strict'
const assert = require('node:assert/strict')
const { lab, post, file, reviewText, receipt } = require('./lab.cjs')
const { build } = require('./builds.cjs')

lab(async ({ owner }) => {
  const {id} = await post(owner, '/projects', {name: 'Time budget', engine: 'lualatex'})
  await file(owner, id, 'main.tex', reviewText)
  const first = await build(owner, id, 'limited')
  const next = await post(owner, '/projects', {name: 'Next job', engine: 'pdflatex'})
  await file(owner, next.id, 'main.tex', reviewText)
  const second = await build(owner, next.id, 'next')
  receipt('limits', [first.info,second.info])
  assert.equal(first.info.status, 'timeout')
  assert.equal(second.info.status, 'success')
})
