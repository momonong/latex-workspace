import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { request } from '@/lib/api'
import { getLocale } from '@/lib/i18n'

type Suggestion = {
  id: string; name: string; label: string; project: string; path: string; author: string
  state: 'pending' | 'applying' | 'check'; original: string; replacement: string; reason: string
}
const url = '/api/agent/suggestions'

export function AgentSuggestions() {
  const zh = getLocale() === 'zh-TW'
  const [items, setItems] = useState<{ suggestions: Suggestion[]; more: boolean }>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const reload = useCallback(async () => {
    setBusy(true)
    try {
      setItems(await request(url, { cache: 'no-store' }))
      setFailed(false)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  async function decide(id: string, action: 'accept' | 'dismiss') {
    setBusy(true)
    try {
      const { state } = await request<{ state: string }>(url + '/' + id, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }),
      })
      if (state === 'check') toast.warning(zh ? '無法安全套用，請手動比對。' : 'Review manually. No text was replaced.')
      else if (state === 'accepted') toast.success(zh ? '已套用至草稿' : 'Applied to draft')
    } catch {
      toast.error(zh ? '無法確認結果，請先檢查草稿與歷史紀錄。' : 'Result uncertain. Check the draft and history first.')
    } finally { await reload() }
  }
  return (
    <section className="min-w-0 space-y-3 border-t pt-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{zh ? '待審核的文字建議' : 'Suggestions for your review'}</h2>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void reload()} className="max-sm:min-h-11">
          <RefreshCw />{zh ? '重新整理' : 'Refresh'}
        </Button>
      </div>
      {failed ? <p role="alert">{zh ? '暫時無法取得建議，請重新整理。' : 'Could not load suggestions. Try refreshing.'}</p>
        : !items ? <p>{zh ? '讀取中…' : 'Loading…'}</p>
        : !items.suggestions.length ? <p className="text-muted-foreground">{zh ?
          '你擁有的草稿目前沒有待審核的建議。' : 'No pending suggestions for drafts you own.'}</p>
        : items.suggestions.map(s => (
          <article key={s.id} className="space-y-3 rounded-lg border p-4 [overflow-wrap:anywhere]">
            <a href={'#/project/' + encodeURIComponent(s.project)} className="font-semibold underline-offset-4 hover:underline">
              {s.name} · {s.label} · {s.path}
            </a>
            <p>{s.author} · {s.reason}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {[[zh ? '原文' : 'Original', s.original], [zh ? '建議' : 'Proposed', s.replacement]].map(([title, text]) => (
                <div key={title} className="min-w-0 rounded-md bg-muted/60 p-3">
                  <p className="mb-1 text-xs text-muted-foreground">{title}</p>
                  <p className="whitespace-pre-wrap">{text}</p>
                </div>
              ))}
            </div>
            {s.state !== 'pending' && <p role="status">{zh ?
              '請到原稿手動核對。為避免誤改或重複套用，已停用自動替換。' :
              'Check the source manually. Automatic replacement is disabled to prevent accidental or repeated changes.'}</p>}
            {s.state !== 'applying' && <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className="max-sm:min-h-11" disabled={busy} onClick={() => void decide(s.id, 'dismiss')}>
                {zh ? '略過建議' : 'Dismiss'}
              </Button>
              {s.state === 'pending' && <Button variant="outline" className="max-sm:min-h-11" disabled={busy}
                onClick={() => void decide(s.id, 'accept')}>{zh ? '套用至草稿' : 'Apply to draft'}</Button>}
            </div>}
          </article>
        ))}
      {items?.more && <p>{zh ? '先顯示最早的 20 筆，處理後會補上其餘建議。' : 'Showing the oldest 20. More appear as you review.'}</p>}
    </section>
  )
}
