export type SupportedLang = 'es' | 'en' | 'all';

export interface SearchQueryParams {
  q: string;
  lang?: SupportedLang;
  topK?: number;
}

export interface SearchStageDurations {
  total: number;
  embed?: number;
  hybrid?: number;
  rerank?: number;
  compress?: number;
}

export type FallbackReason = 'semantic_unavailable' | 'embedding_unavailable' | 'bm25_only';

export interface SearchResultItem {
  title: string;
  url: string | null;
  section: string | null;
  snippet: string;
  score: number;
  docId: string;
  source?: string | null;
  highlights?: string[];
}

export interface SearchResponseBody {
  query: string;
  lang: SupportedLang;
  elapsedMs: SearchStageDurations;
  results: SearchResultItem[];
  meta: {
    candidates: number;
    rerankerModel: string | null;
    compression: boolean;
    fallback: FallbackReason | null;
    tokensApprox?: number;
  };
}

export interface IndexCandidateDocument {
  id: string;
  url?: string;
  title?: string;
  section?: string;
  content: string;
  lang?: string;
  source?: string;
  canonicalUrl?: string;
  searchScore?: number;
  rerankerScore?: number;
  captions?: string[];
}

export interface HybridCandidateSet {
  documents: IndexCandidateDocument[];
  bm25Ranks: Map<string, number>;
  vectorRanks: Map<string, number>;
  semanticApplied: boolean;
}
