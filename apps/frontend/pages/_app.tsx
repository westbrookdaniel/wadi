import type { AppProps } from 'next/app'
import { LookSync } from '@/components/look-sync'
import { Controller } from '@/features/controller'
import Head from 'next/head'
import '../src/index.css'
export default function App({ Component, pageProps }: AppProps) {
  return <><LookSync /><Head><title>Wadi</title><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /><link rel="icon" href="/favicon.svg" /><link rel="manifest" href="/manifest.webmanifest" /><link rel="apple-touch-icon" sizes="180x180" href="/icon-180.png" /><meta name="apple-mobile-web-app-capable" content="yes" /><meta name="mobile-web-app-capable" content="yes" /><meta name="apple-mobile-web-app-title" content="Wadi" /><meta name="apple-mobile-web-app-status-bar-style" content="default" /></Head><Component {...pageProps} /><Controller /></>
}
