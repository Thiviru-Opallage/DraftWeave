'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Layers2, LockKeyhole } from 'lucide-react'
import CollaborativeEditor from './collaborative-editor'

type User = { id: string; name: string; email: string; color: string; role?: 'owner' | 'editor' }
type Doc = { id: string; title: string; role: 'owner' | 'editor' }
export default function EditorPage({ id }: { id: string }) {
  const [session, setSession] = useState<{ user: User; wsUrl: string } | null>(null)
  const [document, setDocument] = useState<Doc | null>(null)
  const [members, setMembers] = useState<User[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    fetch('/api/session').then(async response => { if (response.status === 401) { window.location.replace('/auth'); return null }; return response.json() }).then(async session => {
      if (!session) return
      const response = await fetch(`/api/documents/${id}`)
      if (!response.ok) throw new Error('You do not have access to this document')
      const data = await response.json()
      setSession(session); setDocument(data.document); setMembers(data.members)
    }).catch(error => setError(error.message))
  }, [id])
  if (error) return <main className="access-screen"><LockKeyhole size={28}/><h1>Document unavailable</h1><p>{error}</p><Link href="/">Back to documents</Link></main>
  if (!session || !document) return <main className="access-screen"><p>Opening document…</p></main>
  return <div className="editor-shell"><header className="editor-topbar"><Link href="/" className="editor-brand" aria-label="Back to documents"><span className="brand-mark"><Layers2 size={18}/></span><span>DraftWeave</span></Link><div className="topbar-divider"/><Link className="back-link" href="/"><ArrowLeft size={17}/> Documents</Link><span className="topbar-space"/><span className="workspace-caption">Shared workspace <span>/</span> Document</span></header>
    <CollaborativeEditor id={id} initialTitle={document.title} user={session.user} wsUrl={session.wsUrl} members={members} role={document.role}/>
  </div>
}
