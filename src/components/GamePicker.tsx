import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, X } from 'lucide-react'
import './GamePicker.css'

interface Choice {
  id: string
  label: string
  group?: string
}

interface PickerProps {
  label: string
  value?: string
  choices: Choice[]
  trigger: string
  className?: string
  empty?: string
  disabled?: boolean
  onChange: (id: string) => void
}

// The top layer keeps the menu above the map, including inside the scrolling store.
export function GamePicker({ label, value, choices, trigger, className, empty, disabled, onChange }: PickerProps) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const close = () => dialog.current?.close()
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [open])

  function show(button: HTMLButtonElement) {
    const menu = dialog.current!
    const rect = button.getBoundingClientRect()
    const width = Math.min(window.innerWidth - 16, Math.max(228, rect.width))
    const above = rect.top > window.innerHeight - rect.bottom
    const space = above ? rect.top : window.innerHeight - rect.bottom
    menu.style.width = width + 'px'
    menu.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)) + 'px'
    menu.style.top = above ? 'auto' : rect.bottom + 6 + 'px'
    menu.style.bottom = above ? window.innerHeight - rect.top + 6 + 'px' : 'auto'
    menu.style.maxHeight = Math.min(360, space - 14) + 'px'
    menu.showModal()
    setOpen(true)
    const current = menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? menu.querySelector<HTMLButtonElement>('.picker-choice')
    current?.focus()
  }

  return <>
    <button type="button" className={className ? `picker-trigger ${className}` : 'picker-trigger'} disabled={disabled}
      aria-label={`${label}, ${trigger}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={id}
      onClick={event => show(event.currentTarget)}>
      <span>{trigger}</span><ChevronDown aria-hidden="true"/>
    </button>
    <dialog className="picker-menu" id={id} ref={dialog} aria-label={label}
      onCancel={event => event.stopPropagation()} onClose={() => setOpen(false)}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}
      onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.picker-choice'))
        if (!options.length) return
        const index = options.indexOf(event.target as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
          : event.key === 'ArrowDown' ? index + 1 : index - 1
        options[(next + options.length) % options.length]?.focus()
      }}>
      <header>{label}<button type="button" aria-label={`Close ${label.toLowerCase()}`} onClick={() => dialog.current?.close()}><X/></button></header>
      {choices.map((choice, index) => <div key={choice.id}>
        {choice.group && choice.group !== choices[index - 1]?.group && <h4>{choice.group}</h4>}
        <button className="picker-choice" type="button" value={choice.id} aria-pressed={choice.id === value}
          onClick={() => { dialog.current?.close(); onChange(choice.id) }}>
          {choice.label}{choice.id === value && <Check aria-hidden="true"/>}
        </button>
      </div>)}
      {!choices.length && <p>{empty}</p>}
    </dialog>
  </>
}
