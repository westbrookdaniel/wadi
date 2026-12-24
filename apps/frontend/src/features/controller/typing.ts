import { isTextEntry } from '@/lib/keyboard'

export type Field = HTMLInputElement | HTMLTextAreaElement
export const isField = (element: Element | null): element is Field => Boolean(element && isTextEntry(element))
export const takesNumbers = (field: Field) => field.type === 'number' || /numeric|decimal|tel/.test(field.inputMode)

/** Sets a value the way typing does, so that the page hears of it. */
export function setValue(field: Field | HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, 'value')!.set!.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  if (field instanceof HTMLSelectElement) field.dispatchEvent(new Event('change', { bubbles: true }))
}
/** Email and number fields don't say where the caret is. It is at the end then. */
export const caretOf = (field: Field) => [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length] as const
const placeCaret = (field: Field, at: number) => { if (field.selectionStart !== null) field.setSelectionRange(at, at) }

function replace(field: Field, from: number, to: number, text: string) {
  const value = field.value.slice(0, from) + text + field.value.slice(to)
  if (text && field.maxLength >= 0 && value.length > field.maxLength) return
  setValue(field, value)
  if (field.value === value) placeCaret(field, from + text.length)
}
export const type = (field: Field, text: string) => replace(field, ...caretOf(field), text)
export function erase(field: Field) {
  const [from, to] = caretOf(field)
  if (to) replace(field, from === to ? from - 1 : from, to, '')
}
export const moveCaret = (field: Field, by: number) => placeCaret(field, Math.max(0, caretOf(field)[by < 0 ? 0 : 1] + by))
