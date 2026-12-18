// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import {
  $firstTimeSplash,
  $firstTimeSplashPlace,
  $firstTimeSplashReopenable,
  clearFirstTimeSplashPlace,
  closeFirstTimeSplash,
  considerFirstTimeSplash,
  noteFirstTimeSplashRow,
  reopenFirstTimeSplash
} from './first-time-splash'
import { $guidanceLedger } from './guidance-ledger'
import { $renameSplash, considerRenameSplash } from './rename-splash'

beforeEach(() => {
  localStorage.clear()
  $guidanceLedger.set({})
  $firstTimeSplash.set(null)
  $firstTimeSplashPlace.set(null)
  $renameSplash.set(null)
})

describe('first-time splash suppression', () => {
  it('never auto-opens on fresh or existing verdicts', () => {
    considerRenameSplash('fresh')
    considerFirstTimeSplash('fresh')

    expect($firstTimeSplash.get()).toBeNull()
    expect($renameSplash.get()).toBeNull()
    expect($guidanceLedger.get().firstTimeSplash).toBe('not_applicable')
    expect($firstTimeSplashReopenable.get()).toBe(false)
  })

  it('stays closed and no-ops row/close/reopen helpers when suppressed', () => {
    considerFirstTimeSplash('existing')
    noteFirstTimeSplashRow('connections')
    expect($firstTimeSplashPlace.get()).toBeNull()
    clearFirstTimeSplashPlace()
    closeFirstTimeSplash('close')
    reopenFirstTimeSplash()
    expect($firstTimeSplash.get()).toBeNull()
  })
})
