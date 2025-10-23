import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { loadConfig, type AppConfig } from '../lib/config';
import {
  normalizeQuery,
  resolveLanguage,
  buildLangFilter,
  resolveSemanticLocale
} from '../lib/lang';
import { badRequest, isAppError } from '../lib/errors';
import { logger, startTimer } from '../lib/logging';
import { getQueryEmbedding } from '../lib/azureOpenAI';
import { fetchHybridCandidates } from '../lib/azureSearch';
import { compressContent } from '../lib/compress';
import {
  FallbackReason,
  IndexCandidateDocument,
  SearchQueryParams,
  SearchResponseBody,
  SearchResultItem
} from '../types';

interface SearchRouteOptions {
  config?: AppConfig;
}

interface RankedDocument {
  doc: IndexCandidateDocument;
  score: number;
}

const RRF_CONSTANT = 60;

const applyReciprocalRankFusion = (
  documents: RankedDocument[],
  bm25Ranks: Map<string, number>,
  vectorRanks: Map<string, number>
): RankedDocument[] => {
  if (documents.length === 0) {
    return [];
  }

  const scored = documents.map(({ doc }) => {
    const bm25Rank = bm25Ranks.get(doc.id);
    const vectorRank = vectorRanks.get(doc.id);

    let score = 0;
    if (bm25Rank) {
      score += 1 / (RRF_CONSTANT + bm25Rank);
    }
    if (vectorRank) {
      score += 1 / (RRF_CONSTANT + vectorRank);
    }

    if (score === 0) {
      score = 1 / (RRF_CONSTANT + documents.length + 1);
    }

    return { doc, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const maxScore = scored[0]?.score ?? 1;

  return scored.map((item) => ({
    doc: item.doc,
    score: item.score / maxScore
  }));
};

const deduplicateByCanonical = (items: RankedDocument[]): RankedDocument[] => {
  const deduped: RankedDocument[] = [];
  const indexByKey = new Map<string, number>();

  items.forEach((item) => {
    const key = item.doc.canonicalUrl ?? `${item.doc.url ?? ''}|${item.doc.section ?? ''}`;
    const existingIndex = indexByKey.get(key);

    if (existingIndex === undefined) {
      indexByKey.set(key, deduped.length);
      deduped.push(item);
      return;
    }

    if (item.score > deduped[existingIndex].score) {
      deduped[existingIndex] = item;
    }
  });

  return deduped;
};

const buildSearchResponseItem = (
  ranked: RankedDocument,
  normalizedQuery: string,
  enableCompression: boolean
): SearchResultItem => {
  const content = ranked.doc.content;
  let snippet = content;
  let highlights: string[] = [];

  if (enableCompression) {
    const compressed = compressContent(content, normalizedQuery);
    snippet = compressed.snippet || content.slice(0, 400);
    highlights = compressed.highlights;
  } else {
    snippet = content.slice(0, 400);
    highlights = [];
  }

  if (snippet.length < content.length) {
    snippet = snippet.trimEnd();
    if (!snippet.endsWith('...')) {
      snippet = `${snippet}...`;
    }
  }

  return {
    title: ranked.doc.title ?? ranked.doc.section ?? 'Untitled',
    url: ranked.doc.url ?? null,
    section: ranked.doc.section ?? null,
    snippet,
    score: Number(ranked.score.toFixed(4)),
    docId: ranked.doc.id,
    source: ranked.doc.source ?? null,
    highlights: highlights.length > 0 ? highlights : undefined
  };
};

const computeFallback = (
  embeddingFailed: boolean,
  semanticUsed: boolean,
  bm25Only: boolean
): FallbackReason | null => {
  if (embeddingFailed) {
    return 'embedding_unavailable';
  }
  if (!semanticUsed) {
    return 'semantic_unavailable';
  }
  if (bm25Only) {
    return 'bm25_only';
  }
  return null;
};

const parseTopK = (value: unknown, config: AppConfig) => {
  if (value === undefined || value === null || value === '') {
    return config.defaults.topK;
  }

  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw badRequest(`Invalid topK value: ${value}`);
  }

  if (parsed > config.defaults.maxTopK) {
    throw badRequest(`topK must be <= ${config.defaults.maxTopK}`);
  }

  return parsed;
};

const searchRoutes: FastifyPluginAsync<SearchRouteOptions> = async (
  fastify: FastifyInstance,
  options
) => {
  const config = options.config ?? loadConfig();

  fastify.get<{
    Querystring: Partial<Record<keyof SearchQueryParams, string>>;
  }>('/search', async (request) => {
    const totalTimer = startTimer();
    const durations: SearchResponseBody['elapsedMs'] = { total: 0 };

    const rawQuery = request.query.q;
    if (!rawQuery) {
      throw badRequest("Missing 'q' query param");
    }

    const normalizedDisplay = rawQuery.trim().replace(/\s+/g, ' ');
    const normalizedQuery = normalizeQuery(normalizedDisplay);
    const topK = parseTopK(request.query.topK, config);
    const lang = resolveLanguage(request.query.lang, config.defaults.lang);
    const filter = buildLangFilter(lang);

    const embeddingTimer = startTimer();
    let embedding: number[] | null = null;
    let embeddingFailed = false;
    let embeddingTokenUsage: number | undefined;

    try {
      const { embedding: vector, tokenUsage } = await getQueryEmbedding(normalizedQuery, config);
      embedding = vector;
      embeddingTokenUsage = tokenUsage;
      durations.embed = embeddingTimer();
    } catch (error) {
      durations.embed = embeddingTimer();
      if (isAppError(error) && error.statusCode === 400) {
        throw error;
      }

      embeddingFailed = true;
      logger.warn(
        {
          err: error,
          stage: 'embedding'
        },
        'Azure OpenAI embeddings unavailable, continuing with fallback'
      );
    }

    const hybridTimer = startTimer();
    const semanticLocale = resolveSemanticLocale(lang, config.flags.semanticQueryLanguageDefault);
    const hybridResults = await fetchHybridCandidates(normalizedQuery, embedding, config, filter, {
      semanticLocale
    });
    durations.hybrid = hybridTimer();

    const candidates = hybridResults.documents;
    const candidateCount = candidates.length;

    if (candidateCount === 0) {
      const emptyResponse: SearchResponseBody = {
        query: normalizedDisplay,
        lang,
        elapsedMs: { ...durations, total: totalTimer() },
        results: [],
        meta: {
          candidates: 0,
          rerankerModel: null,
          compression: config.flags.enableCompression,
          fallback: computeFallback(embeddingFailed, hybridResults.semanticApplied, config.azureSearch.fallbackOnlyBm25),
          tokensApprox: embeddingTokenUsage
        }
      };
      return emptyResponse;
    }

    const semanticUsed = hybridResults.semanticApplied;
    let rankedDocuments: RankedDocument[] = candidates.map((doc, index) => ({
      doc,
      score: doc.rerankerScore ?? doc.searchScore ?? 1 / (index + 1)
    }));

    if (!semanticUsed) {
      const fusionBase = candidates.map((doc) => ({ doc, score: doc.searchScore ?? 0 }));
      rankedDocuments = applyReciprocalRankFusion(fusionBase, hybridResults.bm25Ranks, hybridResults.vectorRanks);
    } else {
      rankedDocuments.sort((a, b) => b.score - a.score);
    }

    const deduped = deduplicateByCanonical(rankedDocuments).slice(0, topK);

    const compressionTimer = config.flags.enableCompression ? startTimer() : null;
    const results = deduped.map((ranked) =>
      buildSearchResponseItem(ranked, normalizedQuery, config.flags.enableCompression)
    );
    durations.compress = compressionTimer ? compressionTimer() : undefined;

    durations.total = totalTimer();

    const tokensApprox =
      embeddingTokenUsage ??
      Math.ceil(
        (normalizedQuery.length +
          candidates.reduce((sum, doc) => sum + doc.content.length, 0)) /
          4
      );

    const response: SearchResponseBody = {
      query: normalizedDisplay,
      lang,
      elapsedMs: durations,
      results,
      meta: {
        candidates: candidateCount,
        rerankerModel: semanticUsed ? 'azure_semantic' : null,
        compression: config.flags.enableCompression,
        fallback: computeFallback(embeddingFailed, semanticUsed, config.azureSearch.fallbackOnlyBm25),
        tokensApprox
      }
    };

    const payloadBytes = Buffer.byteLength(JSON.stringify(results));

    logger.info(
      {
        event: 'search',
        queryLength: normalizedDisplay.length,
        lang,
        topK,
        durations,
        candidates: candidateCount,
        fallback: response.meta.fallback,
        tokensApprox,
        bm25Only: config.azureSearch.fallbackOnlyBm25,
        payloadBytes
      },
      'Search pipeline completed'
    );

    return response;
  });
};

export default searchRoutes;
