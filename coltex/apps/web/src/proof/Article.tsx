// LaTeX Workspace · 2026-12-20
import { useLayoutEffect, useRef, useState } from 'react'
import { MessageSquarePlus, PenLine } from 'lucide-react'
import type { ProofView, ProofTarget, ProofPart } from '@coltex/shared'
import { preference, remember } from '../components/author-view'
type Selection = Extract<ProofTarget, {kind:'prose'}>

export function Article({view,zh,positionKey,compose,highlight}:{
  view:ProofView; zh:boolean; positionKey:string; highlight?:Selection
  compose:(target:Selection,mode:'suggest'|'comment',initial?:string)=>void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const [selection,setSelection] = useState<Selection>()
  const [invalid,setInvalid] = useState(false)
  const symbols:Record<NonNullable<ProofPart['symbol']>,string> = zh?
    { math:'公式',reference:'引文',object:'詳見 PDF',figure:'圖',table:'表'}:
    { math:'Equation',reference:'Ref.',object:'See PDF',figure:'Figure',table:'Table'}
  useLayoutEffect(()=>{
    const node = scroll.current!
    node.scrollTop = Number(preference(positionKey))
    const save=()=>{ if (node.clientHeight) remember(positionKey,String(node.scrollTop)) }
    node.addEventListener('scroll',save)
    return ()=>node.removeEventListener('scroll',save)
  },[positionKey])
  useLayoutEffect(()=>{
    if (!highlight) return
    const el=scroll.current?.querySelector(`[data-run="${highlight.segment}"]`)
    el?.scrollIntoView({block:'center'})
    setSelection(highlight)
  },[highlight])
  function readSelection() {
    const s = window.getSelection()
    if (!s?.rangeCount || s.isCollapsed) return
    const range = s.getRangeAt(0)
    const el = range.startContainer.parentElement?.closest<HTMLElement>('[data-run]')
    if (!el || !el.contains(range.endContainer) || !scroll.current?.contains(el)) {
      setInvalid(true)
      setSelection(undefined)
      return
    }
    const prefix = range.cloneRange()
    prefix.selectNodeContents(el)
    prefix.setEnd(range.startContainer,range.startOffset)
    const quote=range.toString()
    const from=prefix.toString().length
    setInvalid(!quote.trim() || quote.length>4000)
    setSelection(quote.trim() && quote.length<=4000 ? {kind:'prose',segment:Number(el.dataset.run),quote,from,to:from+quote.length}:undefined)
  }
  const full = (segment:number,quote:string):Selection=>({kind:'prose',segment,quote,from:0,to:quote.length})
  const focusRun = (segment:number,quote:string)=>{
    if (window.getSelection()?.isCollapsed) {
      setSelection(full(segment,quote))
      setInvalid(false)
    }
  }
  const marked = new Set(view.notes.filter(n=>n.state==='open'||n.state==='check')
    .flatMap(n=>n.target.kind==='prose'?[n.target.segment]:[]))
  return <div className="pa-column">
    <div className="pa-tools">
      {selection ? <>
        <button className="pw-primary" onClick={()=>compose(selection,'suggest')}><PenLine/>{zh?'建議修改':'Suggest edit'}</button>
        <button onClick={()=>compose(selection,'comment')}><MessageSquarePlus/>{zh?'留言':'Comment'}</button>
        <button onClick={()=>{setSelection(undefined);window.getSelection()?.removeAllRanges()}}>{zh?'取消':'Cancel'}</button>
      </> : <span aria-live="polite">{invalid ? (zh?'請在同一段正文內選字，或切換到 PDF 標註。':'Select one passage or annotate the PDF.') :
        (zh?'點選句子或選取文字，即可建議修改或留言。':'Click a passage or select words to suggest edits or comment.')}</span>}
    </div>
    <div ref={scroll} className="pa-scroll">
      <article className="pa-paper" aria-label={zh?'送審文章':'Manuscript'}
        onPointerUp={()=>requestAnimationFrame(readSelection)}
        onKeyUp={e=>{ if (e.key==='Shift' || e.shiftKey) readSelection() }}>
        <div className="pa-kicker"><span>{zh?'審閱稿':'Review copy'} · {view.edition?.name}</span><span>{zh?'第':'No. '}{view.edition?.number}{zh?' 版':''}</span></div>
        {view.blocks[0]?.kind!=='title' && <h1>{view.name}</h1>}
        {!view.blocks.length && <p>{zh?'此模板請使用 PDF 審閱。':'Open the PDF to review this template.'}</p>}
        {view.blocks.map((block,i)=>{
          const Tag = block.kind==='title'?'h1':block.kind==='section'?'h2':block.kind==='p'?'p':'h3'
          return <Tag key={i}>{block.kind==='abstract' && (zh?'摘要':'Abstract')}
            {block.parts.map(({text,segment,symbol},j)=>{
              if(symbol) return <span key={j} className="pa-fixed" contentEditable={false}>{symbols[symbol]}</span>
              if(segment==null) return <span key={j}>{text}</span>
              const chosen=selection?.segment===segment
              return <span key={j} data-run={segment} tabIndex={0}
                aria-label={text} className={chosen?'pa-chosen':marked.has(segment)?'pa-mark':''}
                onClick={()=>focusRun(segment,text)}
                onKeyDown={e=>{
                  const selected = chosen ? selection! : full(segment,text)
                  if(e.key==='Enter'||(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey && e.key!==' ')){
                    e.preventDefault()
                    compose(selected,'suggest',e.key==='Enter'?undefined:e.key)
                  }
                }}
              >{text}</span>
            })}
          </Tag>
        })}
      </article>
    </div>
  </div>
}
