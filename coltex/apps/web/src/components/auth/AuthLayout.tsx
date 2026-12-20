// LaTeX Workspace · 2026-12-20 · Sign-in and invitation layout.
import type { ReactNode } from 'react'
import { Check, Languages } from 'lucide-react'
import { Logo, SourceLink } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LOCALES, setLocale, t, useLocale } from '@/lib/i18n'
import './auth.css'

function LanguageMenu() {
  const locale = useLocale()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="min-h-11 text-muted-foreground" aria-label={t('Language')}>
          <Languages /> <span className="max-[420px]:sr-only">{LOCALES.find(x => x.id === locale)?.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {LOCALES.filter(x => x.id === 'zh-TW' || x.id === 'en').map(x => (
          <DropdownMenuItem key={x.id} className="max-md:min-h-11" onSelect={() => void setLocale(x.id)}>
            {x.label}
            {locale === x.id && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// Draw the exact parametric curves of the example handout once, outside form renders.
const plots = ([[2, 1], [3, 2], [5, 4]] as const).map(([m, n]) => {
  const points = Array.from({ length: 361 }, (_, i) => {
    const angle = i * Math.PI / 180
    return [Math.sin(m * angle + Math.PI / 4), -Math.sin(n * angle)].map(v => (v * 48).toFixed(2)).join(',')
  })
  return { ratio: `${m}∶${n}`, points: points.join(' ') }
})

/** An original, static lecture example. These annotations are part of the illustration. */
function LectureExample() {
  const zh = useLocale() === 'zh-TW'
  return (
    <aside className="lw-specimen" lang={zh ? 'zh-Hant' : 'en'} aria-labelledby="lw-sample-title">
      <div className="lw-folio"><i>{zh ? '數學講義' : 'Lecture notes'}</i><span>1</span></div>
      <h2 id="lw-sample-title">{zh ? '李沙育曲線' : 'Lissajous curves'}</h2>
      <p>
        {zh ? (
          <><b>例題一　</b>將兩個互相垂直的簡諧運動疊加，觀察它們描出的軌跡。當兩者的頻率比是<del>整數</del><ins>有理數</ins>時，曲線會閉合。</>
        ) : (
          <><b>Example 1.</b> Combine two oscillations at right angles and trace their path.
          The curve closes when the frequency ratio is <del>an integer</del> <ins>a rational number</ins>.</>
        )}
      </p>
      <div className="lw-equation">
        <span><i>x</i>(<i>t</i>) = sin(<i>mt</i> + <i>φ</i>),</span>
        <span><i>y</i>(<i>t</i>) = sin(<i>nt</i>)</span>
        <span>(1)</span>
      </div>
      <figure>
        <div className="lw-plots">
          {plots.map(plot => (
            <div key={plot.ratio}>
              <svg viewBox="-56 -56 112 112" aria-hidden="true">
                <path d="M-56 0H56 M0-56V56" stroke="#b9c6c2" strokeWidth=".85" />
                <polyline points={plot.points} fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" />
              </svg>
              {plot.ratio}
            </div>
          ))}
        </div>
        <figcaption>{zh ? <>圖一　<mark>固定相位差</mark>下的三種頻率比。</> : <><i>Figure 1.</i> Three frequency ratios at a <mark>fixed phase offset</mark>.</>}</figcaption>
      </figure>
      <div className="lw-margin-note">
        <b>{zh ? '協作者' : 'Collaborator'}</b>
        <p>{zh ? '圖說可以補上相位差嗎？' : 'Could we include the phase offset in the caption?'}</p>
        <ins>φ = π/4</ins>
      </div>
    </aside>
  )
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="lw-auth">
      <header>
        <Logo />
        <LanguageMenu />
      </header>
      <main>
        <div className="lw-auth-form">
          <h1>{title}</h1>
          {subtitle && <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-7">{children}</div>
        </div>
        <LectureExample />
      </main>
      <footer><SourceLink /></footer>
    </div>
  )
}
