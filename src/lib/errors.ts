export interface AppErrorOptions {
  code: string;
  message: string;
  statusCode: number;
  details?: unknown;
}

export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(options: AppErrorOptions) {
    super(options.message);
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.details = options.details;
    this.name = 'AppError';
  }
}

export const isAppError = (error: unknown): error is AppError =>
  error instanceof AppError;

export const badRequest = (message: string, details?: unknown): AppError =>
  new AppError({
    code: 'bad_request',
    message,
    statusCode: 400,
    details
  });

export const providerError = (
  provider: 'azure_search' | 'azure_openai',
  message: string,
  details?: unknown
): AppError =>
  new AppError({
    code: `${provider}_error`,
    message,
    statusCode: 502,
    details
  });

export const internalError = (message: string, details?: unknown): AppError =>
  new AppError({
    code: 'internal_error',
    message,
    statusCode: 500,
    details
  });
