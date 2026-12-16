export interface RestrictedPlatform {
  name: string;
  hosts: RegExp;
  reason: string;
}

/**
 * Platforms that CareerPilot never opens with a browser or a crawler, because their terms
 * restrict automation or because no permission for it was found.
 * The user cannot override this list. Reviewed 16 December 2026; see docs/AUTOMATION.md.
 */
export const RESTRICTED_PLATFORMS: readonly RestrictedPlatform[] = [
  { name: 'LinkedIn', hosts: /(^|\.)(linkedin\.com|lnkd\.in)$/, reason: 'Its User Agreement prohibits bots and other automated access.' },
  { name: 'Indeed', hosts: /(^|\.)indeed\.[a-z.]{2,6}$/, reason: 'Its terms prohibit automating the application process.' },
  { name: 'Naukri', hosts: /(^|\.)(naukri|naukrigulf)\.com$/, reason: 'It offers no public jobs API, and its terms restrict automated access.' },
  { name: 'Wellfound', hosts: /(^|\.)(wellfound\.com|angel\.co)$/, reason: 'It offers no public jobs API, so CareerPilot treats it as restricted.' },
  { name: 'Glassdoor', hosts: /(^|\.)glassdoor\.[a-z.]{2,6}$/, reason: 'Its terms prohibit automated access.' },
  { name: 'ZipRecruiter', hosts: /(^|\.)ziprecruiter\.[a-z.]{2,6}$/, reason: 'Its terms prohibit automated access.' },
];

export function restrictedPlatform(host: string): RestrictedPlatform | null {
  const name = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  return RESTRICTED_PLATFORMS.find((p) => p.hosts.test(name)) ?? null;
}
