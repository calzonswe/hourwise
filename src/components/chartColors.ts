import { useEffect, useState } from 'react'

export interface ChartColors {
  usage: string
  line1: string
  line2: string
  line3: string
  /** Red, for money lost ("paid extra"). */
  bad: string
  grid: string
  text: string
}

const FALLBACK: ChartColors = {
  usage: '#8e8e96', line1: '#0072b2', line2: '#d55e00', line3: '#009e73', bad: '#c4261d', grid: 'rgba(0,0,0,0.07)', text: '#5f5f66',
}

function read(): ChartColors {
  if (typeof window === 'undefined') return FALLBACK
  const s = getComputedStyle(document.documentElement)
  const v = (name: string, fb: string) => s.getPropertyValue(name).trim() || fb
  return {
    usage: v('--chart-usage', FALLBACK.usage),
    line1: v('--chart-1', FALLBACK.line1),
    line2: v('--chart-2', FALLBACK.line2),
    line3: v('--chart-3', FALLBACK.line3),
    bad: v('--danger', FALLBACK.bad),
    grid: v('--chart-grid', FALLBACK.grid),
    text: v('--text-secondary', FALLBACK.text),
  }
}

/** Chart colors from the CSS tokens, refreshed when light/dark mode changes. */
export function useChartColors(): ChartColors {
  const [colors, setColors] = useState(read)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setColors(read())
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return colors
}

export const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
