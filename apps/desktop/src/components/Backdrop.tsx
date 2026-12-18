import { useStore } from '@nanostores/react'

import { $backdrop } from '@/store/backdrop'

export function Backdrop() {
  const on = useStore($backdrop)

  if (!on) {
    return null
  }

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-2 opacity-[0.04]"
      style={{
        background:
          'radial-gradient(ellipse 80% 60% at 20% 10%, rgba(168, 85, 247, 0.35), transparent 60%), radial-gradient(ellipse 60% 50% at 85% 90%, rgba(56, 189, 248, 0.2), transparent 55%)'
      }}
    />
  )
}
