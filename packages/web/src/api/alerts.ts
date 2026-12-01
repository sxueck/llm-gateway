import request from "@/utils/request";
import type { PromptCacheAlertRuleConfig } from "@llm-gateway/shared";

export type AlertLevel = "error" | "warning" | "info";
export type AlertCategory = "worker" | "cost" | "provider" | "storage" | "security";

export interface SystemAlert {
  /** 稳定标识；前端按 code 取本地化文案，未知 code 回落到 message */
  code: string;
  level: AlertLevel;
  category: AlertCategory;
  message: string;
  params?: Record<string, string | number>;
  count?: number;
}

export interface AlertsResponse {
  generatedAt: number;
  count: number;
  errors: number;
  alerts: SystemAlert[];
}

export interface AlertRuleDescriptor {
  code: string;
  category: AlertCategory;
  level: AlertLevel;
  enabled: boolean;
  configurable: boolean;
  window: string;
  params?: Record<string, string | number>;
}

export interface AlertRulesResponse {
  promptCache: PromptCacheAlertRuleConfig;
  rules: AlertRuleDescriptor[];
}

const ALERTS_PATH = "/admin/alerts";

export const alertsApi = {
  getList(): Promise<AlertsResponse> {
    return request.get(ALERTS_PATH);
  },

  /** 把当前活跃告警全部标记为已读（服务端取当前集合，无请求体）。 */
  markAllRead(): Promise<{ marked: number }> {
    return request.post(`${ALERTS_PATH}/read`);
  },

  getRules(): Promise<AlertRulesResponse> {
    return request.get(`${ALERTS_PATH}/rules`);
  },

  updatePromptCacheRule(
    payload: Partial<PromptCacheAlertRuleConfig>,
  ): Promise<AlertRulesResponse> {
    return request.put(`${ALERTS_PATH}/rules/prompt-cache`, payload);
  },
};
