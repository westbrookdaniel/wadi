/** Browsers also say the pointer moved when the page did. Where it was left after pressing something else says nothing. */
export const reallyMoved = (event: { movementX: number; movementY: number }) => event.movementX !== 0 || event.movementY !== 0
