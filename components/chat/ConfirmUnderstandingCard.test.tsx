/**
 * @vitest-environment jsdom
 *
 * Tests for components/chat/ConfirmUnderstandingCard.tsx.
 * Updated 2026-11-23 for the unified single-state rebuild (Ralph 2026-05-15):
 * all 9 Discovery slots render inline-editable always; CTA enables only when
 * all 9/9 slots are populated and fires onSubmit with the structured inline
 * state ({freeformText, distillation, mechanisms, pricing, weirdDetail,
 * signatureMoment}).
 */

import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '../../lib/test-dom'
import { ConfirmUnderstandingCard } from './ConfirmUnderstandingCard'

const FULL_DISTILLATION = {
  business: 'Third-wave coffee bar',
  location: "Vienna's 7th",
  whoWeAre: 'Yemeni-Austrian roaster couple',
  howItWorks: 'Walk-in counter & bean bags',
  customers: 'Locals first',
  voice: 'Spare, confident',
}

const FULL_PROPS = {
  summary: 'All set.',
  distillation: FULL_DISTILLATION,
  conversion: { mechanisms: ['PHONE'] as Array<'PHONE'>, pricing: '€4 espresso · €18 beans' },
  weirdDetail: "Falcon and camel — Yemeni-Austrian roaster's two homelands.",
  signatureMoment: 'Late-night tourist orders cappuccino at 23:30 and gets Sanaani mocha with cardamom.',
}

describe('ConfirmUnderstandingCard', () => {
  it('renders the summary as prose fallback when no distillation slots are filled', () => {
    render(
      <ConfirmUnderstandingCard
        summary="A coffee bar in Vienna's 7th."
        readyToGenerate={false}
      />,
    )
    expect(screen.getByText(/coffee bar/i)).toBeTruthy()
  })

  it('keeps the CTA locked and shows progress when fewer than 9 slots are filled (even if readyToGenerate=true)', () => {
    render(
      <ConfirmUnderstandingCard
        summary="Summary."
        readyToGenerate={true}
        onSubmit={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /build wireframes/i })).toBeNull()
    const locked = screen.getByRole('button', { name: /discovery in progress · 0\/9/i }) as HTMLButtonElement
    expect(locked.disabled).toBe(true)
  })

  it('enables the build CTA when all 9 Discovery slots are populated', () => {
    render(
      <ConfirmUnderstandingCard
        {...FULL_PROPS}
        onSubmit={vi.fn()}
      />,
    )
    const button = screen.getByRole('button', { name: /looks right — build wireframes/i }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
  })

  it('disables the CTA when onSubmit is missing even if all 9 slots are populated', () => {
    render(
      <ConfirmUnderstandingCard
        {...FULL_PROPS}
      />,
    )
    const button = screen.getByRole('button', { name: /looks right — build wireframes/i }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('fires onSubmit exactly once with the consolidated inline state when clicked', () => {
    const onSubmit = vi.fn()
    render(
      <ConfirmUnderstandingCard
        {...FULL_PROPS}
        onSubmit={onSubmit}
      />,
    )
    const button = screen.getByRole('button', { name: /build wireframes/i })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith({
      freeformText: '',
      distillation: FULL_DISTILLATION,
      mechanisms: ['PHONE'],
      pricing: '€4 espresso · €18 beans',
      weirdDetail: FULL_PROPS.weirdDetail,
      signatureMoment: FULL_PROPS.signatureMoment,
    })
  })

  it('changes the button label to Building… after click', () => {
    render(
      <ConfirmUnderstandingCard
        {...FULL_PROPS}
        onSubmit={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /build wireframes/i }))
    expect(screen.getByRole('button', { name: /building/i })).toBeTruthy()
  })

  it('uses the "Where I am so far" header with IN PROGRESS pill when incomplete', () => {
    render(
      <ConfirmUnderstandingCard
        summary="Still learning."
        readyToGenerate={false}
      />,
    )
    expect(screen.getByText(/where i am so far/i)).toBeTruthy()
    expect(screen.getByText('IN PROGRESS')).toBeTruthy()
  })

  it('switches the header pill to READY when all 9 Discovery slots are filled', () => {
    render(
      <ConfirmUnderstandingCard
        {...FULL_PROPS}
        onSubmit={vi.fn()}
      />,
    )
    expect(screen.getByText(/where i am so far/i)).toBeTruthy()
    expect(screen.getByText('READY')).toBeTruthy()
  })

  it('renders the distillation grid values when supplied', () => {
    render(
      <ConfirmUnderstandingCard
        summary="fallback prose"
        distillation={{
          business: 'Third-wave coffee bar',
          location: "Vienna's 7th",
          customers: 'Locals first',
          voice: 'Spare, confident',
        }}
        onSubmit={vi.fn()}
      />,
    )
    expect(screen.getByText('Third-wave coffee bar')).toBeTruthy()
    expect(screen.getByText("Vienna's 7th")).toBeTruthy()
    expect(screen.getByText('Locals first')).toBeTruthy()
    expect(screen.getByText('Spare, confident')).toBeTruthy()
  })

  it('renders the weird-detail callout when supplied', () => {
    render(
      <ConfirmUnderstandingCard
        summary="fallback"
        weirdDetail="Falcon and camel — Yemeni-Austrian roaster's two homelands."
        onSubmit={vi.fn()}
      />,
    )
    expect(screen.getByText(/falcon and camel/i)).toBeTruthy()
    expect(screen.getByText(/the weird detail/i)).toBeTruthy()
  })

  it('passes trimmed freeformText to onSubmit when bottom textarea has content', () => {
    const onSubmit = vi.fn()
    render(
      <ConfirmUnderstandingCard
        {...FULL_PROPS}
        onSubmit={onSubmit}
      />,
    )
    const textarea = screen.getByPlaceholderText(/anything not in the fields above/i) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '  nail the contrast  ' } })
    fireEvent.click(screen.getByRole('button', { name: /build wireframes/i }))
    expect(onSubmit).toHaveBeenCalledWith({
      freeformText: 'nail the contrast',
      distillation: FULL_DISTILLATION,
      mechanisms: ['PHONE'],
      pricing: '€4 espresso · €18 beans',
      weirdDetail: FULL_PROPS.weirdDetail,
      signatureMoment: FULL_PROPS.signatureMoment,
    })
  })

  it('unlocks the build CTA inline once the final missing slot is filled', () => {
    const onSubmit = vi.fn()
    render(
      <ConfirmUnderstandingCard
        {...FULL_PROPS}
        signatureMoment=""
        onSubmit={onSubmit}
      />,
    )
    expect((screen.getByRole('button', { name: /discovery in progress · 8\/9/i }) as HTMLButtonElement).disabled).toBe(true)
    const sigBox = screen.getByPlaceholderText(/scene that proves the brand/i) as HTMLTextAreaElement
    fireEvent.change(sigBox, { target: { value: 'Serves cardamom mocha at 23:30.' } })
    const readyBtn = screen.getByRole('button', { name: /build wireframes/i }) as HTMLButtonElement
    expect(readyBtn.disabled).toBe(false)
    fireEvent.click(readyBtn)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0].signatureMoment).toBe('Serves cardamom mocha at 23:30.')
  })
})
