// LaTeX Workspace · 2026-12-20 · Review immutable editions, with the draft available only to authors.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Archive, BookOpenText, Check, Columns2, Download, FileText, MessageSquare, MessagesSquare, Send, X } from 'lucide-react'
import type { ProofView, ProofNote, ProofTarget } from '@coltex/shared'
import { useLocale, setLocale } from '@/lib/i18n'
import type { SessionUser } from '@/lib/auth'
import { request, ApiError } from '@/lib/api'
import { useMediaQuery } from '@/lib/use-media-query'
import { LogoMark, SourceLink } from '@/components/brand'
import { AuthorPanes } from '@/components/AuthorPanes'
import { useAuthorView } from '@/components/author-view'
import '@/components/author.css'
import { ProofPdf } from './ProofPdf'
import { Article } from './Article'
import './proof.css'
import { ChangeSummary } from './ChangeSummary'
import { GuestLinks } from './GuestLinks'

type Form = { mode:'publish'|'reply'|'comment'|'suggest'; target?:ProofTarget; initial?:string; note?:string }
const post = <T,>(url:string,body:unknown) => request<T>(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
const actionLabel = {
  suggest:['建議修改','Suggest edit'],comment:['留言','Comment'],reply:['回覆','Reply'],acknowledge:['已人工處理','Handled manually'],
  publish:['建立送審版','Create edition'],accept:['接受','Accept'],reject:['拒絕','Reject'],withdraw:['撤回','Withdraw'],
  resolve:['解決','Resolve'],reopen:['重開','Reopen'],conflict:['位置有變動','Passage changed'],started:['套用中','Applying'],
  interrupted:['待人工確認','Check manually'],
}
type Action = keyof typeof actionLabel
const stateLabel = {
  open:['未處理','Open'],check:['待確認','Check manually'],applying:['套用中','Applying'],accepted:['已接受','Accepted'],
  rejected:['已拒絕','Rejected'],withdrawn:['已撤回','Withdrawn'],resolved:['已解決','Resolved'],
}
const pending = (n:ProofNote) => ['open','check','applying'].includes(n.state)
const explain = (e:unknown,zh:boolean) => e instanceof ApiError ? e.message : zh?'無法連線，請重新整理。':'Could not connect. Refresh to retry.'

type ReviewView = ProofView & {guest?:{label:string;expiresAt:string}}
type PageProps = {id:string;user:Pick<SessionUser,'id'>} &
  ({guest:true;onEnded:()=>void} | {guest?:false;onEnded?:never})

export default function ProofPage({id,user,guest,onEnded}:PageProps) {
  const zh=useLocale()==='zh-TW'
  const label=(key:Action)=>actionLabel[key]?.[zh?0:1] ?? key
  const base=(guest?'/api/guest/':'/api/proof/')+id
  const narrow=useMediaQuery('(max-width: 960px)')
  const panes=useAuthorView('proof-'+user.id,id,narrow)
  const [view,setView]=useState<ReviewView>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [draft,setDraft]=useState<Form>()
  const [focused,focus]=useState<ProofTarget>()
  const [widePanel,setWide]=useState(true)
  const [phonePanel,setPhone]=useState(false)
  const [closed,showClosed]=useState(false)
  const panel=narrow?phonePanel:widePanel
  const toggle=narrow?setPhone:setWide
  const selected=useRef('')
  const ticket=useRef(0)
  const refresh=useCallback(async (edition=selected.current)=>{
    const serial=++ticket.current
    try {
      const v=await request<ReviewView>(base+(!guest && edition?'?edition='+edition:''),{signal:AbortSignal.timeout(15000)})
      if(serial!==ticket.current) return
      selected.current=v.edition?.id ?? ''
      setView(v)
      setError('')
    } catch(e) {
      if(serial!==ticket.current) return
      if(e instanceof ApiError && [401,403,404,410].includes(e.status)){
        if (guest) onEnded()
        setDraft(undefined)
        setView(undefined)
        selected.current=''
      }
      setError(explain(e,zh))
    }
  },[base,zh,guest,onEnded])
  useEffect(()=>{
    void refresh()
    return ()=>{++ticket.current}
  },[refresh])
  const viewer=view?.role==='viewer'
  const owner=view?.role==='owner'
  const author=owner || view?.role==='editor'
  const edition=view?.edition
  useEffect(()=>{
    if(busy || (!guest && (draft || (viewer && edition)))) return
    const check=()=>{if(!document.hidden) void refresh()}
    const timer=setInterval(check,8000)
    if (guest) document.addEventListener('visibilitychange',check)
    return ()=>{
      clearInterval(timer)
      document.removeEventListener('visibilitychange',check)
    }
  },[busy,draft,guest,viewer,edition?.id,refresh])
  const expiresAt=view?.guest?.expiresAt
  useEffect(()=>{
    if (!guest || !expiresAt) return
    // Do not leave a previously loaded review open past expiry if the network drops.
    const now=()=>Date.parse(expiresAt)-Date.now()
    const check=()=>{if(now()<=0) onEnded()}
    const timer=setInterval(check,1000)
    document.addEventListener('visibilitychange',check)
    return ()=>{
      clearInterval(timer)
      document.removeEventListener('visibilitychange',check)
    }
  },[guest,expiresAt,onEnded])
  const layout=viewer?'pdf':panes.layoutPref
  const resource=base+'/'+edition?.id
  const positionKey=panes.project+':'+edition?.id
  function jump(target:ProofTarget) {
    if(layout!=='split') panes.reveal(target.kind==='prose'?'editor':'pdf')
    focus({...target})
    if(narrow) setPhone(false)
  }
  async function save(body:Record<string,unknown>,note?:string) {
    setBusy(true)
    ++ticket.current
    setError('')
    try {
      if(draft?.mode==='publish'){
        const {id}=await post<{id:string}>(base,body)
        focus(undefined)
        showClosed(false)
        await refresh(id)
      }else{
        const saved=await post<ProofNote>(resource+'/notes'+(note?'/'+note:''),body)
        showClosed(!pending(saved))
        toggle(true)
        focus(saved.target)
        await refresh()
      }
      setDraft(undefined)
    }catch(e){
      if(guest && e instanceof ApiError && e.status===403) await refresh()
      setError(explain(e,zh))
    }
    finally{setBusy(false)}
  }
  function compose(target:ProofTarget,mode:'suggest'|'comment',initial?:string){
    setError('')
    setDraft({target,mode,initial})
  }
  const publish=<button className="pw-primary" disabled={busy} onClick={()=>{setError('');setDraft({mode:'publish'})}}>
    <Send/>{label('publish')}</button>
  const notes=view?.notes ?? []
  const open=notes.filter(pending).length
  const by=(e:ProofNote['events'][number])=><><bdi>{e.name}</bdi>{e.actor.startsWith('guest:') && <small className="pw-guest">{zh?'訪客':'Guest'}</small>}</>
  return <main className="pw author-workspace">
    <header className="pw-head">
      {guest?<LogoMark/>:<a href={author?'#/project/'+id:'#/'} className="pw-back" aria-label={author?(zh?'返回草稿':'Back to draft'):(zh?'所有專案':'Projects')}>
        <ArrowLeft/><LogoMark/></a>}
      <div className="pw-name"><strong>{view?.name ?? 'LaTeX Workspace'}</strong>
        <span>{view?.guest && <><bdi>{view.guest.label}</bdi> · </>}{viewer?(zh?'閱讀':'Reading'):zh?'送審與討論':'Review'}</span></div>
      {edition && !viewer && <nav aria-label={zh?'版面':'Layout'}>
        <button aria-pressed={layout==='editor'} onClick={()=>panes.changeLayout('editor')}><BookOpenText/>{zh?'文章':'Article'}</button>
        {!narrow && <button aria-pressed={layout==='split'} onClick={()=>panes.changeLayout('split')}><Columns2/>{zh?'雙欄':'Split'}</button>}
        <button aria-pressed={layout==='pdf'} onClick={()=>panes.changeLayout('pdf')}><FileText/>PDF</button>
      </nav>}
      <div className="pw-meta">
        <button onClick={()=>void setLocale(zh?'en':'zh-TW')}>{zh?'EN':'繁中'}</button>
        <SourceLink/>
        {edition && !viewer && <button aria-label={zh?'討論':'Discussions'} aria-pressed={panel} onClick={()=>toggle(!panel)}>
          <MessagesSquare/>{open}</button>}
      </div>
    </header>
    {error && !draft && <div role="alert" className="pw-alert">{error} <button onClick={()=>void refresh()}>{zh?'重試':'Retry'}</button></div>}
    {view && !edition && <section className="pw-empty">
      <BookOpenText/><h1>{owner?(zh?'準備送審':'Prepare for review'):(zh?'等待送審':'Waiting for a review copy')}</h1>
      <p>{owner?(zh?'將草稿編譯成獨立版本。共同作者可閱讀這一版，並在文章或 PDF 上留下意見。':
        'Compile a separate copy. Collaborators can read it and leave feedback on the article or PDF.'):
        (zh?'作者建立送審版後，文件會顯示在這裡。':'The document will appear here when the owner creates an edition.')}</p>
      {owner && publish}
    </section>}
    {view && edition && <>
      <div className="pw-bar">
        {guest?<span className="pw-version">{zh?'第 '+edition.number+' 版':'Edition '+edition.number}</span>:
        <select aria-label={zh?'送審版本':'Edition'} value={edition.id} disabled={busy || !author}
          onChange={e=>{focus(undefined);showClosed(false);void refresh(e.target.value)}}>
          {view.editions.map(e=><option key={e.id} value={e.id}>{e.number} · {e.name}</option>)}
        </select>}
        {view.guest?<span className="pw-until">{zh?'到期 ':'Expires '}
          {new Date(view.guest.expiresAt).toLocaleString(zh?'zh-TW':'en',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>:
          <time>{new Date(edition.at).toLocaleDateString(zh?'zh-TW':'en')}</time>}
        <a href={resource+'/paper.pdf'} download="document.pdf" aria-label={zh?'下載 PDF':'Download PDF'}><Download/>PDF</a>
        {author && <a href={resource+'/source.zip'} download="source.zip" aria-label={zh?'下載原始碼 ZIP':'Download source ZIP'}><Archive/>ZIP</a>}
        {!viewer && <ChangeSummary view={view} base={base} actorId={user.id} zh={zh}/>}
        {owner && <GuestLinks key={edition.id} id={id} edition={edition} zh={zh}/>}
        {owner && publish}
      </div>
      <div className="pw-body">
        <AuthorPanes key={edition.id} layout={layout} storageKey={panes.project+':ratio'}
          editor={!viewer && <Article view={view} zh={zh} positionKey={positionKey+':text'} compose={compose}
            highlight={focused?.kind==='prose'?focused:undefined}/>}
          preview={<ProofPdf url={resource+'/paper.pdf'} zh={zh} positionKey={positionKey+':pdf'}
            onSelect={viewer?undefined:t=>compose(t,t.kind==='region'?'comment':'suggest')}
            focus={focused?.kind==='prose'?undefined:focused}/>} />
        {panel && !viewer && <>
          {narrow && <button className="pw-shade" onClick={()=>toggle(false)} aria-label={zh?'關閉討論':'Close discussions'}/>}
          <aside className="pw-margin">
            <div className="pw-tabs">
              <button aria-pressed={!closed} onClick={()=>showClosed(false)}>{zh?'討論':'Discussion'} {open}</button>
              <button aria-pressed={closed} onClick={()=>showClosed(true)}>{zh?'已處理':'Closed'} {notes.length-open}</button>
              <button onClick={()=>toggle(false)} aria-label={zh?'收合':'Collapse'}><X/></button>
            </div>
            {(closed?notes.length===open:!open) && <div className="pw-quiet"><MessageSquare/>
              {closed?(zh?'尚無已處理的討論。':'No closed discussions yet.'):(zh?'尚無待處理的意見。':'No open discussions.')}</div>}
            {notes.filter(n=>pending(n)!==closed).reverse().map(n=>{
              const first=n.events[0]!
              const mine=first.actor===user.id
              const action=(key:Action)=><button disabled={busy} className={key==='accept'?'pw-primary':''}
                onClick={()=>key==='reply'?setDraft({mode:'reply',target:n.target,note:n.id}):void save({action:key},n.id)}>
                {key==='accept' && <Check/>}{label(key)}</button>
              return <section key={n.id} className="pw-note">
                <div><strong>{by(first)}</strong><span>{stateLabel[n.state][zh?0:1]}</span></div>
                <button className="pw-quote" onClick={()=>jump(n.target)}>
                  {n.target.kind!=='prose' && <small>PDF · {zh?'第 '+n.target.page+' 頁':'p. '+n.target.page}</small>}
                  {n.replacement?<><del>{n.target.quote}</del> <ins>{n.replacement}</ins></>:n.target.quote||(zh?'框選區域':'Selected area')}
                </button>
                {n.state==='check' && <p>{zh?'請在草稿中核對。此建議不會自動寫入。':'Check this change in the draft. Manual editing is required.'}</p>}
                {n.events.map((e,i)=>e.action!=='started' && (e.message||i>0)?<p key={i}>
                  {i>0 && <b>{by(e)} · {label(e.action as Action)} </b>}{e.message}</p>:null)}
                {n.state!=='applying' && <footer>
                  {action('reply')}
                  {pending(n) && n.replacement && owner && <>{action(n.state==='check'?'acknowledge':'accept')}{action('reject')}</>}
                  {pending(n) && n.replacement && mine && action('withdraw')}
                  {!n.replacement && (owner||mine) && action(n.state==='resolved'?'reopen':'resolve')}
                </footer>}
              </section>
            })}
          </aside>
        </>}
      </div>
    </>}
    {draft && <Compose form={draft} zh={zh} label={label} busy={busy} error={error}
      close={()=>{setDraft(undefined);setError('')}} save={save}/>}
  </main>
}

function Compose({form,zh,label,busy,error,close,save}:{
  form:Form;zh:boolean;label:(key:Action)=>string;busy:boolean;error:string;close:()=>void
  save:(body:Record<string,unknown>,note?:string)=>Promise<void>
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const {target,mode}=form
  const [text,write]=useState('')
  const [replacement,change]=useState(form.initial??target?.quote??'')
  const [suggest,setSuggest]=useState(mode==='suggest')
  const publish=mode==='publish'
  const title=label(mode==='suggest'&&!suggest?'comment':mode)
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    const field=el.querySelector('input,textarea') as HTMLInputElement
    field.focus()
    if(form.initial) field.setSelectionRange(field.value.length,field.value.length)
    return ()=>el.close()
  },[form.initial])
  return <dialog ref={dialog} className="pw-dialog" onCancel={e=>{e.preventDefault();if(!busy)close()}} aria-labelledby="pw-title">
    <form onSubmit={e=>{
      e.preventDefault()
      const message=text.trim()||undefined
      void save(publish?{name:message}:mode==='reply'?{action:'reply',message}:{target,message,replacement:suggest?replacement:undefined},form.note)
    }}>
      <h2 id="pw-title">{title}</h2>
      {publish ? <>
        <p>{zh?'將目前儲存的草稿編譯並分享給專案成員。審閱者與讀者僅能存取最新版，作者仍可查看歷次送審紀錄。':
          'Compile the saved draft for project members. Reviewers and readers see only the latest edition. Authors keep access to earlier editions.'}</p>
        <label>{zh?'版本名稱':'Edition name'}<input required maxLength={100} value={text} onChange={e=>write(e.target.value)} /></label>
      </>:<>
        {target?.quote && <blockquote>{target.quote}</blockquote>}
        {mode==='suggest' && target?.kind==='text' && <button type="button" onClick={()=>setSuggest(!suggest)}>
          {label(suggest?'comment':'suggest')}</button>}
        {suggest && <label>{zh?'建議改為':'Suggested wording'}<textarea rows={4} maxLength={4000} required value={replacement} onChange={e=>change(e.target.value)} /></label>}
        <label>{suggest?(zh?'說明（選填）':'Reason (optional)'):title}
          <textarea rows={3} required={!suggest} maxLength={4000} value={text} onChange={e=>write(e.target.value)} /></label>
      </>}
      {error && <div role="alert" className="pw-alert">{error}</div>}
      <footer>
        <button type="button" disabled={busy} onClick={close}>{zh?'取消':'Cancel'}</button>
        <button className="pw-primary" disabled={busy||(suggest?(!replacement.trim()||replacement===target?.quote):!text.trim())}>
          {busy?(zh?'處理中…':'Working…'):publish?(zh?'編譯並送審':'Compile and share'):(zh?'送出':'Send')}</button>
      </footer>
    </form>
  </dialog>
}
