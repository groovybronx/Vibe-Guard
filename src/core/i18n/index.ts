import { enMessages, type MessageKey, type Messages } from './en';
import { frMessages } from './fr';

export type SupportedLocale = 'en' | 'fr';
export type LanguageSetting = 'auto' | SupportedLocale;
export type { MessageKey, Messages };

const DICTIONARIES: Record<SupportedLocale, Messages> = {
  en: enMessages,
  fr: frMessages,
};

let activeLocale: SupportedLocale = 'en';

/**
 * Resolves the effective locale from the user setting and the host IDE language.
 * Any IDE language not starting with `fr` falls back to `en`.
 */
export function resolveLocale(setting: LanguageSetting, ideLanguage?: string): SupportedLocale {
  if (setting === 'en' || setting === 'fr') {
    return setting;
  }
  if (typeof ideLanguage === 'string' && ideLanguage.trim().toLowerCase().startsWith('fr')) {
    return 'fr';
  }
  return 'en';
}

export function setLocale(locale: SupportedLocale): void {
  activeLocale = locale;
}

export function getLocale(): SupportedLocale {
  return activeLocale;
}

/**
 * Translates a message key using the currently active locale and optional `{param}` substitutions.
 */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const dict = DICTIONARIES[activeLocale];
  let template = dict[key];
  if (!params) {
    return template;
  }
  for (const [paramKey, paramValue] of Object.entries(params)) {
    template = template.replaceAll(`{${paramKey}}`, String(paramValue));
  }
  return template;
}
