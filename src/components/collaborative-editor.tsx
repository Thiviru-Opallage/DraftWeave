'use client'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { Bold, Heading2, List, ListOrdered, Redo2, Undo2, Share2, Check, CloudOff, LoaderCircle, Download, X, Copy, UserPlus } from 'lucide-react'

type User = { id: string; name: string; email: string; color: string; role?: 'owner' | 'editor' }
type Props = { id: string; initialTitle: string; user: User; wsUrl: string; members: User[]; role: 'owner' | 'editor' }
type Status = 'Connecting' | 'Live' | 'Reconnecting' | 'Access denied'

export default function CollaborativeEditor(props: Props) {
  const { id, user, wsUrl } = props
  const [status, setStatus] = useState<Status>('Connecting')
  const [present, setPresent] = useState<string[]>([user.id])
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null)
  useEffect(() => {
    const instance = new HocuspocusProvider({
      url: wsUrl,
      name: id,
      token: async () => {
        const response = await fetch(`/api/documents/${id}/socket-token`)
        if (!response.ok) throw new Error('Document access expired')
        return (await response.json()).token
      },
      onStatus: ({ status: connection }) => { if (connection !== 'connected') setStatus(previous => previous === 'Live' ? 'Reconnecting' : previous) },
      onSynced: () => setStatus('Live'),
      onDisconnect: () => setStatus(previous => previous === 'Access denied' ? previous : 'Reconnecting'),
      onAuthenticationFailed: () => setStatus('Access denied'),
      onAwarenessChange: ({ states }) => setPresent(Array.from(states.values()).map(state => state.user?.id as string | undefined).filter((value): value is string => !!value)),
    })
    setProvider(instance)
    return () => { instance.destroy(); setProvider(null) }
  }, [id, wsUrl])
  if (!provider) return <div className="editor-loading" role="status">Connecting to the document…</div>
  return <EditorSurface {...props} provider={provider} status={status} present={present}/>
}

function EditorSurface({ id, initialTitle, user, members: initialMembers, role, provider, status, present }: Props & { provider: HocuspocusProvider; status: Status; present: string[] }) {
  const [title, setTitle] = useState(initialTitle)
  const [members, setMembers] = useState(initialMembers)
  const [sharingOpen, setSharingOpen] = useState(false)
  const [shareEmail, setShareEmail] = useState('')
  const [shareError, setShareError] = useState('')
  const [shareBusy, setShareBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportError, setExportError] = useState('')
  const shareInput = useRef<HTMLInputElement>(null)
  const exportMenu = useRef<HTMLDetailsElement>(null)
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      Collaboration.configure({ document: provider.document }),
      CollaborationCaret.configure({ provider, user: { id: user.id, name: user.name.split(' ')[0], color: user.color } }),
    ],
    editorProps: { attributes: { class: 'prose-editor', 'aria-label': 'Document content' } },
  }, [provider, user.id])
  useEffect(() => { editor?.setEditable(status !== 'Access denied') }, [editor, status])
  useEffect(() => { if (sharingOpen) shareInput.current?.focus() }, [sharingOpen])

  async function saveTitle() {
    const cleaned = title.trim() || 'Untitled document'
    setTitle(cleaned)
    if (cleaned === initialTitle) return
    const response = await fetch(`/api/documents/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: cleaned }) })
    if (!response.ok) setShareError('Could not save the title. Try again.')
  }
  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setShareBusy(true); setShareError('')
    try {
      const response = await fetch(`/api/documents/${id}/members`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: shareEmail }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not share the document')
      setMembers(previous => previous.some(member => member.id === data.member.id) ? previous : [...previous, data.member])
      setShareEmail('')
    } catch (cause) { setShareError(cause instanceof Error ? cause.message : 'Could not share the document') }
    finally { setShareBusy(false) }
  }
  async function removeMember(memberId: string) {
    setShareError('')
    const response = await fetch(`/api/documents/${id}/members`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: memberId }) })
    if (response.ok) setMembers(previous => previous.filter(member => member.id !== memberId))
    else setShareError((await response.json()).error || 'Could not remove access')
  }
  async function copyLink() {
    await navigator.clipboard.writeText(location.href)
    setCopied(true); window.setTimeout(() => setCopied(false), 1800)
  }
  async function exportAs(format: 'docx' | 'pdf') {
    if (!editor) return
    if (exportMenu.current) exportMenu.current.open = false
    setExportBusy(true); setExportError('')
    try {
      const response = await fetch(`/api/documents/${id}/export?format=${format}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: editor.getJSON() }) })
      if (!response.ok) throw new Error((await response.json()).error || 'Could not export the document')
      const blob = await response.blob()
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = `${title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 70) || 'document'}.${format}`
      document.body.append(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000)
    } catch (cause) { setExportError(cause instanceof Error ? cause.message : 'Could not export the document') }
    finally { setExportBusy(false) }
  }
  const tools = [
    { label: 'Heading 2', icon: Heading2, active: editor?.isActive('heading', { level: 2 }), action: () => editor?.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: 'Bold', icon: Bold, active: editor?.isActive('bold'), action: () => editor?.chain().focus().toggleBold().run() },
    { label: 'Bulleted list', icon: List, active: editor?.isActive('bulletList'), action: () => editor?.chain().focus().toggleBulletList().run() },
    { label: 'Numbered list', icon: ListOrdered, active: editor?.isActive('orderedList'), action: () => editor?.chain().focus().toggleOrderedList().run() },
  ]
  return <>
    <div className="document-bar"><div className="document-bar-left"><input aria-label="Document title" className="document-title-input" value={title} onChange={event => setTitle(event.target.value)} onBlur={saveTitle} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /><span className="document-subtitle">Shared document <span>·</span> {role === 'owner' ? 'You own this draft' : 'You can edit'}</span></div><div className="document-bar-right"><div className="avatar-stack" aria-label="Participants">{members.map(member => <span key={member.id} className={`avatar ${present.includes(member.id) ? '' : 'absent'}`} style={{ background: member.color }} title={`${member.name}${present.includes(member.id) ? ' is here' : ' is away'}`}>{member.name[0]}</span>)}</div><span className={`connection-status ${status.toLowerCase().replace(' ', '-')}`} role="status" aria-live="polite">{status === 'Live' ? <Check size={14}/> : status === 'Connecting' ? <LoaderCircle size={14}/> : <CloudOff size={14}/>} {status}</span><details ref={exportMenu} className="export-menu"><summary aria-label="Export document"><Download size={16}/> Export</summary><div className="export-options"><button type="button" disabled={exportBusy || !editor} onClick={() => exportAs('docx')}>Word document <span>.docx</span></button><button type="button" disabled={exportBusy || !editor} onClick={() => exportAs('pdf')}>PDF document <span>.pdf</span></button></div></details><button type="button" className="share-button" aria-expanded={sharingOpen} aria-controls="sharing-panel" onClick={() => setSharingOpen(open => !open)}><Share2 size={16}/> Share</button></div>
      {sharingOpen && <div id="sharing-panel" className="sharing-panel" role="region" aria-label="Document access" onKeyDown={event => { if (event.key === 'Escape') setSharingOpen(false) }}><div className="sharing-heading"><h2>Document access</h2><button type="button" aria-label="Close sharing" onClick={() => setSharingOpen(false)}><X size={18}/></button></div><p>Only people listed here can open this draft</p>{role === 'owner' && <form onSubmit={addMember}><label htmlFor="share-email">Add someone by email</label><div className="sharing-form-row"><input id="share-email" ref={shareInput} type="email" required placeholder="name@example.com" value={shareEmail} onChange={event => setShareEmail(event.target.value)}/><button type="submit" disabled={shareBusy}><UserPlus size={17}/> Add</button></div><small>They need a verified DraftWeave account</small></form>}<div className="member-list">{members.map(member => <div className="member-row" key={member.id}><span className="avatar small" style={{ background: member.color }}>{member.name[0]}</span><span><strong>{member.name}</strong><small>{member.email}</small></span><em>{member.role || 'editor'}</em>{role === 'owner' && member.role !== 'owner' && <button type="button" aria-label={`Remove ${member.name}`} onClick={() => removeMember(member.id)}><X size={16}/></button>}</div>)}</div><button type="button" className="copy-link" onClick={copyLink}><Copy size={16}/>{copied ? 'Link copied' : 'Copy document link'}</button>{shareError && <p role="alert" className="error-message">{shareError}</p>}</div>}
    </div>
    <div className="toolbar" role="toolbar" aria-label="Text formatting"><div className="toolbar-content"><span className="toolbar-label">Format</span><span className="toolbar-separator"/>{tools.map(tool => <button type="button" key={tool.label} aria-label={tool.label} aria-pressed={!!tool.active} title={tool.label} className={tool.active ? 'tool-button active' : 'tool-button'} onMouseDown={event => event.preventDefault()} onClick={tool.action}><tool.icon size={18} strokeWidth={1.8}/></button>)}<span className="toolbar-separator"/><button type="button" className="tool-button" aria-label="Undo" title="Undo" disabled={!editor?.can().undo()} onMouseDown={event => event.preventDefault()} onClick={() => editor?.chain().focus().undo().run()}><Undo2 size={18}/></button><button type="button" className="tool-button" aria-label="Redo" title="Redo" disabled={!editor?.can().redo()} onMouseDown={event => event.preventDefault()} onClick={() => editor?.chain().focus().redo().run()}><Redo2 size={18}/></button><span className="toolbar-hint">Select text to format · Ctrl+B for bold</span></div></div>
    {exportError && <p role="alert" className="export-error">{exportError}</p>}
    <main className="editor-workarea"><div className="paper"><div className="paper-topline"><span>DraftWeave</span><span>Shared document</span></div><EditorContent editor={editor}/><div className="paper-bottomline"><span>DraftWeave</span><span>Working draft</span></div></div><div className="editor-aside"><div className="aside-rule"/><p>Made together,<br/>one draft at a time.</p><span>Live collaboration</span></div></main>
  </>
}
