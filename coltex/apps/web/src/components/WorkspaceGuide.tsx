// LaTeX Workspace · 2026-12-30 · The guide uses local examples only.
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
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
          className="lw-shell flex max-h-[calc(100dvh-1rem)] flex-col gap-0 overflow-hidden p-0 max-w-[calc(100%-1rem)] sm:max-w-3xl"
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
  const steps = guideSteps(zh)
  const step = steps[index]!
  const last = index === steps.length - 1
  const topics = zh ? '選擇主題' : 'Choose a topic'
  return (
    <>
      <header className="flex shrink-0 items-center gap-2 px-4 py-2">
        <LogoMark size={24} />
        <DialogTitle tabIndex={-1} className="outline-none">
          <span className="mr-2 hidden font-serif md:inline">LaTeX Workspace</span>{label}
        </DialogTitle>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{index + 1} / {steps.length}</span>
        <DialogClose asChild>
          <Button variant="ghost" className="max-md:h-11">{last ? (zh ? '關閉' : 'Close') : (zh ? '略過' : 'Skip')}</Button>
        </DialogClose>
      </header>
      <select
        className="mx-3 mb-2 h-11 shrink-0 rounded-lg border border-input bg-card px-2 text-base md:hidden"
        aria-label={topics} value={index} onChange={event => select(Number(event.target.value))}
      >
        {steps.map(({ topic }, i) => <option key={topic} value={i}>{topic}</option>)}
      </select>
      <div className="flex min-h-0 gap-2 p-2 pt-0">
        <nav className="hidden w-48 shrink-0 flex-col gap-1 overflow-y-auto md:flex" aria-label={topics}>
          {steps.map(({ topic, icon: Icon }, i) => (
            <button
              type="button" key={topic} aria-current={index === i ? 'step' : undefined}
              className="flex min-h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-left text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=step]:bg-(--lw-selected) aria-[current=step]:font-medium aria-[current=step]:text-foreground"
              onClick={() => select(i)}
            >
              <Icon className="size-4 shrink-0" />{topic}
            </button>
          ))}
        </nav>
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
          <div key={index} className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
            <div aria-live="polite" aria-atomic="true">
              <h3 className="text-xl leading-snug font-semibold tracking-tight md:text-2xl">{step.title}</h3>
              <p className="mt-2 leading-relaxed">{step.instruction}</p>
            </div>
            <Example step={step} zh={zh} />
            <p className="mt-4 leading-relaxed text-muted-foreground">{step.tip}</p>
          </div>
          <footer className="flex shrink-0 items-center justify-between gap-2 border-t p-3 md:px-5">
            <Button variant="ghost" disabled={index === 0} onClick={() => select(index - 1)} className="max-md:h-11">
              <ArrowLeft />{zh ? '上一步' : 'Back'}
            </Button>
            <Button onClick={last ? finish : () => select(index + 1)} className="max-md:h-11">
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
    <div className="mt-5">
      <DialogDescription className="text-xs">
        {zh ? '切換下方範例試試看，不會更動專案或傳送資料。' : 'Try the examples below. Nothing is saved or sent.'}
      </DialogDescription>
      <div role="group" aria-label={step.topic} className="mt-1 flex flex-wrap gap-x-4 border-b">
        {step.examples.map(([name], i) => (
          <button
            type="button" key={name} aria-pressed={choice === i} onClick={() => choose(i)}
            className="min-h-11 border-b-2 border-transparent text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-pressed:border-(--lw-deep) aria-pressed:font-medium aria-pressed:text-(--lw-deep) md:min-h-9"
          >{name}</button>
        ))}
      </div>
      <div role="status" className="grid min-h-20 content-center rounded-b-lg bg-(--lw-frame) px-4 py-3 leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
        {step.examples[choice]![1]}
      </div>
    </div>
  )
}
