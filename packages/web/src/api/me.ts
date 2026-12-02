import request from '@/utils/request'
import type { VirtualKey } from '@/types'
import type { ApiRequest, ApiRequestQueryParams, ApiRequestSession } from '@/api/api-request'

/**
 * 普通用户自助接口（/api/me/*）。
 *
 *   GET /me/stats?includeUsage=true -> MyStats
 *   GET /me/virtual-keys         -> { virtualKeys: MyVirtualKey[] }
 *   GET /me/quota-balances       -> { balances: MyQuotaBalance[] }
 *   GET /me/api-requests         -> { data: MyApiRequest[], total, page, pageSize, totalPages }
 *   GET /me/api-requests/:id     -> MyApiRequestDetail
 *   GET /me/api-requests/:id/context -> MyApiRequestContext（只在自己打开单条时按 id 下发）
 *   GET /me/api-requests/:id/session  -> ApiRequestSession（与管理端同形，只含个人密钥的记录）
 *
 * 类型即契约：这里只声明服务端愿意下发的字段，视图拿不到白名单以外的列
 * （UA / provider / 错误原文），管理端明细请走 api-request.ts。
 * 请求/响应体、来源 IP 与会话 id 不进列表，只经 context 接口单独下发。
 */

/** 自助视角支持的过滤项（比 admin 接口窄：没有 provider/ip/sessionId 等运维维度） */
export type MyApiRequestQueryParams = Pick<
  ApiRequestQueryParams,
  'page' | 'pageSize' | 'startTime' | 'endTime' | 'status' | 'virtualKeyId' | 'model'
>

/** 列表与详情共用的字段白名单；metrics 只含数值指标。 */
export type MyApiRequest = Pick<
  ApiRequest,
  | 'id'
  | 'virtual_key_id'
  | 'virtual_key_name'
  | 'model'
  | 'prompt_tokens'
  | 'completion_tokens'
  | 'total_tokens'
  | 'status'
  | 'response_time'
  | 'created_at'
> & { metrics?: MyRequestMetrics }

export interface MyRequestMetrics {
  cachedTokens: number | null
  cacheHit: boolean
  tffbMs: number | null
  compressionSavedTokens: number | null
}

/** 失败归类只在详情里下发；成功请求为 null */
export type FailureCategory = 'rate_limit' | 'timeout' | 'upstream' | 'request_failed'

export type MyApiRequestDetail = MyApiRequest & { failureCategory: FailureCategory | null }

/**
 * 个人详情的私有上下文：抽屉打开某一条时单独拉取，不进列表、不进详情元数据。
 * 字段刻意用驼峰，与管理端 ApiRequest 的完整行区分开，避免被当成整行回填到表格。
 */
export interface MyApiRequestContext {
  requestBody: string | null
  responseBody: string | null
  ip: string | null
  sessionId: string | null
}

export interface MyApiRequestListResponse {
  data: MyApiRequest[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

/**
 * personal = 签发时指定个人归属，请求历史逐条可见并计入个人统计；
 * shared = 无专属归属（含旧密钥），仅提供绑定后的 7 天汇总，不进请求日志。
 */
export type HistoryScope = 'personal' | 'shared'

export type MyVirtualKey = VirtualKey & {
  historyScope: HistoryScope
  modelQuotas: Array<{ model: string; limitMillions: number | null; weeklyLimitMillions: number | null }>
}

export type MyVirtualKeyListResponse = { virtualKeys: MyVirtualKey[] }

/** null period = unlimited; null remainingTokens = balance not visible. */
export type MyQuotaPeriodBalance = { limitTokens: number; remainingTokens: number | null } | null

export interface MyQuotaBalance {
  virtualKeyId: string
  virtualKeyName: string
  enabled: boolean
  model: string | null
  daily: MyQuotaPeriodBalance
  weekly: MyQuotaPeriodBalance
}

export interface MyStatsWindow {
  totalRequests: number
  failedRequests: number
  totalTokens: number
}

export interface MyCacheStats {
  promptTokens: number
  cachedTokens: number
}

/** last24h / last7d 只统计个人密钥；sharedLast7d 是共享密钥的 7 天用量，不是个人数据 */
export interface MyStats {
  startTime24h: number
  startTime7d: number
  endTime: number
  last24h: MyStatsWindow
  last7d: MyStatsWindow
  sharedLast7d: MyStatsWindow
  usage?: {
    cache24h: MyCacheStats
    cache7d: MyCacheStats
    models7d: Array<{ model: string | null; totalRequests: number; totalTokens: number }>
  }
}

export const meApi = {
  getStats(): Promise<MyStats> {
    return request.get('/me/stats', { params: { includeUsage: true } })
  },

  getVirtualKeys(): Promise<MyVirtualKeyListResponse> {
    return request.get('/me/virtual-keys')
  },

  getQuotaBalances(): Promise<{ balances: MyQuotaBalance[] }> {
    return request.get('/me/quota-balances')
  },

  getApiRequests(params?: MyApiRequestQueryParams): Promise<MyApiRequestListResponse> {
    return request.get('/me/api-requests', { params })
  },

  getApiRequestById(id: string): Promise<MyApiRequestDetail> {
    return request.get(`/me/api-requests/${id}`)
  },

  getApiRequestContext(id: string): Promise<MyApiRequestContext> {
    return request.get(`/me/api-requests/${id}/context`)
  },

  getApiRequestSession(id: string): Promise<ApiRequestSession> {
    return request.get(`/me/api-requests/${id}/session`)
  },
}
