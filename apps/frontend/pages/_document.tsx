import { Html, Head, Main, NextScript } from 'next/document'
import { bootScript } from '@/features/app-shell/boot-shell'
import { sizeScript, themes } from '@/lib/look'
// The bar's colour is here and not in _app, where Next would put back the first one on every page.
export default function Document() { return <Html lang="en" suppressHydrationWarning><Head><meta name="theme-color" content={themes.dark} /><script dangerouslySetInnerHTML={{ __html: bootScript }} /></Head><body><script dangerouslySetInnerHTML={{ __html: sizeScript }} /><Main /><NextScript /></body></Html> }
