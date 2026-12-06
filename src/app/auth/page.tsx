import AuthPage from '@/components/auth-page'
export default async function AuthRoute({ searchParams }: { searchParams: Promise<{ mode?: string; token?: string }> }) {
  const { mode, token } = await searchParams
  return <AuthPage initialMode={mode || 'login'} token={token || ''}/>
}
