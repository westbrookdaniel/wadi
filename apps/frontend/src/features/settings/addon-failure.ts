/** What went wrong with an addon, in a few words. Its details have the exact message. */
export function failure(message: string | null | undefined, last = false) {
  const words = !message || /took too long|could not connect/i.test(message) ? 'Didn’t answer' : 'Gave an error'
  return last ? `${words} last time` : words
}
