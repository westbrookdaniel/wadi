import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Addons can publish any type, such as "channel" or "tv". */
export function mediaTypeLabel(type: string) {
  return type === 'movie' ? 'Film' : type.charAt(0).toUpperCase() + type.slice(1)
}
