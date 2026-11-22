// ============================================================================
// lib/test-dom.ts — render / screen / fireEvent for component tests, on
// react-dom/client directly (Refactor Part 1, Step 1.7, 2026-11-22).
//
// @testing-library/react 16 takes `screen` and `fireEvent` from its peer
// @testing-library/dom, which this project does not install (same choice as
// components/crm/EmailMessageList.render.test.tsx). Without it the two chat
// card tests could not even load. This is the slice of that API they use,
// with the same matching rules: text = the element's own text nodes,
// whitespace collapsed; a string matches whole, a RegExp anywhere; get* throws
// on zero or several matches; every render is unmounted after each test.
// ============================================================================

import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mounted: Array<{ root: Root; container: HTMLElement }> = []
afterEach(() => {
  for (const m of mounted.splice(0)) {
    act(() => m.root.unmount())
    m.container.remove()
  }
})

export function render(ui: ReactElement): { container: HTMLElement } {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => root.render(ui))
  mounted.push({ root, container })
  return { container }
}

type Matcher = string | RegExp
const normalize = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const matches = (text: string | null | undefined, m: Matcher) =>
  typeof m === 'string' ? normalize(text) === m : m.test(normalize(text))
const ownText = (el: Element) =>
  Array.from(el.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('')
const everyElement = () =>
  Array.from(document.body.querySelectorAll('*')).filter(el => el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE')

function exactlyOne(found: Element[], what: string): HTMLElement {
  if (found.length !== 1) throw new Error(`expected one element ${what}, found ${found.length}`)
  return found[0] as HTMLElement
}

const ROLE_SELECTOR: Record<string, string> = {
  button: 'button, [role="button"], input[type="button"], input[type="submit"]',
}
function byRole(role: string, opts?: { name?: Matcher }): Element[] {
  return Array.from(document.body.querySelectorAll(ROLE_SELECTOR[role] ?? `[role="${role}"]`))
    .filter(el => !opts?.name || matches(el.getAttribute('aria-label') ?? el.textContent, opts.name))
}
function byLabel(m: Matcher): Element[] {
  const viaAria = everyElement().filter(el => matches(el.getAttribute('aria-label'), m))
  const viaLabel = Array.from(document.body.querySelectorAll('label'))
    .filter(l => matches(l.textContent, m))
    .map(l => (l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input, textarea, select')))
    .filter((el): el is HTMLElement => el !== null)
  return [...new Set([...viaAria, ...viaLabel])]
}

export const screen = {
  getByText: (m: Matcher) => exactlyOne(everyElement().filter(el => matches(ownText(el), m)), `with text ${m}`),
  getByRole: (role: string, opts?: { name?: Matcher }) => exactlyOne(byRole(role, opts), `with role ${role} ${opts?.name ?? ''}`),
  queryByRole: (role: string, opts?: { name?: Matcher }): HTMLElement | null => {
    const found = byRole(role, opts)
    if (found.length > 1) throw new Error(`expected at most one element with role ${role}, found ${found.length}`)
    return (found[0] as HTMLElement) ?? null
  },
  getByLabelText: (m: Matcher) => exactlyOne(byLabel(m), `labelled ${m}`),
  getByPlaceholderText: (m: Matcher) =>
    exactlyOne(Array.from(document.body.querySelectorAll('[placeholder]')).filter(el => matches(el.getAttribute('placeholder'), m)), `with placeholder ${m}`),
}

export const fireEvent = {
  click(el: Element): void {
    act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
  },
  /** Sets the value through the element's own setter (so React sees a real
   *  change, as testing-library does), then dispatches `change`. */
  change(el: Element, init: { target: { value: string } }): void {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, init.target.value)
    act(() => { el.dispatchEvent(new Event('change', { bubbles: true })) })
  },
}
