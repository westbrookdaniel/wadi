import { Bookmark, ListOrdered, Shuffle } from 'lucide-react'
import type { Order } from './channels'

export const orders: Array<{ value: Order; label: string; icon: typeof Shuffle }> = [
  { value: 'shuffle', label: 'Shuffle', icon: Shuffle },
  { value: 'inOrder', label: 'In order', icon: ListOrdered },
  { value: 'upTo', label: 'Where I’m up to', icon: Bookmark },
]
