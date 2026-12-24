import { BrandLogo } from '../common/BrandLogo'
import { Github, Send, ExternalLink } from 'lucide-react'
import { t, Language } from '../../i18n/translations'
import { OFFICIAL_LINKS } from '../../constants/branding'

interface FooterSectionProps {
  language: Language
}

export default function FooterSection({ language }: FooterSectionProps) {
  const links = {
    // Branding law (Pat, Oct): GitHub only; Twitter/Telegram intentionally
    // absent — their constants are empty strings, so drop those entries
    // instead of rendering href-less dead anchors.
    social: [
      { name: 'GitHub', href: OFFICIAL_LINKS.github, icon: Github },
      {
        name: 'X (Twitter)',
        href: OFFICIAL_LINKS.twitter || undefined,
        icon: () => (
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor">
            <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
          </svg>
        ),
      },
      {
        name: 'Telegram Community',
        href: OFFICIAL_LINKS.telegram || undefined,
        icon: Send,
      },
    ].filter((link) => Boolean(link.href)),
    resources: [
      {
        name: language === 'zh' ? 'Documentation' : 'Documentation',
        href: 'https://github.com/patbhakta/algobots-nofx/blob/main/README.md',
      },
      {
        name: 'Issues',
        href: 'https://github.com/patbhakta/algobots-nofx/issues',
      },
      {
        name: 'Pull Requests',
        href: 'https://github.com/patbhakta/algobots-nofx/pulls',
      },
    ],
    // Referral purge (ALG-3348 doctrine carried to this lineage): the upstream
    // exchange-referral "supporters" block is gone — we earn nothing on where
    // someone opens an account, and referral badges don't belong here.
  }

  return (
    <footer
      style={{
        background: '#F1ECE2',
        borderTop: '1px solid rgba(25,36,52, 0.14)',
      }}
    >
      <div className="max-w-6xl mx-auto px-4 py-8 md:py-12">
        {/* Top Section */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8 md:gap-10 mb-8 md:mb-12">
          {/* Brand */}
          <div className="md:col-span-1">
            <div className="flex items-center gap-3 mb-4">
              <BrandLogo />
            </div>
            <p className="text-sm mb-6" style={{ color: '#707e92' }}>
              {t('futureStandardAI', language)}
            </p>
            {/* Social Icons */}
            <div className="flex items-center gap-3">
              {links.social.map((link) => (
                <a
                  key={link.name}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-9 h-9 rounded-lg flex items-center justify-center transition-all hover:scale-110"
                  style={{
                    background: '#edf1f7',
                    color: '#707e92',
                  }}
                  title={link.name}
                >
                  <link.icon className="w-4 h-4" />
                </a>
              ))}
            </div>
          </div>

          {/* Links */}
          <div>
            <h4
              className="text-sm font-semibold mb-4"
              style={{ color: '#1A1813' }}
            >
              {t('links', language)}
            </h4>
            <ul className="space-y-3">
              {links.social.map((link) => (
                <li key={link.name}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm transition-colors hover:text-[#295be8]"
                    style={{ color: '#707e92' }}
                  >
                    {link.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Resources */}
          <div>
            <h4
              className="text-sm font-semibold mb-4"
              style={{ color: '#1A1813' }}
            >
              {t('resources', language)}
            </h4>
            <ul className="space-y-3">
              {links.resources.map((link) => (
                <li key={link.name}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm transition-colors hover:text-[#295be8] inline-flex items-center gap-1"
                    style={{ color: '#707e92' }}
                  >
                    {link.name}
                    <ExternalLink className="w-3 h-3 opacity-50" />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Supporters removed — referral purge, see links above */}
        </div>

        {/* Bottom Section */}
        <div
          className="pt-6 text-center text-xs"
          style={{
            color: '#707e92',
            borderTop: '1px solid rgba(25,36,52, 0.14)',
          }}
        >
          <p className="mb-2">{t('footerTitle', language)}</p>
          <p style={{ color: '#a3adbd' }}>{t('footerWarning', language)}</p>
        </div>
      </div>
    </footer>
  )
}
