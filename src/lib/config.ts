import { SupportedLang } from '../types';

export interface AppConfig {
  port: number;
  defaults: {
    lang: SupportedLang;
    topK: number;
    maxTopK: number;
  };
  azureSearch: {
    endpoint: string;
    index: string;
    apiKey: string;
    profile?: string;
    semanticConfig?: string;
    candidates: number;
    fallbackOnlyBm25: boolean;
    enableSemanticSearch: boolean;
    vectorField: string;
  };
  azureOpenAI: {
    endpoint: string;
    apiKey: string;
    deployment: string;
    dimension: number;
  };
  flags: {
    enableCompression: boolean;
    semanticQueryLanguageDefault: string;
  };
}

let cached: AppConfig | null = null;

const toSupportedLang = (value: string | undefined): SupportedLang => {
  if (value === 'es' || value === 'en') {
    return value;
  }
  return 'all';
};

const toBoolean = (value: string | undefined, fallback: boolean) => {
  if (value === undefined) {
    return fallback;
  }
  return value.toLowerCase() === 'true';
};

const toNumber = (value: string | undefined, fallback: number) => {
  const parsed = value ? Number.parseInt(value, 10) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
};

const getRequired = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
};

export const loadConfig = (): AppConfig => {
  if (cached) {
    return cached;
  }

  const defaultsTopK = toNumber(process.env.DEFAULT_TOPK, 6);
  const maxTopK = toNumber(process.env.MAX_TOPK, 10);

  const config: AppConfig = {
    port: toNumber(process.env.PORT, 3001),
    defaults: {
      lang: toSupportedLang(process.env.DEFAULT_LANG),
      topK: defaultsTopK,
      maxTopK
    },
    azureSearch: {
      endpoint: getRequired('AZURE_SEARCH_ENDPOINT'),
      index: getRequired('AZURE_SEARCH_INDEX'),
      apiKey: getRequired('AZURE_SEARCH_API_KEY'),
      profile: process.env.AZURE_SEARCH_PROFILE || undefined,
      semanticConfig: process.env.AZURE_SEARCH_SEMANTIC_CONFIG || undefined,
      candidates: toNumber(process.env.SEARCH_HYBRID_CANDIDATES, 50),
      fallbackOnlyBm25: toBoolean(process.env.SEARCH_FALLBACK_ONLY_BM25, false),
      enableSemanticSearch: toBoolean(process.env.ENABLE_SEMANTIC_SEARCH, true),
      vectorField: process.env.AZURE_SEARCH_VECTOR_FIELD || 'contentVector'
    },
    azureOpenAI: {
      endpoint: getRequired('AZURE_OPENAI_ENDPOINT'),
      apiKey: getRequired('AZURE_OPENAI_API_KEY'),
      deployment: getRequired('AZURE_OPENAI_EMBEDDING_DEPLOYMENT'),
      dimension: toNumber(process.env.AZURE_OPENAI_EMBEDDING_DIM, 0)
    },
    flags: {
      enableCompression: toBoolean(process.env.ENABLE_COMPRESSION, true),
      semanticQueryLanguageDefault:
        process.env.SEMANTIC_QUERY_LANG_DEFAULT ?? 'en-us'
    }
  };

  if (config.azureOpenAI.dimension <= 0) {
    throw new Error('AZURE_OPENAI_EMBEDDING_DIM must be a positive integer');
  }

  cached = config;
  return config;
};

export const resetConfigCache = () => {
  cached = null;
};
