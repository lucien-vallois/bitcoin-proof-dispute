import { Link, useLocation } from 'react-router-dom'
import { ReactNode } from 'react'
import { Globe2, Home, ListChecks, Plus, Scale } from 'lucide-react'
import Toaster from './Toaster'
import WalletButton from './WalletButton'
import { AppLocale, localeLabels, useI18n } from '../i18n'

interface LayoutProps {
  children: ReactNode
}

export default function Layout({ children }: LayoutProps) {
  const location = useLocation()
  const { locale, setLocale, t } = useI18n()

  const isActive = (path: string) => location.pathname === path
  const navItems = [
    { to: '/', label: t('nav.dashboard'), shortLabel: t('nav.dashboard'), icon: Home },
    { to: '/create', label: t('nav.createDispute'), shortLabel: t('nav.createShort'), icon: Plus },
    { to: '/my-disputes', label: t('nav.myDisputes'), shortLabel: t('nav.disputesShort'), icon: ListChecks },
  ]

  return (
    <div className="app-shell">
      <Toaster />
      <nav className="app-nav">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 items-center gap-6">
              <Link to="/" className="flex min-w-0 items-center gap-3">
                <span className="brand-mark">
                  <Scale className="h-5 w-5" />
                </span>
                <span className="truncate text-base font-extrabold text-[var(--ink-strong)] sm:text-lg">
                  Bitcoin Proof Dispute
                </span>
              </Link>

              <div className="hidden items-center gap-1 md:flex">
                {navItems.map((item) => {
                  const Icon = item.icon
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={`nav-link ${isActive(item.to) ? 'nav-link-active' : ''}`}
                    >
                      <Icon className="mr-2 h-4 w-4" />
                      {item.label}
                    </Link>
                  )
                })}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <label className="flex items-center gap-2">
                <Globe2 className="h-4 w-4 text-[var(--muted)]" />
                <select
                  value={locale}
                  onChange={(event) => setLocale(event.target.value as AppLocale)}
                  aria-label={t('language.select')}
                  className="field-input h-10 w-24 py-0 text-sm"
                >
                  {Object.entries(localeLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <WalletButton />
            </div>

            <div className="grid w-full grid-cols-3 gap-1 md:hidden">
              {navItems.map((item) => {
                const Icon = item.icon
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`nav-link justify-center px-2 text-xs ${isActive(item.to) ? 'nav-link-active' : ''}`}
                  >
                    <Icon className="mr-2 h-4 w-4" />
                    {item.shortLabel}
                  </Link>
                )
              })}
            </div>
          </div>
        </div>
      </nav>

      <main className="w-full max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
        {children}
      </main>

      <footer className="app-footer">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <p className="text-center text-sm muted-copy">
            {t('layout.footer')}
          </p>
        </div>
      </footer>
    </div>
  )
}
