export const MAX_PROFILES = 5

/** What a second profile or list of the same name is called. */
const numbered = (name, other) => other.startsWith(`${name.slice(0, 36)} `) && /^\d+$/.test(other.slice(name.slice(0, 36).length + 1))
export function freeName(name, taken) {
  if (!taken.includes(name)) return name
  for (let number = 2; ; number++) { const next = `${name.slice(0, 36)} ${number}`; if (!taken.includes(next)) return next }
}

/**
 * For each profile or list of a download, the id of the one here that it is: the same id, else the same name. No two
 * are the same one. A name that another of them has here by now was numbered when it was restored before.
 * @param {{ id: string, name: string }[]} wanted
 * @param {{ id: string, name: string }[]} existing
 * @returns {(string | null)[]}
 */
export function matchNamed(wanted, existing) {
  const found = wanted.map(() => /** @type {string | null} */ (null)), free = new Set(existing), names = existing.map(one => one.name)
  for (const same of [(a, b) => a.id === b.id, (a, b) => a.name === b.name, (a, b) => names.includes(a.name) && numbered(a.name, b.name)]) {
    wanted.forEach((one, index) => {
      const other = found[index] ? undefined : [...free].find(item => same(one, item))
      if (other) { found[index] = other.id; free.delete(other) }
    })
  }
  return found
}
