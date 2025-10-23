# Search Service

Hybrid retrieval API built with Fastify and TypeScript. It orchestrates Azure OpenAI query embeddings, Azure AI Search hybrid retrieval (BM25 + vector) with the built-in Semantic Ranker, and extractive snippet compression to return precise, well-attributed answers alongside observability data and robust fallbacks.

## Features

- `GET /search?q=...&lang=(es|en|all)&topK=6` endpoint with strict query validation.
- Azure OpenAI embeddings with runtime dimension verification against the configured index.
- Azure AI Search hybrid retrieval (`searchText` + vector queries) and Semantic Ranker reranking when a semantic configuration is supplied.
- Reciprocal rank fusion fallback when semantic reranking is disabled or unavailable.
- Extractive compression (MMR) that selects 2–5 complete sentences per document.
- Structured logging (durations, fallbacks, payload size, approximate tokens) using Pino.

## Getting Started

```bash
pnpm install # or npm install / yarn install
cp .env.example .env
```

Fill `.env` with valid credentials and service settings.

### Development

```bash
npm run dev
```

### Build & Start

```bash
npm run build
npm start
```

### Tests & Lint

```bash
npm test
npm run lint
```

## Environment Variables

See `.env.example` for the authoritative list. Key entries:

- Azure AI Search: `AZURE_SEARCH_ENDPOINT`, `AZURE_SEARCH_INDEX`, `AZURE_SEARCH_API_KEY`, `AZURE_SEARCH_PROFILE`, `AZURE_SEARCH_SEMANTIC_CONFIG`.
- Azure OpenAI embeddings: `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_EMBEDDING_DEPLOYMENT`, `AZURE_OPENAI_EMBEDDING_DIM`.
- App tuning: `DEFAULT_LANG`, `DEFAULT_TOPK`, `SEARCH_HYBRID_CANDIDATES`, `ENABLE_COMPRESSION`, `MAX_TOPK`, `SEMANTIC_QUERY_LANG_DEFAULT`.

The service returns `400` if the embedding vector dimension differs from `AZURE_OPENAI_EMBEDDING_DIM`.

## Request Example

```bash
curl "http://localhost:3001/search?q=.NET%208%20microservices&lang=es&topK=6"
```

Response fields:

- `results[]`: ordered fragments with `title`, `url`, `section`, `snippet`, `score`, `docId`, optional `highlights` & `source`.
- `elapsedMs`: stage timings (`embed`, `hybrid`, `compress`, `total`; `rerank` is included when an explicit stage exists).
- `meta`: candidate count, reranker model (`"azure_semantic"` when Semantic Ranker runs), compression flag, fallback reason, approximate token usage.

## Fallbacks

- Embedding failure → BM25-only retrieval, still benefiting from Semantic Ranker when available (`meta.fallback="embedding_unavailable"`).
- Missing semantic configuration → Reciprocal rank fusion of BM25 + vector scores (`meta.fallback="semantic_unavailable"`).
- `SEARCH_FALLBACK_ONLY_BM25=true` → BM25-only retrieval regardless of embeddings (`meta.fallback="bm25_only"`).

Structured logs capture fallbacks, payload metrics, and per-stage timings for p95 dashboards.

## Testing Strategy

Tests (`vitest` + `supertest`) cover:

- Happy-path semantic reranked responses with language filtering and deduplication.
- `topK` validation and embedding dimension mismatch handling.
- Fallbacks when embeddings are unavailable or semantic reranking is disabled.

Mocks (no external HTTP required) keep the suite fast and deterministic.
