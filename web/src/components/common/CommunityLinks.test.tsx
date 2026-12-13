import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { OFFICIAL_LINKS } from '../../constants/branding'
import { SiteFooter } from './SiteFooter'
import { WhitelistFullPage } from './WhitelistFullPage'
import FooterSection from '../landing/FooterSection'

// Branding law (Pat, Oct 14/15, see constants/branding.ts): GitHub only ->
// our repo; Twitter/Telegram intentionally absent (empty string constants).
// The community address IS the repo. This test previously asserted a t.me
// link that predates the repo-wide social removal (commit 5353faa4) and
// imported BRAND_INFO, which no longer exists anywhere in the codebase.
const communityURL = OFFICIAL_LINKS.github

afterEach(cleanup)

describe('Community links follow the branding constants (GitHub-only)', () => {
  it('keeps the official community address; Twitter/Telegram intentionally absent', () => {
    expect(communityURL).toBe('https://github.com/patbhakta/algobots')
    expect(OFFICIAL_LINKS.twitter).toBe('')
    expect(OFFICIAL_LINKS.telegram).toBe('')
  })

  it.each([
    ['site footer', <SiteFooter key="site" language="en" />],
    ['landing footer', <FooterSection key="landing" language="en" />],
    ['support page', <WhitelistFullPage key="support" />],
  ])(
    'points community links at the repo with safe attributes (%s)',
    (_name, element) => {
      const { container } = render(<MemoryRouter>{element}</MemoryRouter>)

      // No dead anchors: a rendered <a> must resolve to a real href
      // (guards against empty branding constants producing href-less links).
      const anchors = Array.from(container.querySelectorAll('a'))
      expect(anchors.length).toBeGreaterThan(0)
      for (const anchor of anchors) {
        expect(anchor.getAttribute('href') ?? '').not.toBe('')
      }

      // Any link whose name says "community" must be the repo link.
      for (const link of screen.queryAllByRole('link', {
        name: /community/i,
      })) {
        expect(link).toHaveAttribute('href', communityURL)
        expect(link).toHaveAttribute('target', '_blank')
        expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      }

      // Every surface must carry at least one safe link to the repo.
      const repoAnchors = anchors.filter(
        (anchor) => anchor.getAttribute('href') === communityURL
      )
      expect(repoAnchors.length).toBeGreaterThan(0)
      for (const anchor of repoAnchors) {
        expect(anchor.getAttribute('target')).toBe('_blank')
        expect(anchor.getAttribute('rel')).toBe('noopener noreferrer')
      }

      // The removed Telegram bot integration must not resurface.
      expect(screen.queryByText(/bot token|bot setup|botfather/i)).toBeNull()
    }
  )
})
