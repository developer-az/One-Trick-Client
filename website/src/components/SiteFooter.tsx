import { ChromeMark } from './ChromeMark'
import { RiotNotices, RiotRegistrationNotice } from '../../../src/components/RiotNotices'
import { REPO_URL, siteHref } from '../lib/site'

export function SiteFooter() {
  return (
    <footer className="border-t border-chrome-gold/20">
      <div className="gold-rule" />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-5 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <a href={siteHref('/')} className="flex items-center gap-2 text-chrome-silver no-underline">
          <ChromeMark size={16} className="text-chrome-gold" />
          <span className="font-display text-sm font-medium tracking-[0.14em]">One Trick</span>
        </a>
        <div id="riot-notices" className="max-w-3xl text-xs leading-relaxed text-chrome-silver">
          <RiotNotices />
          <div className="mt-2"><RiotRegistrationNotice /></div>
        </div>
        <a href={REPO_URL} className="text-sm text-chrome-dim no-underline hover:text-chrome-bright">
          Source
        </a>
      </div>
    </footer>
  )
}
