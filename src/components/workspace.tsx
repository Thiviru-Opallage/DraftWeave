'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, FilePlus2, FileText, Layers2, LogOut, Plus, Search } from 'lucide-react'

type User = { id: string; name: string; email: string; color: string }
type Document = { id: string; title: string; updated_at: string }

export default function Workspace() {
  const [user, setUser] = useState<User | null>(null)
  const [documents, setDocuments] = useState<Document[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  async function load() {
    const response = await fetch('/api/session')
    if (response.status === 401) { window.location.replace('/auth'); return }
    if (!response.ok) throw new Error('Could not load session')
    const session = await response.json()
    setUser(session.user)
    const list = await fetch('/api/documents').then(r => r.json())
    setDocuments(list.documents || [])
    setLoading(false)
  }
  useEffect(() => { load().catch(() => { setError('Could not load your documents'); setLoading(false) }) }, [])
  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    window.location.replace('/auth')
  }
  async function createDocument() {
    setCreating(true)
    try {
      const response = await fetch('/api/documents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Untitled document' }) })
      const { document } = await response.json()
      window.location.href = `/doc/${document.id}`
    } catch { setError('Could not create the document'); setCreating(false) }
  }
  const filtered = documents.filter(doc => doc.title.toLowerCase().includes(query.toLowerCase()))
  return <div className="app-shell">
    <aside className="sidebar">
      <Link href="/" className="brand"><span className="brand-mark"><Layers2 size={20} strokeWidth={1.8} /></span><span>DraftWeave</span></Link>
      <div className="sidebar-group"><p className="side-label">Workspace</p><div className="side-active"><FileText size={18} /> Documents</div></div>
      <div className="sidebar-bottom"><span className="signed-in-name">{user?.name}</span><span className="signed-in-email">{user?.email}</span><button type="button" className="signout-button" onClick={signOut}><LogOut size={16}/> Sign out</button></div>
    </aside>
    <main className="workspace-main">
      <header className="workspace-header"><span className="breadcrumb">Workspace <span>/</span> Documents</span><span className="header-user"><span className="avatar small" style={{ background: user?.color }}>{user?.name?.[0] || 'U'}</span>{user?.name || 'Account'}</span></header>
      <div className="workspace-content">
        <div className="page-heading"><div><h1>Documents</h1><p>Shared drafts for the work in progress</p></div><button type="button" className="primary-button" onClick={createDocument} disabled={creating}><Plus size={18} /> New document</button></div>
        <div className="section-head"><h2>Your documents</h2><span>{documents.length} {documents.length === 1 ? 'document' : 'documents'}</span></div>
        <label className="document-search"><Search size={18}/><span className="sr-only">Search documents</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search documents" /></label>
        {error && <p role="alert" className="error-message">{error}</p>}
        {loading ? <p className="loading-text">Loading documents…</p> : filtered.length ? <div className="document-list">{filtered.map((doc, index) => <Link href={`/doc/${doc.id}`} className="document-row" key={doc.id}><span className="doc-icon"><FileText size={21} strokeWidth={1.6} /></span><span className="doc-details"><strong>{doc.title}</strong><span>{index === 0 && doc.id === 'northstar-brief' ? 'A shared design brief for Northstar' : 'Your working draft'}</span></span><span className="doc-meta">Edited {new Date(doc.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span><ArrowRight size={18} className="row-arrow" /></Link>)}</div> : <div className="empty-state"><div className="empty-illustration"><FilePlus2 size={36} strokeWidth={1.3}/></div><h3>{query ? 'No matching documents' : 'A place for the first draft'}</h3><p>{query ? 'Try another title or clear the search' : 'Create a document to start shaping an idea together'}</p>{query ? <button className="secondary-button" type="button" onClick={() => setQuery('')}>Clear search</button> : <button className="secondary-button" type="button" onClick={createDocument}>Create a document <ArrowRight size={16}/></button>}</div>}
        <div className="workspace-footnote"><span className="footnote-line"/><p>Good work starts in the margins.</p></div>
      </div>
    </main>
  </div>
}
