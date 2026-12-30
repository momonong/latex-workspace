// LaTeX Workspace · 2026-12-30 · The guide uses local examples only.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Check } from 'lucide-react'
import { useLocale } from '@/lib/i18n'
import { LogoMark } from './brand'
import { Button } from './ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { guideSteps, type GuideStep } from './guide-steps'

const GuideContext = createContext<{ label: string; open: boolean; show: () => void } | null>(null)

export function useGuide() {
  const guide = useContext(GuideContext)
  if (!guide) throw new Error('WorkspaceGuide is missing')
  return guide
}

export function GuideButton() {
  const guide = useGuide()
  return (
    <Button variant="ghost" onClick={guide.show} aria-haspopup="dialog" title={guide.label} className="max-md:size-11">
      <BookOpen />
      <span className="max-md:sr-only">{guide.label}</span>
    </Button>
  )
}

export function WorkspaceGuide({ open, onOpenChange, children }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const trigger = useRef<HTMLElement | null>(null)
  const zh = useLocale() === 'zh-TW'
  const label = zh ? '使用說明' : 'User guide'
  function show() {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    onOpenChange(true)
  }
  return (
    <GuideContext.Provider value={{ open, label, show }}>
      {children}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="lw-shell flex h-[min(42rem,calc(100dvh-1rem))] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-y-auto p-0 text-base sm:h-[min(42rem,calc(100dvh-2rem))] sm:max-w-[min(68rem,calc(100%-2rem))]"
          onOpenAutoFocus={event => {
            event.preventDefault()
            if (event.target instanceof HTMLElement) event.target.querySelector<HTMLElement>('[data-slot=dialog-title]')?.focus()
          }}
          onCloseAutoFocus={event => {
            event.preventDefault()
            trigger.current?.focus({ preventScroll: true })
            trigger.current = null
          }}
          onKeyDown={event => {
            if (event.key !== 'Escape') event.stopPropagation()
          }}
        >
          <Tour zh={zh} label={label} finish={() => onOpenChange(false)} />
        </DialogContent>
      </Dialog>
    </GuideContext.Provider>
  )
}

function Tour({ zh, label, finish }: { zh: boolean; label: string; finish: () => void }) {
  const [index, select] = useState(0)
  const currentTopic = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    currentTopic.current?.scrollIntoView({ block: 'nearest' })
  }, [index])
  const steps = guideSteps(zh)
  const step = steps[index]!
  const last = index === steps.length - 1
  const topics = zh ? '選擇主題' : 'Choose a topic'
  return (
    <>
      <header className="flex shrink-0 items-center gap-2 px-4 py-1.5 md:gap-3 md:px-6 md:py-3">
        <LogoMark size={24} />
        <DialogTitle tabIndex={-1} className="leading-snug outline-none md:text-lg">
          <span className="mr-3 hidden border-r border-(--lw-rule) pr-3 font-serif md:inline">LaTeX Workspace</span>{label}
        </DialogTitle>
        <span className="ml-auto text-sm text-muted-foreground tabular-nums">{index + 1} / {steps.length}</span>
        <DialogClose asChild>
          <Button variant="ghost" className="h-11 px-3 md:text-base">{last ? (zh ? '關閉' : 'Close') : (zh ? '略過' : 'Skip')}</Button>
        </DialogClose>
      </header>
      <select
        className="mx-3 mb-2 h-11 shrink-0 rounded-lg border border-input bg-card px-3 text-base min-[56rem]:hidden"
        aria-label={topics} value={index} onChange={event => select(Number(event.target.value))}
      >
        {steps.map(({ topic }, i) => <option key={topic} value={i}>{topic}</option>)}
      </select>
      <div className="flex min-h-40 flex-1 gap-4 p-2 pt-0 md:px-4 md:pb-4">
        <nav className="hidden w-56 shrink-0 flex-col gap-1 overflow-y-auto overscroll-contain min-[56rem]:flex lg:w-60" aria-label={topics}>
          {steps.map(({ topic, icon: Icon }, i) => (
            <button
              type="button" key={topic} ref={index === i ? currentTopic : null} aria-current={index === i ? 'step' : undefined}
              className="flex min-h-12 shrink-0 items-center gap-3 rounded-lg px-4 py-2 text-left leading-snug text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=step]:bg-(--lw-selected) aria-[current=step]:font-medium aria-[current=step]:text-foreground"
              onClick={() => select(i)}
            >
              <Icon className="size-5 shrink-0" strokeWidth={1.7} />{topic}
            </button>
          ))}
        </nav>
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
          <div key={index} tabIndex={0} role="region" aria-label={step.topic}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 leading-7 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:p-7 lg:px-10 lg:py-8">
            <div aria-live="polite" aria-atomic="true">
              <h3 className="text-2xl text-balance leading-snug font-semibold tracking-tight md:text-[1.75rem]">{step.title}</h3>
              <p className="mt-3 whitespace-pre-line md:text-lg md:leading-8">{step.instruction}</p>
            </div>
            <Example step={step} zh={zh} />
            <p className="mt-5 text-balance text-muted-foreground md:mt-6">{step.tip}</p>
          </div>
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-2 md:px-7 md:py-4 lg:px-10">
            <Button variant="ghost" disabled={index === 0} onClick={() => select(index - 1)} className="h-11 md:px-4 md:text-base">
              <ArrowLeft />{zh ? '上一步' : 'Back'}
            </Button>
            <Button onClick={last ? finish : () => select(index + 1)} className="h-11 md:px-5 md:text-base">
              {last ? <><Check />{zh ? '完成導覽' : 'Finish guide'}</> : <>{zh ? '下一步' : 'Next'}<ArrowRight /></>}
            </Button>
          </footer>
        </section>
      </div>
    </>
  )
}

function Example({ step, zh }: { step: GuideStep; zh: boolean }) {
  const [choice, choose] = useState(0)
  return (
    <div className="mt-6 md:mt-7">
      <DialogDescription className="text-sm leading-6">
        {zh ? '試用範例不會更動專案或傳送資料。' : 'Try the examples below. Nothing is saved or sent.'}
      </DialogDescription>
      <div role="group" aria-label={step.topic} className="mt-1 flex flex-wrap gap-x-5 border-b md:gap-x-7">
        {step.examples.map(([name], i) => (
          <button
            type="button" key={name} aria-pressed={choice === i} onClick={() => choose(i)}
            className="min-h-11 min-w-11 px-1 border-b-2 border-transparent text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-pressed:border-(--lw-deep) aria-pressed:font-medium aria-pressed:text-(--lw-deep)"
          >{name}</button>
        ))}
      </div>
      <div role="status" className="grid min-h-24 grid-cols-1 content-center rounded-b-lg bg-(--lw-frame) p-4 whitespace-pre-line [overflow-wrap:anywhere] md:min-h-28 md:px-6 md:py-5">
        {step.examples[choice]![1]}
      </div>
    </div>
  )
}
