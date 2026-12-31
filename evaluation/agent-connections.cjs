'use strict'
const { chromium } = require('playwright'), crypto = require('node:crypto'), assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const http = require('node:http'), https = require('node:https')
const root='https://127.0.0.1:23691',resource=root+'/api/mcp'
// Local disposable stack only, see evaluation/README.md. No provider account or inference.
assert.equal(process.env.COLTEX_URL,root)
assert.match(process.env.LW_LAB ?? '',/^\/tmp\/lw-mcp\.[A-Za-z0-9]+$/)
assert.equal(process.env.LW_FRESH_LAB,'yes')
process.umask(0o077)
const evidence=mkdtempSync(process.env.LW_LAB+'/screens-')
console.log('Synthetic screens', evidence)
const home=mkdtempSync(process.env.LW_LAB+'/codex-')
const ca=home+'/ca.crt'
function openssl(...args){execFileSync('openssl',args,{cwd:home,stdio:'ignore'})}
openssl('req','-newkey','rsa:2048','-x509','-nodes','-days','1','-subj','/CN=LocalLab','-keyout','ca.key','-out','ca.crt')
openssl('req','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-keyout','server.key','-out','server.csr')
writeFileSync(home+'/san','subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n')
openssl('x509','-req','-in','server.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-out','server.crt','-days','1','-extfile','san')
const read=n=>require('node:fs').readFileSync(home+'/'+n)
const proxy=https.createServer({key:read('server.key'),cert:read('server.crt')},(req,res)=>{
  const u=new URL(req.url,root)
  const upstream=http.request({host:'127.0.0.1',port:23690,method:req.method,path:req.url,headers:req.headers},r=>{
    if(u.pathname.startsWith('/oauth/')||u.pathname.includes('well-known'))console.log('OAuth',u.pathname,r.statusCode)
    res.writeHead(r.statusCode,r.headers);r.pipe(res)
  })
  upstream.on('error',()=>res.destroy())
  req.pipe(upstream)
})
const sockets=new Set()
proxy.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))})
proxy.on('upgrade',(req,sock,head)=>{
 const server=require('node:net').connect(23690,'127.0.0.1',()=>{
   server.write('GET '+req.url+' HTTP/1.1\r\n'+Object.entries(req.headers).map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n')
   if(head.length)server.write(head)
   server.pipe(sock).pipe(server)
 })
 sock.on('error',()=>server.destroy())
 server.on('error',()=>sock.destroy())
 sock.on('close',()=>server.destroy())
})
let browser,active,stage,cli,cb,foreign=0
const say=s=>{stage=s;console.log(s)}
const rand=()=>crypto.randomBytes(32).toString('base64url')
const screen=async (p,n,w,h=900)=>{
  await p.setViewportSize({width:w,height:h})
  await p.waitForTimeout(250)
  await p.screenshot({path:evidence+'/'+n+w+'.png',animations:'disabled'})
  if(w===1440||n==='english'&&w===320){
    const style=await p.evaluate(()=>({font:getComputedStyle(document.body).fontFamily,margin:getComputedStyle(document.body).margin}))
    assert(style.font.includes('Geist Variable'))
    if(n==='setup'||n==='consent'||n==='task'){
      const html=await p.evaluate(()=>{
        const root=document.documentElement.cloneNode(true)
        root.querySelectorAll('input').forEach(e=>e.toggleAttribute('checked',e.checked))
        const options=document.querySelectorAll('option')
        root.querySelectorAll('option').forEach((e,i)=>e.toggleAttribute('selected',options[i].selected))
        // The inert editor underneath the modal is not part of this panel's visual inspection.
        if(root.querySelector('[role=dialog]'))root.querySelector('#root')?.remove()
        root.querySelectorAll('script,link:not([rel=stylesheet]),[nonce]').forEach(e=>e.remove())
        root.querySelectorAll('a').forEach(e=>e.setAttribute('href','#'))
        root.querySelectorAll('link[rel=stylesheet]').forEach(e=>e.setAttribute('href','.'+e.getAttribute('href')))
        return '<!doctype html>'+root.outerHTML
      })
      writeFileSync(evidence+'/'+n+'.html',html)
    }
    assert.equal(style.margin,'0px','stylesheet not applied')
  }
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+w)
}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const page=async (lang='zh-TW')=>{
 const ctx=await browser.newContext({locale:lang,ignoreHTTPSErrors:true,permissions:['clipboard-read','clipboard-write'],viewport:{width:1440,height:900}})
 await ctx.addInitScript(l=>localStorage.setItem('coltex:locale',l),lang)
 await ctx.route('**/*',r=>{
  const u=new URL(r.request().url())
  if(u.origin===root||u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)&&u.pathname.startsWith('/callback'))return r.continue()
  foreign++
  return r.abort()
 })
 ctx.setDefaultTimeout(6800)
 const p=await ctx.newPage()
 p.on('requestfailed',r=>{if(r.resourceType()==='stylesheet')console.log('failed stylesheet',r.failure())})

 p.on('pageerror',err=>console.log('pageerror',err.name))
 return p
}
async function api(p,method,url,data,status=200){
 const r=await p.request.fetch(root+url,{method,data,headers:{origin:root},timeout:90000})
 assert.equal(r.status(),status,url.split('?')[0].slice(0,24)+' '+r.status())
 return r.json()
}
async function codex(p){
 say('Real Codex CLI OAuth with temporary config, no inference')
 const exe=process.env.CODEX_EXE
 writeFileSync(home+'/config.toml','mcp_oauth_credentials_store = "file"\n[mcp_servers.latex-workspace]\nurl = "'+resource+'"\n')
 const env={HOME:home,PATH:process.env.PATH,CODEX_HOME:home,SSL_CERT_FILE:ca,CODEX_CA_CERTIFICATE:ca,NO_PROXY:'127.0.0.1,localhost',RUST_LOG:'off'}
 cli=spawn(exe,['mcp','login','latex-workspace','--no-browser'],{cwd:home,env,stdio:['pipe','pipe','pipe']})
 let out='',exit
 cli.stderr.on('data',b=>out+=b)
 cli.stdout.on('data',b=>out+=b)
 cli.on('exit',n=>exit=n)
 const fail=()=>{console.log('codex status',exit,'signals', ['certificate','invalid','unsupported','denied','authorization','success','registration','redirect','connection','timeout','failed','no browser'].filter(x=>out.toLowerCase().includes(x)));return false}
 let query
 for(let i=0;i<120;i++){
   query=out.match(/https:\/\/127\.0\.0\.1:23691\/oauth\/authorize\?[^\s]+/)?.[0]
   if(query||exit!==undefined)break
   await p.waitForTimeout(100)
 }
 if(!query)return fail()
 assert.equal(new URL(query).searchParams.get('resource'),resource)
 const res=await p.goto(query)
 if(res.status()>=400)return fail()
 await p.getByText('可存取的草稿',{exact:true}).waitFor()
 await p.locator('input[type=checkbox]').first().check()
 await p.locator('[name=mode][value=read]').check()
 await p.locator('[name=days][value="1"]').check()
 let returned
 await p.route('http://127.0.0.1:*/callback**',async route=>{
   returned=route.request().url()
   await route.fulfill({body:'Local callback received'})
 })
 await btn(p,'允許連線').click()
 for(let i=0;i<50&&!returned;i++)await p.waitForTimeout(100)
 await p.unroute('http://127.0.0.1:*/callback**')
 if(!returned)return fail()
 cli.stdin.end(returned+'\n')
 for(let i=0;i<65&&exit===undefined;i++)await p.waitForTimeout(100)
 if(exit!==0)return fail()
 return true
}
async function main(){
 await new Promise(ok=>proxy.listen(23691,'127.0.0.1',ok))
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
 const p=active=await page()
 say('Synthetic owner + private drafts')
 await api(p,'POST','/api/setup',{username:'geometry',password:rand()+'Ab78'})
 const {id:a}=await api(p,'POST','/api/projects',{name:'幾何圖形與量測',template:'ieee-conference'},201)
 const {id:other}=await api(p,'POST','/api/projects',{name:'獨立練習稿'},201)
 const settings=()=>p.goto(root+'/#/settings/connect-ai')
 say('Project assistant task copy')
 await p.goto(root+'/#/project/'+a)
 const start=p.getByText('AI 寫作',{exact:true}).first()
 await start.click()
 await p.locator('summary').filter({hasText:'交給 Codex'}).click()
 await p.getByLabel('選擇任務',{exact:true}).selectOption('3')
 await btn(p,'複製任務').click()
 const prompt=await p.evaluate(()=>navigator.clipboard.readText())
 assert(prompt.includes(a)&&prompt.includes('convert_to_template')&&!prompt.includes('Title of the Paper'))
 // Intercept at the click boundary. A browser cannot confirm OS dispatch or submission.
 const panel=p.getByRole('dialog').locator('details').filter({hasText:'交給 Codex'})
 assert.equal(await panel.locator('p').first().innerText(),prompt)
 await panel.evaluate(el=>{
   el.addEventListener('click',event=>{
     const link=event.target.closest('a')
     if(link){event.preventDefault();el.dataset.chosen=link.getAttribute('href')}
   })
 })
 for(const [label,prefix] of [['開啟 Codex','codex://new?prompt='],['開啟 Claude Code','claude-cli://open?q=']]){
   const link=panel.getByRole('link',{name:label,exact:true})
   await link.focus()
   await link.press('Enter')
   assert.equal(await panel.getAttribute('data-chosen'),prefix+encodeURIComponent(prompt))
 }
 await screen(p,'task',1440)
 await screen(p,'task',390)
 await screen(p,'task',320)
 assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
 await p.getByLabel('選擇任務',{exact:true}).selectOption('0')
 const check=await panel.locator('p').first().innerText()
 assert(check.includes(a)&&check!==prompt&&!check.includes('convert_to_template'))
 assert.equal(await panel.getByRole('link',{name:'開啟 Codex'}).getAttribute('href'),'codex://new?prompt='+encodeURIComponent(check))
 await btn(p,'複製任務').click()
 assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),check)
 await p.keyboard.press('Escape')
 await p.setViewportSize({width:1440,height:940})
 say('Owner-only editor consent switch')
 await btn(p,'共用').click()
 const canConnect=p.getByRole('switch',{name:'允許編輯者連接自己的 AI'})
 await canConnect.waitFor()
 assert.equal(await canConnect.getAttribute('aria-checked'),'false')
 await canConnect.click()
 await btn(p,'允許').click()
 await p.getByText('已允許編輯者連線',{exact:true}).waitFor()
 assert.equal(await canConnect.getAttribute('aria-checked'),'true')
 await canConnect.click()
 await p.getByText('已關閉並撤銷編輯者對此稿的連線權限',{exact:true}).waitFor()
 assert.equal(await canConnect.getAttribute('aria-checked'),'false')
 await p.keyboard.press('Escape')
 await settings()
 await p.getByText('設定 MCP 連線',{exact:true}).waitFor()
 await p.getByText('已複製',{exact:true}).waitFor({state:'hidden'})
 await p.locator('summary').filter({hasText:'怎麼套用會議範本'}).click()
 await p.getByText('自備 ZIP',{exact:false}).waitFor()
 await p.locator('summary').filter({hasText:'怎麼套用會議範本'}).click()
 say('Desktop and narrow connection instructions')
 for(const w of [1440,768,390,320])await screen(p,'setup',w)
 await p.getByRole('tab',{name:'Claude Code'}).click()
 await p.getByRole('button',{name:/複製指令/}).first().click()
 assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),'claude mcp add --transport http --scope user latex-workspace '+resource)
 await api(p,'PUT','/api/me/preferences',{theme:'moss'})
 const en=await page('en')
 await en.context().addCookies(await p.context().cookies())
 await en.goto(root+'/#/settings/connect-ai')
 await en.getByText('Set up an MCP connection',{exact:true}).waitFor()
 await en.getByRole('tab',{name:'Claude Code'}).click()
 await screen(en,'english',1440)
 await screen(en,'english',320)
 await en.setViewportSize({width:1440,height:900})
 await en.goto(root+'/#/project/'+a)
 await en.getByText('AI writing',{exact:true}).first().click()
 await en.locator('summary').filter({hasText:'Use Codex'}).click()
 await en.getByLabel('Choose a task',{exact:true}).selectOption('2')
 const href=await en.getByRole('link',{name:'Open Claude Code'}).getAttribute('href')
 assert(href.startsWith('claude-cli://open?q=')&&href.includes(a)&&href.includes('create_draft'))
 await screen(en,'handoff',1440)
 await screen(en,'handoff',320)
 await en.context().close()
 await p.bringToFront()
 await p.setViewportSize({width:1440,height:930})
 let returned
 cb=http.createServer((req,res)=>{if(req.url.startsWith('/callback?'))returned=new URL(req.url,'http://localhost');res.end('OK')})
 await new Promise(ok=>cb.listen(0,'127.0.0.1',ok))
 const redirect_uri='http://127.0.0.1:'+cb.address().port+'/callback'
 const {client_id}=await api(p,'POST','/oauth/register',{client_name:'本機排版練習',redirect_uris:[redirect_uri],token_endpoint_auth_method:'none'},201)
 const verifier=rand(),state=rand()
 const query=new URLSearchParams({client_id,redirect_uri,state,resource,scope:'workspace',response_type:'code',code_challenge_method:'S256',code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url')})
 await p.goto(root+'/oauth/authorize?'+query)
 await p.locator('[name=mode][value=fork]').waitFor()
 say('Consent and explicit opt-in')
 assert(await btn(p,'允許連線').isDisabled())
 await p.locator('input[value="'+a+'"]').check()
 await p.locator('[name=mode][value=fork]').check()
 await p.locator('[name=days][value="7"]').check()
 await p.getByText('另允許從內建範本或 ZIP',{exact:false}).click()
 for(const w of [1440,768,390,320])await screen(p,'consent',w)
 await btn(p,'允許連線').click()
 await p.waitForURL(redirect_uri+'?**')
 assert(returned.searchParams.get('state')===state)
 const res=await p.request.post(root+'/oauth/token',{form:{grant_type:'authorization_code',resource,code:returned.searchParams.get('code'),client_id,redirect_uri,code_verifier:verifier}})
 assert.equal(res.status(),200)
 const key=(await res.json()).access_token
 say('MCP TypeScript SDK handshake, discovery and authorized tool use')
 require('node:tls').setDefaultCACertificates([read('ca.crt').toString()])
 const [sdk]=require('node:fs').globSync('coltex/node_modules/.pnpm/@modelcontextprotocol+sdk@*/node_modules/@modelcontextprotocol/sdk/dist/cjs/client')
 const dir=require('node:path').resolve(sdk)
 const {Client}=require(dir+'/index.js')
 const {StreamableHTTPClientTransport}=require(dir+'/streamableHttp.js')
 const sdkClient=new Client({name:'synthetic-latex-client',version:'1.0.0'})
 try {
   await sdkClient.connect(new StreamableHTTPClientTransport(new URL(resource),{requestInit:{headers:{Authorization:'Bearer '+key}}}))
   const tools=await sdkClient.listTools()
   assert.equal(tools.tools.length,29)
   const listed=await sdkClient.callTool({name:'list_projects',arguments:{}})
   assert.deepEqual(JSON.parse(listed.content[0].text).projects.map(x=>x.id),[a])
 } finally { await sdkClient.close() }
 const rpc=(method,params)=>p.request.post(resource,{timeout:100000,data:{jsonrpc:'2.0',id:1,method,params},headers:{authorization:'Bearer '+key}})
 async function tool(name,args={},denied=false){
   const r=await rpc('tools/call',{name,arguments:args})
   assert.equal(r.status(),200)
   const result=(await r.json()).result
   assert.equal(!!result?.isError,denied,'tool: '+name+' '+(result?.isError?result.content[0].text.slice(0,75):''))
   if(denied)return
   const c=result.content[0]
   return c.type==='image'?c:JSON.parse(c.text)
 }
 say('MCP initialize, read, fork, edit, save and compare')
 assert((await (await rpc('initialize',{protocolVersion:'2025-11-25'})).json()).result.capabilities.tools)
 console.log('tools',(await (await rpc('tools/list',{})).json()).result.tools.length)
 assert.deepEqual((await tool('list_projects')).projects.map(x=>x.id),[a])
 await tool('list_files',{project:other},true)
 const file=project=>({project,path:'main.tex'})
 const initial=await tool('read_file',file(a))
 const b=(await tool('create_draft',{project:a,label:'B'})).id
 const edit={sha256:initial.sha256,old_text:'Title of the Paper',new_text:'Geometry of Tessellations'}
 await tool('edit_file',{...file(a),...edit},true)
 await tool('edit_file',{...file(b),...edit})
 await tool('edit_file',{...file(b),...edit},true)
 await tool('save_snapshot',{project:b,name:'課程報告完稿'})
 assert((await tool('compare_drafts',{project:a,other:b,path:'main.tex'})).changes[0].diff.includes(edit.new_text))
 assert((await tool('read_file',file(a))).text===initial.text)
 const checked=await tool('check_bibliography',{project:b})
 console.log('bibliography entries',checked.unique_entries,'missing',checked.missing_count)
 say('compile IEEEtran A/B and acmart with real TeX and PDF checks')
 const acm=(await tool('create_from_template',{template:'acm-sigconf',name:'幾何測量研討會'})).id
 const conv=await tool('convert_to_template',{project:b,label:'ACM',target:'acm-sigconf'})
 assert(conv.needsReview && conv.id!==a && conv.id!==b)
 assert.equal((await tool('read_file',file(a))).text,initial.text)
 assert.match((await tool('read_file',file(conv.id))).text,/acmart/)
 const templateCopy=await tool('convert_to_template',{project:b,label:'ACM-範本',target:{templateDraft:acm}})
 assert(templateCopy.needsReview && templateCopy.id!==b)
 for(const [type,project] of [['ieee-A',a],['ieee-B',b],['acm',acm],['IEEE-to-ACM',conv.id],['authorized-template',templateCopy.id]]){
   const c=await tool('compile',{project})
   console.log(type,c.status,c.has_pdf,c.errors,c.duration_ms)
   if(!c.has_pdf||c.errors) console.log(c.diagnostics.slice(0,3))
   assert(c.has_pdf && c.errors===0)
   const r=await p.request.get(root+'/api/projects/'+project+'/builds/'+c.build_id+'/output.pdf')
   assert.equal(r.status(),200)
   const text=execFileSync('pdftotext',['-','-'],{input:await r.body()}).toString().replace(/\s+/g,' ')
   if(project!==acm)assert(text.includes(edit.new_text)===(project!==a))
   if(project===b){
     say('export links, private ZIP and SyncTeX')
     const links=await tool('export_links',{project,build_id:c.build_id})
     assert(links.pdf.endsWith('/'+c.build_id+'/output.pdf'))
     assert.equal((await p.request.get(links.zip)).status(),200)
     assert.equal((await fetch('http://127.0.0.1:23690'+new URL(links.zip).pathname)).status,401)
     const line=initial.text.split('\n').findIndex(s=>s.includes('State the problem'))+1
     const boxes=(await tool('locate_in_pdf',{project,build_id:c.build_id,path:'main.tex',line,column:0})).boxes
     assert(boxes.length)
     const {h,v,page}=boxes[0]
     const match=await tool('locate_source',{project,build_id:c.build_id,h,v,page})
     assert.equal(match.source.path,'main.tex')
     console.log('SyncTeX',line,page,match.source.line)
     say('DOCX private download and single use')
     const {download}=await tool('export_word',{project})
     const docx=await p.request.get(download)
     assert.equal(docx.status(),200)
     assert.equal((await docx.body()).subarray(0,2).toString(),'PK')
     assert.equal((await p.request.get(download)).status(),404)
   }
   if(project===b)assert((await tool('view_pdf_page',{project,build_id:c.build_id,page:1})).type==='image')
 }
 const live=await tool('read_file',file(b))
 await tool('suggest_change',{...file(b),sha256:live.sha256,old_text:'State the problem',new_text:'Describe the problem',reason:'語句調整，保留其他內容。'})
 await settings()
 say('Review pending suggestion, accept and revoke in browser')
 await btn(p,'套用至草稿').waitFor()
 await screen(p,'active',1440,990)
 await screen(p,'active',390)
 await btn(p,'套用至草稿').click()
 await btn(p,'套用至草稿').waitFor({state:'detached'})
 assert((await tool('read_file',file(b))).text.includes('Describe the problem'))
 await btn(p,'撤銷').click()
 await btn(p,'撤銷連線').click()
 await btn(p,'撤銷').waitFor({state:'detached'})
 assert.equal((await rpc('ping',{})).status(),401)
 await p.setViewportSize({width:1400,height:940})
 const connected=await codex(p)
 console.log('codex-cli success',connected)
 console.log('unexpected outbound browser attempts',foreign)
 assert.equal(foreign,0)
 if(!connected)process.exitCode=2
}
main().catch(async e=>{
 console.error('failed step',stage,e.name,String(e.message).split('\n')[0].replace(/https?:\S+/g,'[url]').slice(0,140))
 if(active && stage!=='Real Codex CLI OAuth with temporary config, no inference')await active.screenshot({path:evidence+'/failure.png'}).catch(()=>{})
 process.exitCode=1
}).finally(async()=>{
 if(cli&&cli.exitCode===null)cli.kill()
 await browser?.close()
 cb?.close()
 cb?.closeAllConnections()
 proxy.close()
 proxy.closeAllConnections()
 for(const s of sockets)s.destroy()
 http.globalAgent.destroy()
 https.globalAgent.destroy()
 rmSync(home,{recursive:true,force:true})
 process.exit(process.exitCode ?? 0)
})
