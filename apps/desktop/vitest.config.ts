import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { TestProjectInlineConfiguration } from 'vitest/config'
import { configDefaults, defineConfig } from 'vitest/config'

const DESKTOP_ROOT = path.dirname(fileURLToPath(import.meta.url))
const JSDOM_DIRECTIVE_RE = /(?:^|\r?\n)\s*(?:\/\/|\/\*+|\*)\s*@(?:vitest|jest)-environment\s+jsdom\b/

export function discoverJsdomTsFiles(desktopRoot = DESKTOP_ROOT): string[] {
  const srcRoot = path.join(desktopRoot, 'src')
  const jsdomFiles: string[] = []

  for (const entry of fs.readdirSync(srcRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.test.ts')) {
      continue
    }

    const abs = path.join(entry.parentPath, entry.name)
    if (JSDOM_DIRECTIVE_RE.test(fs.readFileSync(abs, 'utf8'))) {
      jsdomFiles.push(path.relative(desktopRoot, abs).replaceAll('\\', '/'))
    }
  }

  return jsdomFiles.sort()
}

export function createUiTestProjects(
  desktopRoot = DESKTOP_ROOT
): [TestProjectInlineConfiguration, TestProjectInlineConfiguration] {
  const jsdomTsFiles = discoverJsdomTsFiles(desktopRoot)

  const reactUi: TestProjectInlineConfiguration = {
    extends: './vite.config.ts',
    test: {
      name: 'ui',
      environment: 'jsdom',
      isolate: false,
      sequence: { shuffle: true },
      css: { include: [/status-stack\.css$/, /github-pr-link\.css$/, /linear-issue-link\.css$/] },
      setupFiles: ['./vitest.setup.ts'],
      include: ['src/**/*.test.tsx', ...jsdomTsFiles],
      globals: true,
      env: { NODE_ENV: 'development' },
      testTimeout: 30_000,
      hookTimeout: 30_000
    }
  }

  const uiNode: TestProjectInlineConfiguration = {
    extends: './vite.config.ts',
    test: {
      name: 'ui-node',
      environment: 'node',
      css: { include: [/\/styles\.css\?inline$/] },
      isolate: false,
      sequence: { shuffle: true },
      setupFiles: ['./vitest.node-setup.ts'],
      include: ['src/**/*.test.ts'],
      exclude: [...configDefaults.exclude, ...jsdomTsFiles],
      globals: true,
      env: { NODE_ENV: 'development' },
      testTimeout: 30_000,
      hookTimeout: 30_000
    }
  }

  return [reactUi, uiNode]
}

const [reactUi, uiNode] = createUiTestProjects()

export default defineConfig({
  test: {
    globalSetup: ['./vitest.run-tmp.ts'],
    projects: [reactUi, uiNode]
  }
})
