export const PREVIEW_GUEST_PARTITION = 'persist:hermes-preview'

function sanitizePartitionComponent(id: string): string {
  return encodeURIComponent(id).replace(/%/g, '_')
}

function normalizePreviewProfileKey(profile: string | null | undefined): string {
  return (profile ?? '').trim() || 'default'
}

export function previewPartitionForProfile(profile: string | null | undefined): string {
  const key = normalizePreviewProfileKey(profile)

  return key === 'default' ? PREVIEW_GUEST_PARTITION : `${PREVIEW_GUEST_PARTITION}-${sanitizePartitionComponent(key)}`
}

export function isPreviewPartition(partition: string | undefined): boolean {
  return (
    partition === PREVIEW_GUEST_PARTITION ||
    (typeof partition === 'string' && partition.startsWith(`${PREVIEW_GUEST_PARTITION}-`))
  )
}
