import { FastifyReply } from 'fastify';
import { ProtocolAdapter, type ProtocolConfig } from '../../services/protocol-adapter.js';
import { stripFieldRecursively } from '../../utils/request-logger.js';
import { normalizeOpenAIError } from '../../utils/http-error-normalizer.js';
import { upstreamFetch } from '../../utils/upstream-fetch.js';
import { createUpstreamDeadline } from '../../utils/upstream-deadline.js';
import { sanitizeCustomHeaders, filterForwardedHeaders } from '../../utils/header-sanitizer.js';
import { sanitizeUpstreamRequestId, UPSTREAM_REQUEST_ID_HEADER } from '../../utils/upstream-request-id.js';
import { getRetryAfterHeaders, type RetryAfterHeaders } from '../../utils/retry-after-headers.js';

export interface HttpResponse {
  statusCode: number;
  headers: Record<string, string | string[]>;
  /** Failed target's advice: only send it if this is the final response. */
  retryHeaders?: RetryAfterHeaders;
  body: any;
}

export interface ThinkingBlock {
  type: string;
  thinking: string;
  signature?: string;
}

export interface StreamTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  streamChunks: string[];
  tffbMs?: number;
  reasoningContent?: string;
  thinkingBlocks?: ThinkingBlock[];
  streamResumed?: boolean;
  /** A streaming terminal was forwarded, but the upstream operation failed. */
  streamFailed?: boolean;
  streamFailure?: { code?: string; message?: string; statusCode?: number };
  /** 上游续写请求创建次数（含 429 拒绝后的重试；初始请求不计）。仅采纳了
   * 续写段时上报，无论最终成功还是失败。 */
  streamResumeAttempts?: number;
  streamResumeChars?: number;
  /** 完整已交付文本，用于续传计费；streamChunks 可能被录制上限截断。 */
  deliveredOutputText?: string;
}

export interface RequestOptions {
  messages?: any[];
  options?: any;
  input?: string | string[] | any[];
  isEmbeddingsRequest?: boolean;
  isResponsesRequest?: boolean;
  isResponsesCompactRequest?: boolean;
  abortSignal?: AbortSignal;
}

const protocolAdapter = new ProtocolAdapter();
const DEFAULT_IMAGE_REQUEST_TIMEOUT_MS = 300_000;

function normalizeError(error: any): { statusCode: number; errorResponse: any } {
  const norm = normalizeOpenAIError(error);

  return {
    statusCode: norm.statusCode,
    errorResponse: {
      error: {
        message: norm.message,
        type: norm.errorType,
        param: null,
        code: norm.errorCode,
      },
    },
  };
}

/**
 * 提取上游 SDK 错误的原始 HTTP status 与 body，绕过 normalizeOpenAIError 的改写。
 * 用于模型后缀强制 reasoning_effort 场景下的错误原样透传。
 */
function extractRawUpstreamError(error: any): { statusCode: number; errorResponse: any } {
  const statusCode = typeof error?.status === 'number'
    ? error.status
    : typeof error?.statusCode === 'number'
      ? error.statusCode
      : 500;

  const rawBody = error?.error ?? error?.errorResponse ?? null;
  const errorResponse = rawBody && typeof rawBody === 'object'
    ? rawBody
    : {
        error: {
          message: error?.message || 'Upstream request failed',
          type: 'api_error',
          param: null,
          code: 'upstream_error',
        },
      };

  return { statusCode, errorResponse };
}

function normalizeResponsesError(error: any): { statusCode: number; errorResponse: any } {
  const raw = error?.error?.error ?? error?.error;
  if (typeof error?.status === 'number' && raw && typeof raw === 'object' && typeof raw.message === 'string') {
    return { statusCode: error.status, errorResponse: { error: raw } };
  }
  return normalizeError(error);
}

export async function makeHttpRequest(
  config: ProtocolConfig,
  messages: any[],
  options: any,
  isEmbeddingsRequest: boolean = false,
  input?: string | string[],
  isResponsesRequest: boolean = false,
  abortSignal?: AbortSignal,
  isResponsesCompactRequest: boolean = false
): Promise<HttpResponse> {
  try {
    let response: any;

    if (isEmbeddingsRequest) {
      response = await protocolAdapter.createEmbedding(config, input || [], options, abortSignal);
    } else if (isResponsesCompactRequest) {
      response = await protocolAdapter.compactResponse(config, input || [], options, abortSignal);
    } else if (isResponsesRequest) {
      response = await protocolAdapter.createResponse(config, input, options, abortSignal);
    } else {
      response = await protocolAdapter.chatCompletion(config, messages, options, abortSignal);
    }

    // Responses objects (including compact responses) may legitimately contain
    // instructions at any depth. Keep the legacy sanitization for other APIs.
    if (!isResponsesRequest && !isResponsesCompactRequest) {
      try {
        stripFieldRecursively(response, 'instructions');
      } catch (_e) {
        // Ignore strip errors
      }
    }

    const headers: Record<string, string | string[]> = { 'content-type': 'application/json' };
    if (isResponsesRequest && !isResponsesCompactRequest) {
      const requestId = sanitizeUpstreamRequestId(response?._request_id);
      if (requestId) headers[UPSTREAM_REQUEST_ID_HEADER] = requestId;
    }
    return { statusCode: 200, headers, body: response };
  } catch (error: any) {
    const { statusCode, errorResponse } = isResponsesRequest
      ? normalizeResponsesError(error)
      : (options as any)?.__skipErrorNormalization
        ? extractRawUpstreamError(error)
        : normalizeError(error);

    return {
      statusCode,
      headers: { 'content-type': 'application/json' },
      retryHeaders: isResponsesRequest ? getRetryAfterHeaders(error?.headers) : undefined,
      body: errorResponse
    };
  }
}

/**
 * Build an OpenAI-compatible upstream URL, de-duplicating /v1 when both baseUrl and path contain it.
 */
export function buildOpenAICompatibleUrl(baseUrl: string | undefined, path: string): string {
  const trimmedBase = (baseUrl || '').replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  if (!trimmedBase) {
    return normalizedPath;
  }

  const baseEndsWithV1 = /\/v1$/i.test(trimmedBase);
  const pathStartsWithV1 = normalizedPath.toLowerCase().startsWith('/v1/');

  if (baseEndsWithV1 && pathStartsWithV1) {
    return `${trimmedBase}${normalizedPath.slice(3)}`;
  }

  return `${trimmedBase}${normalizedPath}`;
}

export async function makeImageGenerationProxyRequest(
  config: ProtocolConfig,
  path: string,
  body: any,
  forwardedHeaders: Record<string, string>,
  abortSignal?: AbortSignal
): Promise<HttpResponse> {
  const url = buildOpenAICompatibleUrl(config.baseUrl, path);

  const headers: Record<string, string> = {
    'Authorization': `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
  };

  const modelAttributeHeaders = sanitizeCustomHeaders(config.modelAttributes?.headers);
  if (modelAttributeHeaders) {
    Object.assign(headers, modelAttributeHeaders);
  }

  const filteredForwarded = filterForwardedHeaders(config.modelAttributes?.headers, forwardedHeaders);
  if (filteredForwarded) {
    Object.assign(headers, filteredForwarded);
  }

  const configuredTimeout = config.modelAttributes?.timeout;
  const deadline = createUpstreamDeadline(
    abortSignal,
    typeof configuredTimeout === 'number' && Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? configuredTimeout
      : DEFAULT_IMAGE_REQUEST_TIMEOUT_MS
  );

  try {
    const response = await upstreamFetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: deadline.signal,
    });

    const responseBody = await response.text();
    const responseHeaders: Record<string, string | string[]> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    let parsedBody: any;
    const contentType = String(responseHeaders['content-type'] || '').toLowerCase();
    if (contentType.includes('application/json') && responseBody) {
      try {
        parsedBody = JSON.parse(responseBody);
      } catch {
        parsedBody = responseBody;
      }
    } else {
      parsedBody = responseBody;
    }

    return {
      statusCode: response.status,
      headers: responseHeaders,
      body: parsedBody,
    };
  } catch (error: any) {
    if (deadline.timedOut) {
      return {
        statusCode: 504,
        headers: { 'content-type': 'application/json' },
        body: {
          error: {
            message: 'Upstream image request timed out',
            type: 'api_error',
            param: null,
            code: 'upstream_timeout',
          },
        },
      };
    }

    if (error.name === 'AbortError') {
      throw error;
    }

    const norm = normalizeOpenAIError(error);
    return {
      statusCode: norm.statusCode,
      headers: { 'content-type': 'application/json' },
      body: {
        error: {
          message: norm.message,
          type: norm.errorType,
          param: null,
          code: norm.errorCode,
        },
      },
    };
  } finally {
    deadline.dispose();
  }
}

export async function makeStreamHttpRequest(
  config: ProtocolConfig,
  messages: any[],
  options: any,
  reply: FastifyReply,
  input?: string | any[],
  isResponsesRequest: boolean = false,
  abortSignal?: AbortSignal
): Promise<StreamTokenUsage> {
  try {
    if (isResponsesRequest) {
      return await protocolAdapter.streamResponse(config, input, options, reply, abortSignal);
    }
    return await protocolAdapter.streamChatCompletion(config, messages, options, reply, abortSignal);
  } catch (error: any) {
    const { statusCode, errorResponse } = isResponsesRequest
      ? normalizeResponsesError(error)
      : (options as any)?.__skipErrorNormalization
        ? extractRawUpstreamError(error)
        : normalizeError(error);
    // 不直接向客户端写入错误，交由上层决定是否重试或返回
    throw Object.assign(new Error(errorResponse?.error?.message || 'Stream request failed'), {
      statusCode,
      errorResponse,
      retryHeaders: isResponsesRequest ? getRetryAfterHeaders(error?.headers) : undefined,
    });
  }
}
