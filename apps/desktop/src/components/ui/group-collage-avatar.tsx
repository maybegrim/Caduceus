import type { CSSProperties } from 'react'

import { cn } from '@/lib/utils'

import { WinkfoldAvatar } from './winkfold-avatar'

export interface GroupCollageMember {
  id?: string
  profile: string
  name?: string
  connectionId?: null | string
  color?: null | string
  shape?: null | string
  image?: null | string
}

export interface GroupCollageAvatarProps {
  members: readonly GroupCollageMember[]
  image?: null | string
  size?: number
  className?: string
  muted?: boolean
}

export function GroupCollageAvatar({
  className,
  image,
  members,
  muted = false,
  size = 34
}: GroupCollageAvatarProps) {
  const style: CSSProperties = { height: size, width: size }
  const visible = members.slice(0, 4)

  if (image) {
    return (
      <span
        aria-hidden
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[24%] ring-1 ring-(--ui-stroke-tertiary)',
          muted && 'opacity-60 grayscale',
          className
        )}
        data-slot="group-collage-avatar"
        style={style}
      >
        <img alt="" className="size-full object-cover" src={image} />
      </span>
    )
  }

  const padding = size >= 64 ? 4 : 2
  const gap = size >= 64 ? 4 : 2
  const cellSize = Math.max(10, Math.floor((size - padding * 2 - gap) / 2))

  if (visible.length <= 1) {
    const first = visible[0]

    return (
      <span
        aria-hidden
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[24%] bg-(--ui-bg-tertiary,rgba(255,255,255,0.06)) ring-1 ring-(--ui-stroke-tertiary,rgba(255,255,255,0.1))',
          muted && 'opacity-60 grayscale',
          className
        )}
        data-slot="group-collage-avatar"
        style={{ ...style, padding }}
      >
        <WinkfoldAvatar
          color={first?.color}
          connectionId={first?.connectionId}
          image={first?.image}
          interactive={false}
          motion="hover"
          name={first?.name ?? first?.profile ?? 'group'}
          profile={first?.profile ?? 'group'}
          shape={first?.shape}
          size={Math.max(14, size - padding * 2)}
        />
      </span>
    )
  }

  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 grid-cols-2 grid-rows-2 place-items-center overflow-hidden rounded-[24%] bg-(--ui-bg-tertiary,rgba(255,255,255,0.06)) ring-1 ring-(--ui-stroke-tertiary,rgba(255,255,255,0.1))',
        muted && 'opacity-60 grayscale',
        className
      )}
      data-member-count={visible.length}
      data-slot="group-collage-avatar"
      style={{ ...style, gap, padding }}
    >
      {visible.map((member, index) => (
        <WinkfoldAvatar
          color={member.color}
          connectionId={member.connectionId}
          image={member.image}
          interactive={false}
          key={member.id ?? `${member.profile}-${index}`}
          motion="hover"
          name={member.name ?? member.profile}
          profile={member.profile}
          shape={member.shape}
          size={cellSize}
        />
      ))}
    </span>
  )
}
