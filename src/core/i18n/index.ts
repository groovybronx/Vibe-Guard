import { enMessages, type MessageKey, type Messages } from './en';

export { enMessages };
export type { MessageKey, Messages };

/**
 * Formats an English message key with optional `{param}` substitutions.
 */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  let template: string = enMessages[key];
  if (!params) {
    return template;
  }
  for (const [paramKey, paramValue] of Object.entries(params)) {
    template = template.replaceAll(`{${paramKey}}`, String(paramValue));
  }
  return template;
}
