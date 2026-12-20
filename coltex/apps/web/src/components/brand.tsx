// LaTeX Workspace · 2026-12-20 · Application mark, wordmark and corresponding source.
import { FileCode2 } from 'lucide-react'
import { useLocale } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export function LogoMark({ className, size = 28 }: { className?: string; size?: number }) {
  return <img src="/latex-workspace.svg" alt="" width={size} height={size} className={cn('shrink-0', className)} />
}

export function Logo({ className, subtitle }: { className?: string; subtitle?: string }) {
  return (
    <span className={cn('flex items-center gap-2 whitespace-nowrap', className)}>
      <LogoMark />
      <span className="grid leading-tight">
        <span className="font-serif text-xl tracking-tight">
          <strong className="font-semibold">
            L<span className="-ml-[.28em] -mr-[.12em] align-[.45em] text-[.64em] uppercase">a</span>T<span className="-mx-[.07em] align-[-.16em] uppercase">e</span>X
          </strong>
          {' '}Workspace
        </span>
        {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
      </span>
    </span>
  )
}

export function SourceLink() {
  const locale = useLocale()
  return (
    <a href="/workspace-source.tar.gz" download className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-sm text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
      <FileCode2 size={16} aria-hidden />
      {locale === 'zh-TW' ? '原始碼' : 'Source'} · AGPL-3.0
    </a>
  )
}
