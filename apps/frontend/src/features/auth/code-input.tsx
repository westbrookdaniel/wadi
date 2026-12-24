import { flushSync } from 'react-dom'

const LENGTH = 8, digitsIn = (text: string) => text.replace(/\D/g, '')

/** One field, drawn as eight boxes. Once full it goes on to an empty field after it, or sends the form. */
export function CodeInput({ value, onChange, busy, problem }: { value: string; onChange: (code: string) => void; busy: boolean; problem?: string }) {
  const change = (input: HTMLInputElement, code: string) => {
    if (busy) return
    // The form has to hold the last digit by the time it is sent.
    flushSync(() => onChange(code))
    if (code.length < LENGTH || code === value) return
    const next = [...input.form?.querySelectorAll('input') ?? []].find(field => !field.value && field.tabIndex >= 0)
    if (next) next.focus(); else input.form?.requestSubmit()
  }
  return <div className="auth-field">
    <div className="auth-code" data-ring="">
      <input id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" aria-label="8-digit code" value={value}
        aria-invalid={problem ? true : undefined} aria-describedby={problem ? 'code-problem' : undefined}
        onChange={event => {
          const digits = digitsIn(event.target.value)
          // After a wrong code, typing starts a new one.
          change(event.target, problem && digits.length > LENGTH ? digits.slice(LENGTH) : digits.slice(0, LENGTH))
        }}
        onPaste={event => { const digits = digitsIn(event.clipboardData.getData('text')); if (digits.length === LENGTH) { event.preventDefault(); change(event.currentTarget, digits) } }}
        // The boxes only show a caret at the end, so that is where it stays.
        onSelect={event => { const { selectionStart, selectionEnd, value: { length } } = event.currentTarget; if (selectionStart === selectionEnd && selectionEnd !== length) event.currentTarget.setSelectionRange(length, length) }} />
      {Array.from({ length: LENGTH }, (_, index) => <span key={index} aria-hidden="true" data-next={index === Math.min(value.length, LENGTH - 1) || undefined}>{value[index]}</span>)}
    </div>
    {problem ? <p id="code-problem" role="alert" className="auth-problem">{problem}</p> : null}
  </div>
}
