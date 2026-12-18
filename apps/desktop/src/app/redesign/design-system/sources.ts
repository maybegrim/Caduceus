import type { MarkdownBlock } from '@/lib/markdown-section'

const tokenFiles = import.meta.glob<string>('../tokens/*.css', { eager: true, import: 'default', query: '?raw' })

export const TOKEN_SOURCES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(tokenFiles).map(([path, css]) => [path.replace(/^.*\/([\w-]+)\.css$/, '$1'), css])
)

export function loadStillToUnify(): Promise<MarkdownBlock[]> {
  return Promise.resolve([])
}
