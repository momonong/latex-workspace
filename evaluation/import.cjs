'use strict'
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { dirname, basename, join } = require('node:path')
const { lab, base, receipt, dir, pause } = require('./lab.cjs')
const { button, screenshot } = require('./edit.cjs')
const { unzip } = require('./builds.cjs')

lab(async ({ owner }) => {
  const file = process.argv[2]
  const original = readFileSync(file)
  const sha = createHash('sha256').update(original).digest('hex')
  assert.equal(sha, 'ba536e28a947c6e7b340cb366c5745a589b260a11f6098c1621fb4317196450d')
  const zip = execFileSync('zip', ['-q','-',basename(file)], {cwd:dirname(file)})
  const page = await owner.newPage()
  page.setDefaultTimeout(14000)
  await page.goto(base)
  await button(page, 'Import').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type=file]').setInputFiles({ name:'IEEE bare demo.zip', mimeType: 'application/zip', buffer: zip })
  const [res] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/projects/import?')),
    button(dialog,'Import').click(),
  ])
  const {project, warnings} = await res.json()
  assert.equal(project.rootFile, basename(file))
  assert.deepEqual(warnings, [])
  if (process.argv[3] === 'workspace') await page.getByRole('radio', {name:'Editor & PDF', exact:true}).click()
  await page.locator('.pdfViewer canvas:visible').first().waitFor()
  await pause(650)
  await screenshot(page,'gallery')
  const download = async (name, dest) => {
    const [download] = await Promise.all([page.waitForEvent('download'),page.getByRole('link',{ name, exact:true }).click()])
    await download.saveAs(join(dir,dest))
  }
  await download('Download source', 'gallery-out.zip')
  await download('Download PDF', 'gallery.pdf')
  const result = {
    sha, root: project.rootFile, warnings, byteIdentical: original.equals(unzip(join(dir,'gallery-out.zip'),basename(file))),
    compiled: execFileSync('pdftotext',[join(dir,'gallery.pdf'),'-']).toString().includes('The abstract goes here'),
  }
  receipt('gallery',result)
  console.log(result)
  assert.ok(result.byteIdentical && result.compiled)
})
