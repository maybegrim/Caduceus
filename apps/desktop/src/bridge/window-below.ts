export interface EnumeratedWindow {
  app: string
  bounds: { x: number; y: number; width: number; height: number }
  id: number
  pid: number
  title: string
  x11ParentId?: number | null
}

export interface EnumerationFailure {
  reason: string
}
