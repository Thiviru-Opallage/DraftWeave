'use client'
import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowRight, Layers2, LockKeyhole } from 'lucide-react'

type Mode = 'login' | 'register' | 'forgot' | 'reset' | 'verify'
const allowed = new Set<Mode>(['login', 'register', 'forgot', 'reset', 'verify'])
export default function AuthPage({ initialMode, token }: { initialMode: string; token: string }) {
  const [mode, setMode] = useState<Mode>(allowed.has(initialMode as Mode) ? initialMode as Mode : 'login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [localLink, setLocalLink] = useState('')
  function changeMode(next: Mode) { setMode(next); setError(''); setMessage(''); setLocalLink('') }
  async function resendVerification() {
    if (!email) { setError('Enter your email first'); return }
    setBusy(true); setError(''); setMessage(''); setLocalLink('')
    try {
      const response = await fetch('/api/auth/resend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not resend the link')
      setMessage(result.message); setLocalLink(result.verificationUrl || '')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not resend the link') }
    finally { setBusy(false) }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setMessage(''); setLocalLink('')
    const endpoint = mode === 'login' ? 'login' : mode === 'register' ? 'register' : mode === 'forgot' ? 'forgot' : mode === 'reset' ? 'reset' : 'verify'
    const payload = mode === 'verify' ? { token } : mode === 'reset' ? { token, password } : mode === 'forgot' ? { email } : mode === 'register' ? { name, email, password } : { email, password }
    try {
      const response = await fetch(`/api/auth/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not complete the request')
      if (mode === 'login') { window.location.replace('/'); return }
      if (mode === 'verify' || mode === 'reset') { setMessage(mode === 'verify' ? 'Email verified. You can sign in now.' : 'Password changed. You can sign in now.'); return }
      setMessage(result.message)
      setLocalLink(result.verificationUrl || result.resetUrl || '')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not complete the request') }
    finally { setBusy(false) }
  }
  const title = { login: 'Sign in to your workspace', register: 'Create your workspace account', forgot: 'Reset your password', reset: 'Choose a new password', verify: 'Verify your email' }[mode]
  return <main className="auth-shell"><div className="auth-panel"><Link href="/" className="auth-brand"><span className="brand-mark"><Layers2 size={22}/></span>DraftWeave</Link><div className="auth-content"><div className="auth-symbol"><LockKeyhole size={22} strokeWidth={1.5}/></div><h1>{title}</h1><p className="auth-intro">{mode === 'login' ? 'Your drafts and collaborators are waiting.' : mode === 'register' ? 'A quieter place to shape work together.' : mode === 'forgot' ? 'We will send a short-lived link if this account exists.' : mode === 'reset' ? 'Use at least 12 characters for your new password.' : 'Confirm this address to open your workspace.'}</p><form onSubmit={submit}>
    {mode === 'register' && <label className="auth-field">Name<input autoComplete="name" required minLength={2} maxLength={80} value={name} onChange={event => setName(event.target.value)}/></label>}
    {['login','register','forgot'].includes(mode) && <label className="auth-field">Email<input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)}/></label>}
    {['login','register','reset'].includes(mode) && <label className="auth-field">Password<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'login' ? undefined : 12} value={password} onChange={event => setPassword(event.target.value)}/></label>}
    {error && <p role="alert" className="auth-error">{error}</p>}
    {message && <p role="status" className="auth-success">{message}</p>}
    {localLink && <a className="local-link" href={localLink}>Open local verification link <ArrowRight size={16}/></a>}
    {!message && <button type="submit" className="primary-button auth-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : mode === 'reset' ? 'Save new password' : 'Verify email'}<ArrowRight size={17}/></button>}
  </form><div className="auth-links">{mode !== 'login' && <button type="button" onClick={() => changeMode('login')}>Back to sign in</button>}{mode === 'login' && <><button type="button" onClick={() => changeMode('register')}>Create an account</button><button type="button" onClick={() => changeMode('forgot')}>Forgot password?</button></>}{(mode === 'register' || mode === 'login') && <button type="button" disabled={busy} onClick={resendVerification}>Resend verification link</button>}</div></div><p className="auth-footnote">Write together. Keep the thread.</p></div><div className="auth-aside"><div className="auth-aside-line"/><p>A shared draft is where a good idea finds its shape.</p><span>DraftWeave / Workspace</span></div></main>
}
