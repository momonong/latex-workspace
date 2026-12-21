// LaTeX Workspace · 2026-12-21
import { useState } from 'react'
import { ArrowRight, ShieldCheck } from 'lucide-react'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { Button } from '@/components/ui/button'
import { useLocale } from '@/lib/i18n'
import { ApiError, request } from '@/lib/api'
import ProofPage from './ProofPage'

export default function GuestPage({path}:{path:string}) {
  const zh = useLocale()==='zh-TW'
  const valid = path.match(/^([a-f0-9]{30})(?:\.[A-Za-z0-9_-]{43})?$/)
  const id = valid?.[1]
  const [status,setStatus] = useState<'ready'|'claiming'|'ended'|'offline'>(id?'ready':'ended')
  const ended = status==='ended'
  if (id && path===id && !ended) {
    return <ProofPage id={id} user={{id:'guest:'+id}} guest onEnded={()=>setStatus('ended')}/>
  }
  async function enter() {
    if (status==='claiming' || !id) return
    setStatus('claiming')
    const base='/api/guest/'+id
    try {
      await request(base+'/claim',{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:path}),
        cache:'no-store',signal:AbortSignal.timeout(15000),
      })
    } catch(e) {
      // The same browser may have already claimed it, including after an interrupted response.
      try { await request(base,{cache:'no-store',signal:AbortSignal.timeout(15000)}) }
      catch (check) {
        setStatus(e instanceof ApiError && e.status===403 && check instanceof ApiError && check.status===403 ? 'ended':'offline')
        return
      }
    }
    if (location.hash==='#/guest/'+path) location.replace('#/guest/'+id)
  }
  if (ended) return <AuthLayout title={zh?'這份邀請已無法使用':'Invitation unavailable'}>
    <p role="alert" className="leading-7 text-muted-foreground">{zh?
      '連結可能已到期、被撤銷或在別處啟用。請用第一次開啟的瀏覽器，或請作者重新邀請你。':
      'The link may have expired, been revoked or been used elsewhere. Try your original browser or ask the owner for a new invitation.'}</p>
  </AuthLayout>
  return <AuthLayout title={zh?'你收到一份文件邀請':'Document invitation'}>
    <div className="grid gap-5">
      <p className="leading-7">{zh?'不用註冊或登入。請用自己的裝置開啟，並保留這個瀏覽器的 Cookie。':
        'No account or sign-in needed. Open the document on your own device and keep cookies enabled.'}</p>
      <div className="flex items-start gap-3 text-sm leading-6 text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden/>
        <p>{zh?'啟用後，只有這個瀏覽器能重開文件，直到邀請到期或作者撤銷。':
          'Once you continue, only this browser can reopen the document until access expires or the owner revokes it.'}</p>
      </div>
      <Button type="button" size="lg" className="h-12 w-full" onClick={()=>void enter()} disabled={status==='claiming'}>
        {status==='claiming'?(zh?'正在開啟…':'Opening…'):(zh?'開啟文件':'Open document')}<ArrowRight/>
      </Button>
      {status==='offline' && <p role="alert">{zh?'無法確認連線，請稍後再試。':'Could not confirm access. Please try again.'}</p>}
      <small className="leading-5 text-muted-foreground">{zh?'若有審閱權限，其他審閱者也能看到你在這一版的留言和顯示名稱。':
        'When reviewing, your comments and display name are visible to others reviewing this edition.'}</small>
    </div>
  </AuthLayout>
}
