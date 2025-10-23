export interface CompressionResult {
  snippet: string;
  highlights: string[];
}

export interface CompressionOptions {
  minSentences?: number;
  maxSentences?: number;
  lambda?: number;
}

const SENTENCE_SPLIT_REGEX =
  /(?:(?<=[.!?])\s+)|(?:\n{2,})/g;

const TOKEN_REGEX = /[\p{L}\p{N}]+/gu;

const tokenize = (text: string): string[] =>
  (text
    .normalize('NFKC')
    .toLowerCase()
    .match(TOKEN_REGEX) ?? []);

const buildVector = (tokens: string[]): Map<string, number> => {
  const vector = new Map<string, number>();
  tokens.forEach((token) => {
    vector.set(token, (vector.get(token) ?? 0) + 1);
  });
  return vector;
};

const dotProduct = (a: Map<string, number>, b: Map<string, number>): number => {
  let sum = 0;
  a.forEach((value, key) => {
    const other = b.get(key);
    if (other) {
      sum += value * other;
    }
  });
  return sum;
};

const magnitude = (vector: Map<string, number>): number => {
  let sum = 0;
  vector.forEach((value) => {
    sum += value * value;
  });
  return Math.sqrt(sum);
};

const cosineSimilarity = (a: Map<string, number>, b: Map<string, number>): number => {
  const denom = magnitude(a) * magnitude(b);
  if (denom === 0) {
    return 0;
  }
  return dotProduct(a, b) / denom;
};

const splitSentences = (content: string): string[] =>
  content
    .split(SENTENCE_SPLIT_REGEX)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

export const compressContent = (
  content: string,
  query: string,
  options: CompressionOptions = {}
): CompressionResult => {
  const sentences = splitSentences(content);
  const maxSentences = options.maxSentences ?? 5;
  const minSentences = options.minSentences ?? 2;
  const lambda = options.lambda ?? 0.7;

  if (sentences.length === 0) {
    return { snippet: '', highlights: [] };
  }

  const queryTokens = tokenize(query);
  const queryVector = buildVector(queryTokens);

  const sentenceData = sentences.map((sentence, index) => {
    const tokens = tokenize(sentence);
    const vector = buildVector(tokens);
    return {
      index,
      sentence,
      tokens,
      vector,
      relevance: cosineSimilarity(vector, queryVector)
    };
  });

  const picked = new Set<number>();

  while (picked.size < Math.min(maxSentences, sentences.length)) {
    let bestIndex = -1;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (const candidate of sentenceData) {
      if (picked.has(candidate.index)) {
        continue;
      }

      const diversityPenalty =
        picked.size === 0
          ? 0
          : Math.max(
              ...Array.from(picked).map((selectedIndex) =>
                cosineSimilarity(candidate.vector, sentenceData[selectedIndex].vector)
              )
            );

      const score = lambda * candidate.relevance - (1 - lambda) * diversityPenalty;

      if (score > bestScore) {
        bestScore = score;
        bestIndex = candidate.index;
      }
    }

    if (bestIndex === -1) {
      break;
    }

    if (bestScore <= 0 && picked.size >= Math.max(1, minSentences)) {
      break;
    }

    picked.add(bestIndex);
    if (picked.size >= sentences.length) {
      break;
    }
  }

  if (picked.size < Math.min(minSentences, sentences.length)) {
    for (const candidate of sentenceData) {
      if (picked.size >= Math.min(minSentences, sentences.length)) {
        break;
      }
      picked.add(candidate.index);
    }
  }

  const orderedSentences = Array.from(picked)
    .sort((a, b) => a - b)
    .map((index) => sentenceData[index].sentence);

  const snippet = orderedSentences.join(' ');
  const highlights = [...new Set(queryTokens.filter((token) => snippet.includes(token)))];

  return { snippet, highlights };
};
