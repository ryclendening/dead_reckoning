import { useId, type RefObject } from 'react'

interface ConfirmActionProps {
  dialog: RefObject<HTMLDialogElement | null>
  title: string
  description: string
  action: string
  onConfirm: () => void
}

export function ConfirmAction({ dialog, title, description, action, onConfirm }: ConfirmActionProps) {
  const id = useId()
  return <dialog className="confirm-action" ref={dialog} aria-labelledby={id} aria-describedby={id + '-description'}>
    <h2 id={id}>{title}</h2>
    <p id={id + '-description'}>{description}</p>
    <footer>
      <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
      <button type="button" onClick={() => { dialog.current?.close(); onConfirm() }}>{action}</button>
    </footer>
  </dialog>
}
