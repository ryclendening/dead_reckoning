import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import App from '../App'
import { createCampaignDraft } from '../game/data'
import { CampaignMenu } from './CampaignMenu'

describe('campaign entry menu', () => {
  it('opens at the menu and does not invent a resumable campaign for a new visitor', () => {
    vi.stubGlobal('localStorage', { getItem: () => null })
    try {
      const html = renderToStaticMarkup(<App/>)
      expect(html).toContain('START NEW CAMPAIGN')
      expect(html).toContain('CPU DIFFICULTY')
      expect(html).toContain('Play tutorial · 4 practice rounds')
      expect(html).not.toContain('CONTINUE CAMPAIGN')
      expect(html).not.toContain('Replace saved campaign?')
      expect(html).not.toContain('<canvas')
    } finally { vi.unstubAllGlobals() }
  })
  it('offers a saved campaign and selects its difficulty without changing it', () => {
    const saved = createCampaignDraft(7301, 'hard')
    const html = renderToStaticMarkup(<CampaignMenu saved={saved} onTutorial={() => {}} onContinue={() => {}} onStart={() => {}}/>)
    expect(html).toContain('CONTINUE CAMPAIGN')
    expect(html).toContain('Play tutorial · Keeps your save')
    expect(html).toContain('ROUND 1 · HARD')
    expect(html).toMatch(/checked="" value="hard"/)
    expect(html).toContain('Replace saved campaign?')
    expect(html).toContain('Starting a new campaign on Hard will replace your round 1 save')
    expect(saved.cpu!.difficulty).toBe('hard')
  })
  it('returns to results for a completed campaign', () => {
    const saved = { ...createCampaignDraft(7301, 'easy'), phase: 'draw' as const, round: 10 }
    const html = renderToStaticMarkup(<CampaignMenu saved={saved} onTutorial={() => {}} onContinue={() => {}} onStart={() => {}}/>)
    expect(html).toContain('VIEW RESULTS')
    expect(html).toContain('ROUND 10 · EASY')
    expect(html).not.toContain('CONTINUE CAMPAIGN')
  })
})
