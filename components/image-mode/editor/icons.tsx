/** The editor's icons: 24 × 24, one line weight. */
const P: Record<string, string> = {
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14', image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01', extract: 'M4 12v8h12M8 4h12v12H8zM11 10h6M14 7v6',
  colour: 'M12 3s6 6.6 6 11a6 6 0 0 1-12 0c0-4.400 6-11 6-11zM9 15a3 3 0 0 0 3 3', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  select: 'M5 3l14 8-6 1.500L10 19z', layer: 'M12 3v18M3 12h18M12 3 9.500 5.500M12 3l2.500 2.500M12 21l-2.500-2.500M12 21l2.500-2.500M3 12l2.500-2.500M3 12l2.500 2.500M21 12l-2.500-2.500M21 12l-2.500 2.500',
  frame: 'M7 2v15h15M2 7h15v15', shot: 'M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z', light: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500 19 19M19 5l-1.500 1.500M6.500 17.500 5 19',
  style: 'M12 3a9 9 0 1 0 0 18c1.500 0 2-1 2-2 0-1.500-1-1.500-1-2.500s1-1.500 2-1.500h2a4 4 0 0 0 4-4c0-4.500-4-8-9-8zM7.500 12h.01M9.500 7.500h.01M14.500 7.500h.01', sliders: 'M4 7h9M17 7h3M15 5v4M4 12h3M11 12h9M9 10v4M4 17h11M19 17h1M17 15v4',
  eye: 'M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'eye-off': 'M3 3l18 18M10 5.200A10 10 0 0 1 12 5c6.500 0 10 7 10 7a17 17 0 0 1-3 3.800M6.500 6.800A16 16 0 0 0 2 12s3.500 7 10 7a10 10 0 0 0 4.500-1',
  lock: 'M6 11h12v9H6zM8.500 11V7.500a3.500 3.500 0 0 1 7 0V11', unlock: 'M6 11h12v9H6zM8.500 11V7.500a3.500 3.500 0 0 1 6.800-1', folder: 'M3 6h6l2 2h10v11H3z', split: 'M12 3 3 8l9 5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
  vector: 'M4 4h4v4H4zM16 16h4v4h-4zM16 4h4v4h-4zM8 6h8M6 8c0 8 4 10 10 10', duplicate: 'M8 8h12v12H8zM16 8V4H4v12h4', merge: 'M12 3 3 8l9 5 9-5zM12 13v8M8.500 17.500 12 21l3.500-3.500',
  'shot-overhead': 'M12 3v9M8 8l4 4 4-4M4 19h16', 'shot-side': 'M3 12h9M8 8l4 4-4 4M17 5v14', 'shot-back': 'M12 21v-9M8 16l4-4 4 4M9 6a3 3 0 1 0 6 0 3 3 0 0 0-6 0', 'shot-low': 'M4 19l9-9M7 10h6v6M4 21h16',
  'shot-left': 'M20 12H5M10 7l-5 5 5 5', 'shot-right': 'M4 12h15M14 7l5 5-5 5', 'shot-up': 'M12 20V5M7 10l5-5 5 5', 'shot-down': 'M12 4v15M7 14l5 5 5-5',
  'shot-in': 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500 21 21M10.500 7.500v6M7.500 10.500h6', 'shot-out': 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500 21 21M7.500 10.500h6', 'shot-detail': 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
}
export type IconName = keyof typeof P & string
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size > 17 ? 1.5 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={P[name]} /></svg>
}
