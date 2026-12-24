/** As many as can be put in order. */
export const MAX_ADDONS = 200

/** What stays the same however an addon's link is written, or null when it is no addon link. `plain`: nobody set it up. */
export function addonLink(source) {
  try {
    const url = new URL(source.trim().replace(/^stremio:/i, 'https:'))
    if (!/^(?:https?|ip[fn]s):$/.test(url.protocol) || url.username || url.password || !url.host) return null
    const path = url.pathname.replace(/\/$/, '').replace(/\/manifest\.json$/, '')
    return { key: `${url.host}${path}${url.search}`, plain: !path && !url.search }
  } catch { return null }
}

/**
 * Whether one of `addons` is this one. Links set up differently share a manifest id, so the id only settles it
 * when neither has anything set up.
 * @param {{ url: string, id?: unknown }} addon
 * @param {{ url: string, id?: unknown }[]} addons
 */
export function hasAddon(addon, addons) {
  const link = addonLink(addon.url)
  return Boolean(link) && addons.some(other => {
    const known = addonLink(other.url)
    return known?.key === link.key || Boolean(known?.plain && link.plain && addon.id && addon.id === other.id)
  })
}
