import type { CSSProperties } from 'react'

export interface HeartFieldConfig {
  height: number
  width: number
}

export const COMPOSER_HEART_CONFIG: HeartFieldConfig = {
  height: 0,
  width: 0
}

export function burstVibeHearts(_text?: string): void {}

export function playVibeHearts(): void {}

export function HeartField(_props: {
  className?: string
  config?: HeartFieldConfig
  onActiveChange?: (active: boolean) => void
  style?: CSSProperties
}) {
  return null
}

export function PetHeartField(_props: { className?: string; petH?: number; petW?: number }) {
  return null
}
