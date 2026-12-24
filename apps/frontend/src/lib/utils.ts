import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Text from an addon, or nothing when it is empty or something else. */
export function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** Addons can publish any type, such as "channel" or "tv". */
export function mediaTypeLabel(type: string) {
  return type === 'movie' ? 'Film' : type.charAt(0).toUpperCase() + type.slice(1)
}
