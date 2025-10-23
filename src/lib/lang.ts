import { SupportedLang } from '../types';

const SUPPORTED: SupportedLang[] = ['es', 'en', 'all'];

export const normalizeQuery = (query: string): string =>
  query
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

export const resolveLanguage = (
  lang: string | undefined,
  defaultLang: SupportedLang
): SupportedLang => {
  if (lang && (SUPPORTED as string[]).includes(lang)) {
    return lang as SupportedLang;
  }
  return defaultLang;
};

export const buildLangFilter = (lang: SupportedLang): string | undefined => {
  if (lang === 'all') {
    return undefined;
  }
  return `lang eq '${lang}'`;
};

export const resolveSemanticLocale = (
  lang: SupportedLang,
  fallback: string
): string => {
  if (lang === 'es') {
    return 'es-es';
  }
  if (lang === 'en') {
    return 'en-us';
  }
  return fallback;
};
