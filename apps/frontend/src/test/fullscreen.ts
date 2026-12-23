/** jsdom has no fullscreen. Like a browser, this one leaves it when the element is taken out of the page. */
export function fakeFullscreen() {
  let element: Element | null = null
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element?.isConnected ? element : null })
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: async () => { element = null } })
  Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: true, value: function (this: Element) { return Promise.resolve(this).then(entered => { element = entered }) } })
}
