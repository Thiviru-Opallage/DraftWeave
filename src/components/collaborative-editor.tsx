'use client'
import { useEffect, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { Bold, Heading2, List, ListOrdered, Redo2, Undo2, Share2, Check, CloudOff, LoaderCircle } from 'lucide-react'

type User = { id: string; name: string; color: string }
type Props = { id: string; initialTitle: string; user: User; token: string; wsPort: number; members: User[] }
type Status = 'Connecting' | 'Live' | 'Reconnecting'
export default function CollaborativeEditor({ id, initialTitle, user, token, wsPort, members }: Props) {
  const [status, setStatus] = useState<Status>('Connecting')
  const [present, setPresent] = useState<string[]>([user.id])
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null)
  useEffect(() => {
    const instance = new HocuspocusProvider({
      url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:${wsPort}`,
      name: id, token,
      onStatus: ({ status: connection }) => { if (connection !== 'connected') setStatus(previous => previous === 'Live' ? 'Reconnecting' : previous) },
      onSynced: () => setStatus('Live'),
      onDisconnect: () => setStatus('Reconnecting'),
      onAwarenessChange: ({ states }) => setPresent(Array.from(states.values()).map(state => state.user?.id as string | undefined).filter((value): value is string => !!value)),
      onAuthenticationFailed: () => setStatus('Reconnecting'),
    })
    setProvider(instance)
    return () => { instance.destroy(); setProvider(null) }
  }, [id, token, wsPort])
  if (!provider) return <div className="editor-loading" role="status">Connecting to the document…</div>
  return <EditorSurface id={id} initialTitle={initialTitle} user={user} token={token} wsPort={wsPort} members={members} provider={provider} status={status} present={present}/>
}

function EditorSurface({ id, initialTitle, user, members, provider, status, present }: Props & { provider: HocuspocusProvider; status: Status; present: string[] }) {
  const [title, setTitle] = useState(initialTitle)
  const [copied, setCopied] = useState(false)
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      Collaboration.configure({ document: provider.document }),
      CollaborationCaret.configure({ provider, user: { id: user.id, name: user.name.split(' ')[0], color: user.color } }),
    ],
    editorProps: { attributes: { class: 'prose-editor', 'aria-label': 'Document content' } },
  }, [provider, user.id])
  async function saveTitle() {
    const cleaned = title.trim() || 'Untitled document'
    setTitle(cleaned)
    if (cleaned !== initialTitle) await fetch(`/api/documents/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: cleaned }) })
  }
  async function share() {
    await navigator.clipboard.writeText(location.href)
    setCopied(true); window.setTimeout(() => setCopied(false), 1800)
  }
  const tools = [
    { label: 'Heading 2', icon: Heading2, active: editor?.isActive('heading', { level: 2 }), action: () => editor?.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: 'Bold', icon: Bold, active: editor?.isActive('bold'), action: () => editor?.chain().focus().toggleBold().run() },
    { label: 'Bulleted list', icon: List, active: editor?.isActive('bulletList'), action: () => editor?.chain().focus().toggleBulletList().run() },
    { label: 'Numbered list', icon: ListOrdered, active: editor?.isActive('orderedList'), action: () => editor?.chain().focus().toggleOrderedList().run() },
  ]
  return <>
    <div className="document-bar"><div className="document-bar-left"><input aria-label="Document title" className="document-title-input" value={title} onChange={event => setTitle(event.target.value)} onBlur={saveTitle} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /><span className="document-subtitle">Design brief <span>·</span> Shared workspace</span></div><div className="document-bar-right"><div className="avatar-stack" aria-label="Participants">{members.map(member => <span key={member.id} className={`avatar ${present.includes(member.id) ? '' : 'absent'}`} style={{ background: member.color }} title={`${member.name}${present.includes(member.id) ? ' is here' : ' is away'}`}>{member.name[0]}</span>)}</div><span className={`connection-status ${status.toLowerCase()}`} role="status" aria-live="polite">{status === 'Live' ? <Check size={14}/> : status === 'Reconnecting' ? <CloudOff size={14}/> : <LoaderCircle size={14}/>} {status}</span><button type="button" className="share-button" onClick={share}><Share2 size={16}/>{copied ? 'Copied' : 'Share link'}</button></div></div>
    <div className="toolbar" role="toolbar" aria-label="Text formatting"><div className="toolbar-content"><span className="toolbar-label">Format</span><span className="toolbar-separator"/>{tools.map(tool => <button type="button" key={tool.label} aria-label={tool.label} aria-pressed={!!tool.active} title={tool.label} className={tool.active ? 'tool-button active' : 'tool-button'} onMouseDown={event => event.preventDefault()} onClick={tool.action}><tool.icon size={18} strokeWidth={1.8}/></button>)}<span className="toolbar-separator"/><button type="button" className="tool-button" aria-label="Undo" title="Undo" disabled={!editor?.can().undo()} onMouseDown={event => event.preventDefault()} onClick={() => editor?.chain().focus().undo().run()}><Undo2 size={18}/></button><button type="button" className="tool-button" aria-label="Redo" title="Redo" disabled={!editor?.can().redo()} onMouseDown={event => event.preventDefault()} onClick={() => editor?.chain().focus().redo().run()}><Redo2 size={18}/></button><span className="toolbar-hint">Select text to format · Ctrl+B for bold</span></div></div>
    <main className="editor-workarea"><div className="paper"><div className="paper-topline"><span>Northstar Studio</span><span>Identity / 2026</span></div><EditorContent editor={editor}/><div className="paper-bottomline"><span>DraftWeave</span><span>Working brief</span></div></div><div className="editor-aside"><div className="aside-rule"/><p>Made together,<br/>one draft at a time.</p><span>Live collaboration</span></div></main>
  </>
}
