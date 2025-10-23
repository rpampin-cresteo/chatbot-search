import {
  AzureKeyCredential,
  SearchClient,
  type SearchIterator,
  type SearchOptions,
  type SearchResult
} from '@azure/search-documents';
import { AppConfig } from './config';
import { HybridCandidateSet, IndexCandidateDocument } from '../types';
import { isAppError, providerError } from './errors';
import { logger } from './logging';

interface SearchDocumentModel {
  id: string;
  url?: string;
  title?: string;
  section?: string;
  content?: string;
  lang?: string;
  source?: string;
  canonicalUrl?: string;
  contentVector?: number[];
}

let searchClient: SearchClient<SearchDocumentModel> | null = null;

const ensureSearchClient = (config: AppConfig) => {
  if (!searchClient) {
    searchClient = new SearchClient<SearchDocumentModel>(
      config.azureSearch.endpoint,
      config.azureSearch.index,
      new AzureKeyCredential(config.azureSearch.apiKey)
    );
  }
  return searchClient;
};

const toCandidate = (result: SearchResult<SearchDocumentModel>): IndexCandidateDocument | null => {
  if (!result) {
    return null;
  }
  const document = result.document as SearchDocumentModel | undefined;
  if (!document?.id) {
    return null;
  }

  return {
    id: document.id,
    url: document.url,
    title: document.title,
    section: document.section,
    content: document.content ?? '',
    lang: document.lang,
    source: document.source,
    canonicalUrl: document.canonicalUrl,
    searchScore: (result as { score?: number }).score,
    rerankerScore:
      (result as { rerankerScore?: number }).rerankerScore ??
      (result as { ['@search.rerankerScore']?: number })['@search.rerankerScore'],
    captions: (result as { captions?: string[] }).captions
  };
};

const collectResults = async (
  iterator: SearchIterator<SearchDocumentModel>,
  limit: number
): Promise<SearchResult<SearchDocumentModel>[]> => {
  const collected: SearchResult<SearchDocumentModel>[] = [];

  for await (const result of iterator) {
    if (!result) {
      continue;
    }
    collected.push(result as SearchResult<SearchDocumentModel>);
    if (collected.length >= limit) {
      break;
    }
  }

  return collected;
};

const isSemanticUnavailableError = (error: unknown): boolean => {
  const message =
    typeof (error as { message?: unknown })?.message === 'string'
      ? ((error as { message: string }).message ?? '')
      : '';
  return message.includes('Semantic search is not enabled');
};

const isUnknownVectorFieldError = (error: unknown): boolean => {
  const message =
    typeof (error as { message?: unknown })?.message === 'string'
      ? ((error as { message: string }).message ?? '')
      : '';
  return message.includes("Unknown field") && message.includes('vector field');
};

export const fetchHybridCandidates = async (
  query: string,
  embedding: number[] | null,
  config: AppConfig,
  filter: string | undefined,
  options?: { semanticLocale?: string }
): Promise<HybridCandidateSet> => {
  const client = ensureSearchClient(config);
  const top = config.azureSearch.candidates;

  try {
    const semanticConfigured =
      config.azureSearch.enableSemanticSearch && Boolean(config.azureSearch.semanticConfig);
    let semanticApplied = semanticConfigured;

    const searchOptionsBase: Record<string, unknown> = {
      filter,
      top
    };

    if (semanticApplied) {
      Object.assign(searchOptionsBase, {
        queryType: 'semantic',
        queryLanguage: options?.semanticLocale ?? config.flags.semanticQueryLanguageDefault,
        semanticSearchOptions: {
          configurationName: config.azureSearch.semanticConfig,
          queryCaption: 'extractive',
          queryAnswer: 'extractive'
        }
      });
    }

    const searchOptions = searchOptionsBase as SearchOptions<SearchDocumentModel>;

    const runSearch = async (searchQuery: string, opts: SearchOptions<SearchDocumentModel>) => {
      const { results } = await client.search(searchQuery, opts);
      return collectResults(results, top);
    };

    let bm25Results: SearchResult<SearchDocumentModel>[];

    try {
      bm25Results = await runSearch(query, searchOptions);
    } catch (error) {
      if (semanticApplied && isSemanticUnavailableError(error)) {
        semanticApplied = false;
        const fallbackOptions = { filter, top } as SearchOptions<SearchDocumentModel>;
        bm25Results = await runSearch(query, fallbackOptions);
      } else {
        throw error;
      }
    }

    const bm25Ranks = new Map<string, number>();
    const vectorRanks = new Map<string, number>();
    const orderedDocs: IndexCandidateDocument[] = [];
    const docIndex = new Map<string, IndexCandidateDocument>();

    bm25Results.forEach((result, index) => {
      const candidate = toCandidate(result);
      if (!candidate) {
        return;
      }
      if (!docIndex.has(candidate.id)) {
        docIndex.set(candidate.id, candidate);
        orderedDocs.push(candidate);
      }
      bm25Ranks.set(candidate.id, index + 1);
    });

    if (embedding && !config.azureSearch.fallbackOnlyBm25) {
      try {
        const vectorOptionsBase: Record<string, unknown> = {
          filter,
          top,
          vectorSearchOptions: {
            queries: [
              {
                kind: 'vector',
                vector: embedding,
                fields: [config.azureSearch.vectorField],
                kNearestNeighborsCount: top,
                profileName: config.azureSearch.profile
              }
            ],
            filterMode: 'preFilter'
          }
        };

        if (semanticApplied && config.azureSearch.semanticConfig) {
          Object.assign(vectorOptionsBase, {
            semanticSearchOptions: {
              configurationName: config.azureSearch.semanticConfig
            }
          });
        }

        const vectorOptions = vectorOptionsBase as SearchOptions<SearchDocumentModel>;

        const { results: vectorIterator } = await client.search('', vectorOptions);

        const vectorResults = await collectResults(vectorIterator, top);

        vectorResults.forEach((result, index) => {
          const candidate = toCandidate(result);
          if (!candidate) {
            return;
          }
          if (!docIndex.has(candidate.id)) {
            docIndex.set(candidate.id, candidate);
            orderedDocs.push(candidate);
          }
          vectorRanks.set(candidate.id, index + 1);
        });
      } catch (error) {
        if (isUnknownVectorFieldError(error)) {
          logger.warn(
            {
              err: error,
              vectorField: config.azureSearch.vectorField
            },
            'Azure Search vector field unavailable, continuing with BM25 only'
          );
        } else {
          throw error;
        }
      }
    }

    const limitedDocs =
      orderedDocs.length > top ? orderedDocs.slice(0, top) : orderedDocs.slice(0, orderedDocs.length);

    return {
      documents: limitedDocs,
      bm25Ranks,
      vectorRanks,
      semanticApplied
    };
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    throw providerError('azure_search', (error as Error).message, error);
  }
};

export const resetSearchClient = () => {
  searchClient = null;
};
