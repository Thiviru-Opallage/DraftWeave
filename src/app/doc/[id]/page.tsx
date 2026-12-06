import EditorPage from '@/components/editor-page'
export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <EditorPage id={id} />
}
