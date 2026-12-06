import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx'
import PDFDocument from 'pdfkit'

const allowedNodes = new Set(['doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'text', 'hardBreak', 'blockquote'])
const allowedMarks = new Set(['bold', 'italic'])

export function validateDocument(value) {
  let count = 0
  function walk(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 12 || !allowedNodes.has(node.type)) throw new Error('Unsupported document content')
    if (node.type === 'text') {
      if (typeof node.text !== 'string') throw new Error('Invalid document text')
      count += node.text.length
      if (count > 100_000) throw new Error('Document is too large to export')
    }
    if (node.marks && (!Array.isArray(node.marks) || node.marks.some(mark => !allowedMarks.has(mark.type)))) throw new Error('Unsupported formatting')
    if (node.content && (!Array.isArray(node.content) || node.content.length > 2000)) throw new Error('Invalid document structure')
    for (const child of node.content || []) walk(child, depth + 1)
  }
  if (value?.type !== 'doc') throw new Error('Invalid document')
  walk(value)
  return value
}

function runs(node) {
  const result = []
  function walk(item) {
    if (item.type === 'text') result.push({ text: item.text, bold: item.marks?.some(mark => mark.type === 'bold') || false, italics: item.marks?.some(mark => mark.type === 'italic') || false })
    else if (item.type === 'hardBreak') result.push({ text: '\n', bold: false, italics: false })
    else for (const child of item.content || []) walk(child)
  }
  walk(node)
  return result
}

function blocks(root) {
  const result = []
  function walk(node, list = null, index = 0) {
    if (node.type === 'bulletList' || node.type === 'orderedList') {
      (node.content || []).forEach((child, position) => walk(child, node.type, position + 1))
    } else if (node.type === 'listItem') {
      for (const child of node.content || []) walk(child, list, index)
    } else if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'blockquote') {
      result.push({ type: node.type, level: Math.min(3, Math.max(1, Number(node.attrs?.level) || 2)), list, index, runs: runs(node) })
    } else for (const child of node.content || []) walk(child)
  }
  walk(root)
  return result
}

export async function wordBuffer(title, json) {
  const children = [new Paragraph({ text: title, heading: HeadingLevel.TITLE, spacing: { after: 400 } })]
  for (const block of blocks(json)) {
    const textRuns = block.runs.map(run => new TextRun(run))
    const options = { children: textRuns, spacing: { after: block.type === 'heading' ? 180 : 220, line: 330 } }
    if (block.type === 'heading') options.heading = block.level === 1 ? HeadingLevel.HEADING_1 : block.level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3
    if (block.list === 'bulletList') options.bullet = { level: 0 }
    if (block.list === 'orderedList') options.numbering = { reference: 'draftweave-numbered', level: 0 }
    children.push(new Paragraph(options))
  }
  const document = new Document({
    creator: 'DraftWeave',
    title,
    numbering: { config: [{ reference: 'draftweave-numbered', levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 260 } } } }] }] },
    sections: [{ properties: {}, children }],
  })
  return Packer.toBuffer(document)
}

export async function pdfBuffer(title, json) {
  const pdf = new PDFDocument({ size: 'A4', margin: 60, info: { Title: title, Creator: 'DraftWeave' } })
  const chunks = []
  pdf.on('data', chunk => chunks.push(chunk))
  const done = new Promise((resolve, reject) => { pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject) })
  pdf.fillColor('#242523').font('Helvetica-Bold').fontSize(22).text(title, { paragraphGap: 24 })
  for (const block of blocks(json)) {
    const heading = block.type === 'heading'
    const size = heading ? (block.level === 1 ? 19 : block.level === 2 ? 16 : 14) : 11
    if (heading) pdf.moveDown(0.7)
    if (block.list) pdf.text(block.list === 'orderedList' ? `${block.index}. ` : '• ', { continued: true, indent: 14 })
    if (!block.runs.length) { pdf.moveDown(0.5); continue }
    block.runs.forEach((run, index) => {
      pdf.font(run.bold || heading ? 'Helvetica-Bold' : run.italics ? 'Helvetica-Oblique' : 'Helvetica')
      pdf.fontSize(size).text(run.text, { continued: index < block.runs.length - 1, lineGap: 4 })
    })
    pdf.moveDown(heading ? 0.2 : 0.6)
  }
  pdf.end()
  return done
}
