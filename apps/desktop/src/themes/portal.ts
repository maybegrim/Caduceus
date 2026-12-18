import { EMOJI_FALLBACK, THAI_SANS_FALLBACK } from './font-stacks'
import type { DesktopTheme } from './types'

// Portal /ds primitives and Figma Brand rev, adapted to readable desktop pairs.
// Dark mode's primary is the lighter blue that reads as text on the navy canvas.
export const portalTheme: DesktopTheme = {
  name: 'portal',
  label: 'Hermes Portal',
  description: 'Portal typography and the new Hermes desktop surfaces',
  colors: {
    background: '#ffffff',
    foreground: '#141417',
    card: '#ffffff',
    cardForeground: '#141417',
    muted: '#f0f0f4',
    mutedForeground: '#5c5c66',
    popover: '#ffffff',
    popoverForeground: '#141417',
    primary: '#0000f2',
    primaryForeground: '#f2f2f2',
    secondary: '#ececf0',
    secondaryForeground: '#26262c',
    accent: '#ececf0',
    accentForeground: '#141417',
    border: '#e4e4ea',
    input: '#d4d4dc',
    ring: '#0000f2',
    destructive: '#b3293d',
    destructiveForeground: '#ffffff',
    sidebarBackground: '#f6f6f8',
    sidebarBorder: '#e6e6ec',
    userBubble: '#ececf0',
    userBubbleBorder: '#e0e0e6'
  },
  darkColors: {
    background: '#0b0b0d',
    foreground: '#f4f4f6',
    card: '#17171b',
    cardForeground: '#f4f4f6',
    muted: '#1d1d22',
    mutedForeground: '#9b9ba6',
    popover: '#17171b',
    popoverForeground: '#f4f4f6',
    primary: '#8585ff',
    primaryForeground: '#0b0b0d',
    secondary: '#1d1d22',
    secondaryForeground: '#f4f4f6',
    accent: '#222228',
    accentForeground: '#f4f4f6',
    border: '#26262c',
    input: '#2c2c34',
    ring: '#8585ff',
    destructive: '#f0949e',
    destructiveForeground: '#0b0b0d',
    sidebarBackground: '#111114',
    sidebarBorder: '#1e1e24',
    userBubble: '#1d1d22',
    userBubbleBorder: '#282830'
  },
  typography: {
    fontSans: `"Mona Sans", ${THAI_SANS_FALLBACK}, system-ui, sans-serif, ${EMOJI_FALLBACK}`,
    fontUrl: '',
    lineHeight: '1.5',
    letterSpacing: '0'
  },
  // Palette surfaces only; brand marks and the flat-overlay look belong to the redesigned shell
  // (app/redesign/tokens/color.css), so they follow the shell rather than this skin.
  // `--portal-skin-window` is the redesigned shell's window canvas (rails and band): dark is the pages'
  // and Variation 1's navy #0a0a1a (895/856, 147:7470), light Brand rev's #ededed. The panels are
  // derived from it and from the background above (#07071a, the stage). Nothing outside the
  // redesign reads it.
  customCSS: `
    :root {
      --ui-bg-chrome: var(--theme-background-seed);
      --ui-bg-elevated: var(--theme-elevated-seed);
      --portal-skin-window: #f6f6f8;
    }
    :root.dark {
      --portal-skin-window: #0b0b0d;
    }
  `
}
