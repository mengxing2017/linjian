import { useId, type ReactNode } from 'react'

export function RequiredLabel({ children, required = true }: { children: ReactNode; required?: boolean }) {
  if (!required) return <>{children}</>
  const characters = typeof children === 'string' ? Array.from(children) : undefined
  const tail = characters?.pop()
  return <span className="required-label">
    {characters?.join('')}
    <span className="required-label-tail">{tail ?? children}<span className="required-label-mark" aria-hidden="true" /></span>
  </span>
}

export const requiredFormMark = (label: ReactNode, { required }: { required: boolean }) =>
  <RequiredLabel required={required}>{label}</RequiredLabel>

export function RequiredField({ label, required = true, children }: {
  label: string; required?: boolean; children: (props: { id: string; 'aria-required': boolean }) => ReactNode
}) {
  const id = useId()
  return <div className="required-field">
    <label htmlFor={id}><RequiredLabel required={required}>{label}</RequiredLabel></label>
    {children({ id, 'aria-required': required })}
  </div>
}
