import { afterEach, describe, expect, it } from 'vitest';
import { enMessages } from './en';
import { frMessages } from './fr';
import { getLocale, resolveLocale, setLocale, t } from './index';

describe('i18n dictionaries', () => {
  afterEach(() => {
    setLocale('en');
  });

  it('has identical keys in English and French dictionaries', () => {
    const enKeys = Object.keys(enMessages).sort();
    const frKeys = Object.keys(frMessages).sort();
    expect(frKeys).toEqual(enKeys);
  });

  it('resolves locale from auto setting and IDE language', () => {
    expect(resolveLocale('auto', 'fr-FR')).toBe('fr');
    expect(resolveLocale('auto', 'fr')).toBe('fr');
    expect(resolveLocale('auto', 'en-US')).toBe('en');
    expect(resolveLocale('auto', 'de-DE')).toBe('en');
    expect(resolveLocale('auto', undefined)).toBe('en');
    expect(resolveLocale('en', 'fr-FR')).toBe('en');
    expect(resolveLocale('fr', 'en-US')).toBe('fr');
  });

  it('translates and interpolates parameters according to active locale', () => {
    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(t('statusBar.blast.safe', { files: 3 })).toBe('$(shield) VibeGuard: OK (3f)');

    setLocale('fr');
    expect(getLocale()).toBe('fr');
    expect(t('statusBar.blast.warning', { files: 6, deleted: 12 })).toBe(
      '$(warning) VibeGuard : 6f / -12l',
    );
  });
});
