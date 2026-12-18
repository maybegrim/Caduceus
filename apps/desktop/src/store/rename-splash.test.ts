// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { $guidanceLedger } from './guidance-ledger'
import {
  $renameSplash,
  $renameSplashReopenable,
  considerRenameSplash,
  dismissRenameSplash,
  noteRenameSplashRow,
  reopenRenameSplash
} from './rename-splash'

beforeEach(() => {
  localStorage.clear()
  $guidanceLedger.set({})
  $renameSplash.set(null)
})

describe('rename splash suppression', () => {
  it('never auto-opens on existing or fresh verdicts', () => {
    considerRenameSplash('existing')
    expect($renameSplash.get()).toBeNull()
    expect($guidanceLedger.get().renameSplash).toBe('not_applicable')
    expect($renameSplashReopenable.get()).toBe(false)
  })

  it('keeps dismiss, row tracking, and reopen safe no-ops when closed', () => {
    considerRenameSplash('fresh')
    noteRenameSplashRow('library')
    dismissRenameSplash('button')
    reopenRenameSplash()
    expect($renameSplash.get()).toBeNull()
  })
})
