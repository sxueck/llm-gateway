export type VirtualKeyFormKeyType = 'auto' | 'custom';

export interface VirtualKeyFormValue {
  name: string;
  modelIds: string[];
  keyType: VirtualKeyFormKeyType;
  customKey: string;
  /** null = 不限（NInputNumber 清空时 emit null，与后端显式清除契约一致） */
  rateLimit: number | null;
  enabled: boolean;
  cacheEnabled: boolean;
  disableLogging: boolean;
  /** 上下文预算档位 tokens（200K/400K/600K/800K），null=关闭 */
  contextBudgetTokens: number | null;
  imageCompressionEnabled: boolean;
  interceptZeroTemperature: boolean;
  /** null = 未设置替换值 */
  zeroTemperatureReplacement: number | null;
  piiProtectionEnabled: boolean;
  /** 专属用户 ID；null = 共享密钥。仅在创建自动生成密钥时可选，编辑既有密钥时始终为 null */
  personalOwnerId: string | null;
}

export function createDefaultVirtualKeyForm(): VirtualKeyFormValue {
  return {
    name: '',
    modelIds: [],
    keyType: 'auto',
    customKey: '',
    personalOwnerId: null,
    rateLimit: null,
    enabled: true,
    cacheEnabled: false,
    disableLogging: false,
    contextBudgetTokens: null,
    imageCompressionEnabled: false,
    interceptZeroTemperature: false,
    zeroTemperatureReplacement: 0.7,
    piiProtectionEnabled: false,
  };
}
