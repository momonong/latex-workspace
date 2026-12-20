'use strict'
const assert = require('node:assert/strict')
const { lab, base, get, source, receipt, until, pause } = require('./lab.cjs')
const { project, radio, button, screenshot, enter, shows } = require('./edit.cjs')
const manuscript = String.raw`\documentclass{article}
\title{Manuscript review across research teams}
\author{Workspace Lab}
\begin{document}
\maketitle
\begin{abstract}
Our baseline shows a stable response.
We compared two writing workflows using a synthetic manuscript.
\end{abstract}
\section{Methods}\label{sec:m}
We reviewed twenty samples.

Teams edited the same passage in parallel. Independent reviewers read a fixed copy while the authors prepared the next draft.

Each annotation was linked to an edition. The authors compared the suggested wording with the original sentence before accepting the change.
\section{Results}
All four annotations remained available after the session ended.

See Section~\ref{sec:m}. The response was measured as $x^2+y^2$.
\begin{table}[h]\centering\begin{tabular}{lr}Group & Count\\A & 10\\B & 10\end{tabular}\caption{Synthetic samples}\end{table}
\end{document}
`
lab(async ({owner,editor,reviewer,viewer})=>{
  const id=await project(owner,'Collaborative writing study',['reviewer','editor','viewer'],manuscript)
  const errors=[]
  function observe(p){
    p.on('pageerror',e=>errors.push(e.name+': '+e.message.slice(0,120)))
    p.on('response',r=>{if(r.status()>=400) errors.push(r.status()+' '+new URL(r.url()).pathname)})
    p.setDefaultTimeout(17000)
    return p
  }
  const review=async ctx=>{
    const p=observe(await ctx.newPage())
    await p.goto(base+'/#/project/'+id)
    return p
  }
  const a=observe(await enter(owner,id))
  const click=(p,name)=>button(p,name).click()
  const shot=async(p,name)=>{await p.evaluate(()=>document.fonts.ready); await pause(350); await screenshot(p,'ws-'+name)}
  let r
  try {
    assert.equal(await radio(a,'Visual').getAttribute('aria-checked'),'true')
    assert.equal(await radio(a,'Editor only').getAttribute('aria-checked'),'true')
    await shot(a,'author')
    await radio(a,'Code').click()
    await radio(a,'Editor & PDF').click()
    await a.locator('.pdfViewer canvas:visible').first().waitFor()
    await shot(a,'split')
    await radio(a,'PDF only').click()
    await radio(a,'Editor only').click()
    await a.reload()
    await a.locator('.cm-content:visible').first().waitFor()
    assert.equal(await radio(a,'Code').getAttribute('aria-checked'),'true')
    await radio(a,'Visual').click()
    console.log('Author defaults, layout changes and saved preferences OK')
    await a.locator('a[href="#/proof/'+id+'"]').first().click()
    await click(a,'Create edition')
    await a.getByRole('dialog').locator('input').fill('Methods review')
    await click(a,'Compile and share')
    await a.locator('.pa-paper').waitFor({timeout:65000})
    r=await review(reviewer)
    const run=phrase=>r.locator('[data-run]').filter({hasText:phrase}).first()
    await run('Our baseline').click()
    await click(r,'Suggest edit')
    await r.getByRole('textbox',{name:'Suggested wording'}).fill('Our baseline shows a consistent response.')
    await r.locator('dialog textarea').last().fill('Use the same terminology as in the results.')
    await click(r,'Send')
    await r.locator('.pw-note ins').waitFor()
    assert.equal(await source(owner,id),manuscript)
    await run('twenty').click()
    await click(r,'Comment')
    await r.locator('dialog textarea').fill('Were the two groups equally sized?')
    await click(r,'Send')
    await r.getByText('Were the two groups equally sized?').waitFor()
    await shot(r,'review')
    await click(a,'Accept')
    await until(async()=> (await source(editor,id)).includes('consistent response.'),'accepted wording',12000)
    assert.equal(await source(owner,id),manuscript.replace('a stable','a consistent'))
    await a.getByRole('button',{name:/Discussion 1/}).click()
    await click(a,'Reply')
    await a.locator('dialog textarea').fill('Yes, there were ten per group.')
    await click(a,'Send')
    await a.getByText(/Yes, there/).waitFor()
    await click(a,'Resolve')
    await a.getByRole('button',{name:/Closed 2/}).waitFor()
    console.log('Real reviewer suggestion, exact author acceptance, comment/reply and resolution OK')
    await click(r,'Split')
    const canvas=r.locator('.proof-pdf .page canvas:visible').first()
    await canvas.waitFor()
    await click(r,'Select region')
    const b=await canvas.boundingBox()
    const start=[b.x+b.width*.31,b.y+b.height*.49]
    await r.mouse.move(...start);await r.mouse.down()
    await r.mouse.move(start[0]+120,start[1]+50,{steps:8});await r.mouse.up()
    await r.locator('dialog textarea').fill('Please check the group counts in this area.')
    await click(r,'Send')
    await r.getByText(/Please check/).waitFor()
    await click(r,'PDF')
    const item=r.locator('.proof-pdf .textLayer span').filter({hasText:'baseline'}).first()
    await item.waitFor()
    await item.scrollIntoViewIfNeeded()
    await item.dblclick()
    await click(r,'Suggest')
    await r.getByRole('textbox',{name:'Suggested wording'}).fill('Proposed PDF text')
    await click(r,'Send')
    await r.locator('.pw-note ins').filter({hasText:'Proposed PDF text'}).waitFor()
    await r.reload()
    await r.locator('.pw-note ins').filter({hasText:'Proposed PDF text'}).waitFor()
    const saved=await get(owner,'/proof/'+id)
    assert.equal(saved.notes.find(n=>n.target.kind==='text').state,'check')
    assert.ok(saved.notes.find(n=>n.target.kind==='region').target.rects.length)
    await shot(r,'pdf')
    const v=await review(viewer)
    await v.locator('.proof-pdf .page canvas:visible').first().waitFor()
    assert.equal(await v.locator('.pa-paper,.pw-margin').count(),0)
    assert.equal(await button(v,'Select region').count(),0)
    await v.getByTitle('Zoom in').click()
    console.log('Real PDF.js selection, region, persisted reload and read-only zoom OK')
    await click(r,'Article')
    await click(r,'繁中')
    await r.locator('.pa-paper').waitFor()
    for(const width of [1366,1024,768,390,320]){
      await r.setViewportSize({width,height:844})
      await pause(220)
      const overflow=await r.evaluate(()=>[...document.querySelectorAll('.pw-head,.pw-bar,.pa-tools,.pa-paper')].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className))
      await shot(r,'zh'+width)
      assert.deepEqual(overflow,[],'Horizontal overflow at '+width+' px '+overflow)
    }
    await click(r,'討論')
    await r.locator('.pw-margin').waitFor()
    assert.deepEqual(errors,[])
    receipt('workspace-ui',{id,passed:true,errors,widths:[1366,1024,768,390,320]})
    console.log('Bilingual review and viewport checks OK')
  } catch(error){
    console.log(errors)
    await shot(a,'a-failure')
    if(r) await shot(r,'r-failure')
    throw error
  }
})
