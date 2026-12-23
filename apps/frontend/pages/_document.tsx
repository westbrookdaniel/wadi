import { Html, Head, Main, NextScript } from 'next/document'
import { bootScript } from '@/features/app-shell/boot-shell'
export default function Document() { return <Html lang="en" suppressHydrationWarning><Head><script dangerouslySetInnerHTML={{ __html: bootScript }} /></Head><body><Main /><NextScript /></body></Html> }
