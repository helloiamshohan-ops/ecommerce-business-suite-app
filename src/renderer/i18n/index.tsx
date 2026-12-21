// LanguageProvider + useI18n — dual-language (English / বাংলা) infrastructure.
//
// CONVERSION-PASS CONTRACT (Track B / coordinator):
//   1. In src/renderer/main.tsx (or App.tsx root) wrap the app:
//        import { LanguageProvider } from './i18n';
//        <LanguageProvider><App /></LanguageProvider>
//      That also imports i18n.css (Bengali font stack) — no styles.css edit.
//   2. In any component:  const { lang, setLang, t } = useI18n();
//      t('nav.orders'), t('validation.required', { field: t('orders.customer') })
//   3. Drop <LanguageSwitcher /> into Settings / topbar / login screen.
//   4. Numbers (Track G digit rule): BN mode = Bengali digits (০-৯) for
//      ALL UI numbers/money/dates/counts/percents/chart axes/BN print,
//      Bengali month names; identifiers (ORD-/MRQ-/SKU/phone/tracking)
//      stay Latin. EN = English + Western digits. fmtMoney/fmtNum/
//      fmtDate/fmtPercent (../utils) follow the current language
//      automatically via the store in translate.ts — no lang argument
//      needed at call sites. Never render a raw number/toFixed()/
//      toLocaleString() directly; use fmtNum/fmtPercent (or the bound
//      num/pct from useI18n) so BN digits apply.
//
// PERSISTENCE / LIMITATION: localStorage 'zorvian.lang', per device + per
// Windows user profile, default 'en'. The settings table cannot hold this
// yet: settings.update has an allowlist in src/main/service.ts that does not
// include 'language' (service.ts is owned by another track in this pass).
// Consequence: on a shared PC all app users share one language choice, and
// LAN client PCs each keep their own. If per-user language is wanted later,
// add 'language' to WRITABLE_SETTINGS (or a users.language column) and seed
// the provider from settings.get after login — setLang already centralises
// the write, so only this file changes.
//
// Input is language-independent: nothing here restricts typing; Bengali and
// English text can be entered in any field regardless of UI language.
import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
  type ReactNode,
} from 'react';
import {
  isLang, translate, LANG_STORAGE_KEY, setCurrentLang,
  formatNumberLang, formatPercentLang,
  getFormatSettings, subscribeFormatSettings,
  type FormatSettings, type Lang, type TranslationKey,
} from './translate';
import { refreshFormatSettings } from '../utils';
import './i18n.css';

export type { Lang, TranslationKey };
export type { CoreNotification } from './translate';
export {
  translate, plural, pluralCategory, formatDateBn, formatDateLang,
  formatDateTimeLang, formatTimeLang, formatDatePattern,
  formatPrintDate, formatPrintDateTime, dateInputLang, dateInputProps,
  formatNumberLang, formatPercentLang, localizeDigits,
  getCurrentLang, setCurrentLang, subscribeCurrentLang,
  orderStatusLabel,
  statusLabel, paymentMethodLabel, moduleLabel, permActionLabel, enumLabel,
  columnLabel, pnlItemLabel, notificationLabel,
  toBengaliDigits, normalizeDigits,
  getFormatSettings, setFormatSettings, subscribeFormatSettings,
  DEFAULT_FORMAT_SETTINGS,
} from './translate';
export type { FormatSettings } from './translate';

export interface I18n {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  /** Count/quantity in UI digits (BN ১,০০১ / EN 1,001); missing = '—'. */
  num: (n: unknown) => string;
  /** Percent in UI digits (BN ১২.৫% / EN 12.5%); missing = '—'. */
  pct: (value: unknown, opts?: { decimals?: number; ratio?: boolean }) => string;
  /** Regional date/time/decimal settings; changes re-render consumers
   *  so fmtMoney/fmtDate output follows Settings immediately (DA-011). */
  format: FormatSettings;
}

const Ctx = createContext<I18n>({
  lang: 'en',
  setLang: () => {},
  t: (key, vars) => translate('en', key, vars),
  num: (n) => formatNumberLang('en', n),
  pct: (value, opts) => formatPercentLang('en', value, opts),
  format: getFormatSettings(),
});

function readStoredLang(): Lang {
  try {
    const v = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(v) ? v : 'en';
  } catch {
    return 'en';
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    const stored = readStoredLang();
    setCurrentLang(stored); // fmt* correct from the first paint
    return stored;
  });

  const setLang = useCallback((next: Lang) => {
    // Sync the formatter store BEFORE the re-render so fmtMoney/fmtNum/
    // fmtDate output in that same pass already uses the new digits.
    setCurrentLang(next);
    setLangState(next);
    try { window.localStorage.setItem(LANG_STORAGE_KEY, next); } catch { /* private mode */ }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang === 'bn' ? 'bn' : 'en';
    document.body.classList.toggle('lang-bn', lang === 'bn');
    document.body.classList.toggle('lang-en', lang === 'en');
  }, [lang]);

  // Re-render the tree when Regional format settings change, and pull
  // them from settings.get on mount (utils throttles/backoffs; a no-op
  // before sign-in, retried by the first formatter call after login).
  const [format, setFormat] = useState<FormatSettings>(getFormatSettings);
  useEffect(() => subscribeFormatSettings(() => setFormat(getFormatSettings())), []);
  useEffect(() => { refreshFormatSettings(); }, []);

  const value = useMemo<I18n>(() => ({
    lang,
    setLang,
    t: (key, vars) => translate(lang, key, vars),
    num: (n) => formatNumberLang(lang, n),
    pct: (v, opts) => formatPercentLang(lang, v, opts),
    format,
  }), [lang, setLang, format]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  return useContext(Ctx);
}

/** Ready-made EN/বাংলা toggle for Settings/topbar/login. Style via className. */
export function LanguageSwitcher({ className, onChange }: {
  className?: string;
  /** Extra side-effect after switching (e.g. persist via settings.update). */
  onChange?: (lang: Lang) => void;
}) {
  const { lang, setLang, t } = useI18n();
  return (
    <div className={`lang-switcher${className ? ` ${className}` : ''}`} role="group" aria-label={t('app.language')} title={t('app.language')}>
      <button type="button" aria-pressed={lang === 'en'} onClick={() => { setLang('en'); onChange?.('en'); }}>
        English
      </button>
      <button type="button" aria-pressed={lang === 'bn'} onClick={() => { setLang('bn'); onChange?.('bn'); }}>
        বাংলা
      </button>
    </div>
  );
}
