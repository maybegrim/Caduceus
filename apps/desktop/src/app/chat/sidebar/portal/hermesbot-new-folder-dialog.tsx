import { useStore } from '@nanostores/react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { createBotSection } from '@/plugins/hermes-bots/user-sections'

import { $hermesBotNewFolderOpen } from './hermesbot-sidebar-state'

export function HermesBotNewFolderDialog() {
  const open = useStore($hermesBotNewFolderOpen)
  const [name, setName] = useState('')

  const close = () => {
    setName('')
    $hermesBotNewFolderOpen.set(false)
  }

  const submit = () => {
    const clean = name.trim()

    if (!clean) {
      return
    }

    createBotSection(clean)
    close()
  }

  return (
    <Dialog onOpenChange={next => (!next ? close() : $hermesBotNewFolderOpen.set(true))} open={open}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>New Folder</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={event => {
            event.preventDefault()
            submit()
          }}
        >
          <Input
            autoFocus
            onChange={event => setName(event.target.value)}
            placeholder="Folder name (e.g. Launch, Research)"
            value={name}
          />
          <DialogFooter>
            <Button onClick={close} type="button" variant="ghost">
              Cancel
            </Button>
            <Button disabled={!name.trim()} type="submit">
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
