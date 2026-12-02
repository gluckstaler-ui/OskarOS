// The screen a page is measured on and its prototype plays on, per width: the measuring window's content
// is made exactly this size, so a page laid out by the window's height (100vh) is walked as it plays.
export function screenHeight(width: number): number {
  return width >= 1200 ? 900 : width >= 700 ? 1024 : 844
}
