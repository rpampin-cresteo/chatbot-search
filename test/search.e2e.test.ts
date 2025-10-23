import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/server';
import { resetConfigCache } from '../src/lib/config';
import { getQueryEmbedding } from '../src/lib/azureOpenAI';
import { fetchHybridCandidates } from '../src/lib/azureSearch';
import { badRequest, providerError } from '../src/lib/errors';
import type { IndexCandidateDocument } from '../src/types';

vi.mock('../src/lib/azureOpenAI', () => ({
  getQueryEmbedding: vi.fn()
}));

vi.mock('../src/lib/azureSearch', () => ({
  fetchHybridCandidates: vi.fn(),
  resetSearchClient: vi.fn()
}));

const mockedEmbedding = vi.mocked(getQueryEmbedding);
const mockedSearch = vi.mocked(fetchHybridCandidates);

const setDefaultEnv = () => {
  process.env.AZURE_SEARCH_ENDPOINT = 'https://example.search.windows.net';
  process.env.AZURE_SEARCH_INDEX = 'docs';
  process.env.AZURE_SEARCH_API_KEY = 'search-key';
  process.env.AZURE_SEARCH_PROFILE = 'default-profile';
  process.env.AZURE_SEARCH_SEMANTIC_CONFIG = 'semantic-default';
  process.env.AZURE_SEARCH_VECTOR_FIELD = 'contentVector';
  process.env.AZURE_OPENAI_ENDPOINT = 'https://example.openai.azure.com';
  process.env.AZURE_OPENAI_API_KEY = 'openai-key';
  process.env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT = 'embedding-test';
  process.env.AZURE_OPENAI_EMBEDDING_DIM = '4';
  process.env.DEFAULT_TOPK = '6';
  process.env.PORT = '3999';
  process.env.DEFAULT_LANG = 'all';
  process.env.SEARCH_HYBRID_CANDIDATES = '5';
  process.env.SEARCH_FALLBACK_ONLY_BM25 = 'false';
  process.env.ENABLE_COMPRESSION = 'true';
  process.env.MAX_TOPK = '10';
  process.env.SEMANTIC_QUERY_LANG_DEFAULT = 'en-us';
  process.env.ENABLE_SEMANTIC_SEARCH = 'true';
};

const buildCandidates = (): IndexCandidateDocument[] => [
  {
    id: 'doc1',
    url: 'https://cresteo.com/doc1',
    title: 'Doc 1',
    section: 'Overview',
    content: 'Azure OpenAI embeddings and hybrid search strategies.',
    canonicalUrl: 'https://cresteo.com/doc1',
    searchScore: 1.2,
    rerankerScore: 0.7
  },
  {
    id: 'doc2',
    url: 'https://cresteo.com/doc2',
    title: 'Doc 2',
    section: 'Guide',
    content: 'Azure semantic ranker combined with BM25 improves relevance.',
    canonicalUrl: 'https://cresteo.com/doc2',
    searchScore: 1,
    rerankerScore: 0.92
  },
  {
    id: 'doc3',
    url: 'https://cresteo.com/doc1',
    title: 'Doc 3 duplicate',
    section: 'Overview',
    content: 'Duplicate content with higher vector score for tracing.',
    canonicalUrl: 'https://cresteo.com/doc1',
    searchScore: 0.95,
    rerankerScore: 0.4
  }
];

const buildEmbedding = () => ({
  embedding: [0.1, 0.2, 0.3, 0.4],
  tokenUsage: 12
});

const buildHybridResponse = (documents = buildCandidates(), semanticApplied = true) => ({
  documents,
  bm25Ranks: new Map(
    documents.map((doc, index) => [doc.id, index + 1])
  ),
  vectorRanks: new Map(
    documents
      .slice()
      .reverse()
      .map((doc, index) => [doc.id, index + 1])
  ),
  semanticApplied
});

const createApp = async (): Promise<FastifyInstance> => {
  resetConfigCache();
  const app = await createServer();
  return app;
};

describe('GET /search', () => {
  let app: FastifyInstance;
  let candidateDocs: IndexCandidateDocument[];

  beforeEach(async () => {
    setDefaultEnv();
    vi.resetAllMocks();
    candidateDocs = buildCandidates();
    mockedEmbedding.mockResolvedValue(buildEmbedding());
    mockedSearch.mockResolvedValue(buildHybridResponse(candidateDocs));
    app = await createApp();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('returns top results with reranked ordering and metadata', async () => {
    const response = await request(app.server)
      .get('/search')
      .query({ q: 'Hybrid retrieval in Azure', topK: '2', lang: 'es' })
      .expect(200);

    expect(response.body.results).toHaveLength(2);
    expect(response.body.meta.rerankerModel).toBe('azure_semantic');
    expect(response.body.meta.fallback).toBeNull();
    expect(response.body.elapsedMs).toHaveProperty('embed');
    expect(mockedEmbedding).toHaveBeenCalled();
    expect(response.body.results[0].score).toBeCloseTo(0.92, 2);
    expect(response.body.results[0].docId).toBe('doc2');
    const uniqueUrls = new Set(response.body.results.map((item: { url: string }) => item.url));
    expect(uniqueUrls.size).toBe(response.body.results.length);
    const filterArg = mockedSearch.mock.calls[0]?.[3];
    expect(filterArg).toBe("lang eq 'es'");
    const optionsArg = mockedSearch.mock.calls[0]?.[4];
    expect(optionsArg).toMatchObject({ semanticLocale: 'es-es' });
  });

  it('validates topK upper bound', async () => {
    const response = await request(app.server)
      .get('/search')
      .query({ q: 'testing', topK: '99' })
      .expect(400);

    expect(response.body.code).toBe('bad_request');
    expect(response.body.message ?? response.body.error).toMatch(/topK must be <= 10/);
  });

  it('propagates embedding dimension mismatch as 400', async () => {
    mockedEmbedding.mockRejectedValueOnce(badRequest('Embedding dimension mismatch: query=6, index=4'));

    const response = await request(app.server)
      .get('/search')
      .query({ q: 'dimension issues' })
      .expect(400);

    expect(response.body.code).toBe('bad_request');
    expect(response.body.message ?? response.body.error).toContain('Embedding dimension mismatch');
  });

  it('falls back when embeddings are unavailable', async () => {
    mockedEmbedding.mockRejectedValueOnce(providerError('azure_openai', 'Azure OpenAI outage'));

    const response = await request(app.server)
      .get('/search')
      .query({ q: 'Fallback to bm25', topK: '2' })
      .expect(200);

    expect(response.body.meta.fallback).toBe('embedding_unavailable');
    const [queryArg, embeddingArg, , filterArg] = mockedSearch.mock.calls[0];
    expect(queryArg).toBeDefined();
    expect(embeddingArg).toBeNull();
    expect(filterArg).toBeUndefined();
  });

  it('falls back to reciprocal rank fusion when semantic configuration is missing', async () => {
    await app.close();
    process.env.AZURE_SEARCH_SEMANTIC_CONFIG = '';
    resetConfigCache();
    mockedSearch.mockResolvedValue(buildHybridResponse(candidateDocs, false));
    app = await createApp();

    const response = await request(app.server)
      .get('/search')
      .query({ q: 'semantic fallback', topK: '2' })
      .expect(200);

    expect(response.body.meta.rerankerModel).toBeNull();
    expect(response.body.meta.fallback).toBe('semantic_unavailable');
    expect(response.body.results.length).toBeGreaterThan(0);
  });

  it('allows disabling semantic search via environment flag', async () => {
    await app.close();
    process.env.ENABLE_SEMANTIC_SEARCH = 'false';
    resetConfigCache();
    mockedSearch.mockResolvedValue(buildHybridResponse(candidateDocs, false));
    app = await createApp();

    const response = await request(app.server)
      .get('/search')
      .query({ q: 'semantic disabled', topK: '2' })
      .expect(200);

    expect(response.body.meta.rerankerModel).toBeNull();
    expect(response.body.meta.fallback).toBe('semantic_unavailable');
  });

  it('serves a local-only HTML test page', async () => {
    const response = await request(app.server).get('/local-test').expect(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.text).toContain('Local Search Test Page');
    expect(response.text).toContain('<form id="search-form">');
  });
});
