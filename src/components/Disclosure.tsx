import { useId, useState, type ReactNode } from 'react'
import { Icon } from './Icon'
import './Disclosure.css'

/** Expands in place. CSS transitions start from the current height, so it can be reversed mid-way. */
export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className={`disclosure${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="disclosure-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}>
        <Icon name="info" size={18} />
        <span>{label}</span>
      </button>
      <div id={id} className="disclosure-panel" inert={!open}>
        <div className="disclosure-inner">{children}</div>
      </div>
    </div>
  )
}
