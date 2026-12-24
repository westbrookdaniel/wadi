import { useState } from 'react'
import { RevealedImage } from '@/components/revealed-image'
import { cn } from '@/lib/utils'
import { isImageLink, pictureFile, profileColours, profilePictures, unknownColour } from '../../../shared/avatars.js'

/** Wadi's own picture, the viewer's image, or a colour with the first letter, which also stands in for an unknown or broken picture. */
export function ProfileAvatar({
  name,
  avatarKey,
  themeColor,
  className,
}: {
  name: string
  avatarKey: string
  themeColor: string | null
  className?: string
}) {
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const failed = failedImage === avatarKey, onError = () => setFailedImage(avatarKey)
  const picture = failed ? undefined : profilePictures.find(({ key }) => key === avatarKey)
  const color = picture?.color ?? themeColor ?? profileColours.find(({ key }) => key === avatarKey)?.color ?? unknownColour
  const image = 'absolute inset-0 size-full object-cover'
  return (
    <span
      className={cn(
        'relative shrink-0 overflow-hidden grid place-items-center rounded-full border border-border font-semibold text-white shadow-[0_10px_28px_hsl(0_0%_0%/24%)]',
        className,
      )}
      style={{ backgroundColor: color }}
      aria-hidden="true"
    >
      {/* Decoded with the page, not after it: the frame before the app has already shown this picture. */}
      {picture ? <img key={avatarKey} src={pictureFile(avatarKey)} alt="" decoding="sync" draggable={false} className={image} onError={onError} />
        : isImageLink(avatarKey) && !failed ? <RevealedImage src={avatarKey} alt="" referrerPolicy="no-referrer" className={image} onError={onError} />
          : [...name.trim()][0]?.toUpperCase() ?? '?'}
    </span>
  )
}
