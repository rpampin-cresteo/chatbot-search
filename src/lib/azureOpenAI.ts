import { fetch } from 'undici';
import { AppConfig } from './config';
import { badRequest, isAppError, providerError } from './errors';

interface EmbeddingApiResponse {
  data?: Array<{ embedding: number[] }>;
  usage?: { total_tokens?: number };
  error?: { message?: string };
}

export interface QueryEmbedding {
  embedding: number[];
  tokenUsage?: number;
}

const apiVersion = '2023-05-15';

export const getQueryEmbedding = async (
  query: string,
  config: AppConfig
): Promise<QueryEmbedding> => {
  const url = new URL(
    `/openai/deployments/${config.azureOpenAI.deployment}/embeddings`,
    config.azureOpenAI.endpoint
  );
  url.searchParams.set('api-version', apiVersion);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'api-key': config.azureOpenAI.apiKey,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ input: query })
    });

    if (!response.ok) {
      const errorPayload = (await response.json().catch(() => ({}))) as EmbeddingApiResponse;
      throw providerError(
        'azure_openai',
        errorPayload.error?.message || `Azure OpenAI embeddings request failed with ${response.status}`
      );
    }

    const payload = (await response.json()) as EmbeddingApiResponse;
    const embedding = payload.data?.[0]?.embedding;

    if (!embedding || !Array.isArray(embedding)) {
      throw providerError('azure_openai', 'Missing embedding vector in Azure OpenAI response');
    }

    if (embedding.length !== config.azureOpenAI.dimension) {
      throw badRequest(
        `Embedding dimension mismatch: query=${embedding.length}, index=${config.azureOpenAI.dimension}`
      );
    }

    return {
      embedding,
      tokenUsage: payload.usage?.total_tokens
    };
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    throw providerError('azure_openai', (error as Error).message, error);
  }
};
