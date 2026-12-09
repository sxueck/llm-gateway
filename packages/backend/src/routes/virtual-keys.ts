import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { virtualKeyDb, userDb, providerDb, modelDb, contextNormalizationDb, withTransaction } from '../db/index.js';
import { userVirtualKeyRepository } from '../db/repositories/user-virtual-key.repository.js';
import { hotConfigCache } from '../services/hot-config-cache.js';
import { memoryLogger } from '../services/logger.js';
import { virtualKeyQuota } from '../services/virtual-key-quota.js';
import { virtualKeyConcurrency } from '../services/virtual-key-concurrency.js';
import { ConcurrencyTrendUnavailableError, type ConcurrencySampleStore } from '../services/virtual-key-concurrency-store.js';
import { hashKey, maskKey } from '../utils/crypto.js';
import { validateCustomKey } from '../utils/validation.js';
import { contextBudgetTokensSchema, virtualKeyRoutingStrategySchema } from '@llm-gateway/shared';

// `null` means "clear this setting" and is distinct from an omitted field, which
// means "leave it alone". NInputNumber emits null when its box is emptied, so the
// clearable fields must accept it or the admin form cannot unset anything.
const nullablePositiveNumberSchema = z.number().nullable();
const nullableTemperatureSchema = z.number().min(0).max(2).nullable();
// A key with zero bindings resolves to neither model_id nor model_ids and every
// proxied request then fails with invalid_model_config, so an empty list is refused.
const modelIdsSchema = z.array(z.string()).min(1).optional();

const createVirtualKeySchema = z.object({
  name: z.string(),
  providerId: z.string().optional(),
  modelId: z.string().nullable().optional(),
  routingStrategy: virtualKeyRoutingStrategySchema.optional(),
  modelIds: modelIdsSchema,
  routingConfig: z.record(z.any()).optional(),
  keyType: z.enum(['auto', 'custom']),
  customKey: z.string().optional(),
  // 个人专属密钥的归属用户。省略或 null = 共享密钥（表单未选用户时发 null）；
  // 只对 keyType="auto" 的新密钥有意义，见 handler。创建后不可修改。
  personalOwnerId: z.string().trim().min(1).nullable().optional(),
  rateLimit: nullablePositiveNumberSchema.optional(),
  maxConcurrency: z.number().int().min(1).max(1000).nullable().optional(),
  queueEnabled: z.boolean().optional(),
  queueTimeoutMs: z.number().int().min(1000).max(600000).nullable().optional(),
  maxQueueSize: z.number().int().min(1).max(10000).nullable().optional(),
  enabled: z.boolean().optional(),
  cacheEnabled: z.boolean().optional(),
  disableLogging: z.boolean().optional(),
  contextBudgetTokens: contextBudgetTokensSchema.optional(),
  imageCompressionEnabled: z.boolean().optional(),
  interceptZeroTemperature: z.boolean().optional(),
  zeroTemperatureReplacement: nullableTemperatureSchema.optional(),
  piiProtectionEnabled: z.boolean().optional(),
  contextNormalizationEnabled: z.boolean().optional(),
});

const updateVirtualKeySchema = z.object({
  name: z.string().optional(),
  providerId: z.string().optional(),
  modelId: z.string().nullable().optional(),
  routingStrategy: virtualKeyRoutingStrategySchema.optional(),
  modelIds: modelIdsSchema,
  routingConfig: z.record(z.any()).optional(),
  enabled: z.boolean().optional(),
  rateLimit: nullablePositiveNumberSchema.optional(),
  maxConcurrency: z.number().int().min(1).max(1000).nullable().optional(),
  queueEnabled: z.boolean().optional(),
  queueTimeoutMs: z.number().int().min(1000).max(600000).nullable().optional(),
  maxQueueSize: z.number().int().min(1).max(10000).nullable().optional(),
  cacheEnabled: z.boolean().optional(),
  disableLogging: z.boolean().optional(),
  contextBudgetTokens: contextBudgetTokensSchema.optional(),
  imageCompressionEnabled: z.boolean().optional(),
  interceptZeroTemperature: z.boolean().optional(),
  zeroTemperatureReplacement: nullableTemperatureSchema.optional(),
  piiProtectionEnabled: z.boolean().optional(),
  contextNormalizationEnabled: z.boolean().optional(),
});

const rotateVirtualKeySchema = z.object({
  keyType: z.enum(['auto', 'custom']),
  customKey: z.string().optional(),
});

const quotaPeriodSchema = z.enum(['daily', 'weekly']);
const concurrencyTrendQuerySchema = z.object({ period: z.enum(['1h', '24h']).default('1h') });

// 按网关时区自然日或自然周统计的 token 软配额，单位为百万 tokens；
// null 清除选定周期的限额，未列出的模型不受影响。
const quotaEntrySchema = z.object({
  model: z.string().trim().min(1, '额度配置缺少模型名'),
  limitMillions: z
    .number({ invalid_type_error: '额度必须是数字（单位 M）或 null' })
    .finite()
    .min(0.001, '额度必须是不小于 0.001 的数字（单位 M）')
    .nullable(),
});

const quotaBulkSchema = z.object({
  virtualKeyIds: z.array(z.string().min(1)).min(1, 'virtualKeyIds 不能为空'),
  quotas: z.array(quotaEntrySchema),
  period: quotaPeriodSchema.default('daily'),
});

const quotaUsageResetSchema = z.object({
  virtualKeyId: z.string().min(1).max(255),
  model: z.string().trim().min(1).max(255),
  period: quotaPeriodSchema,
});

// The getByKeyValue pre-check only covers the common case; UNIQUE(key_value) is the
// real guard, and a concurrent writer surfaces here as ER_DUP_ENTRY.
function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'ER_DUP_ENTRY';
}

export async function virtualKeyRoutes(
  fastify: FastifyInstance,
  { concurrencyStore }: { concurrencyStore?: Pick<ConcurrencySampleStore, 'getTrend'> } = {},
) {
  fastify.addHook('onRequest', fastify.authenticate);

  // Zod .parse throws inside the handlers and the global error handler has no
  // validation branch, so an invalid admin payload would otherwise reach the client
  // as 500 internal_error — indistinguishable from a real server fault.
  fastify.setErrorHandler((error: any, _request, reply) => {
    if (error instanceof z.ZodError) {
      const [issue] = error.issues;
      return reply.code(400).send({
        error: {
          message: issue?.message ?? '请求参数验证失败',
          type: 'invalid_request_error',
          param: issue?.path.length ? issue.path.join('.') : null,
          code: 'validation_error',
        },
      });
    }

    return reply.code(error.statusCode || 500).send({
      error: {
        message: error.message || '服务器内部错误',
        type: 'internal_error',
        param: null,
        code: 'internal_server_error',
      },
    });
  });

  fastify.get('/', async () => {
    const virtualKeys = await virtualKeyDb.getAll();
    return {
      virtualKeys: virtualKeys.map(vk => ({
        id: vk.id,
        keyValue: vk.key_value,
        name: vk.name,
        providerId: vk.provider_id,
        modelId: vk.model_id,
        routingStrategy: vk.routing_strategy,
        modelIds: vk.model_ids ? JSON.parse(vk.model_ids) : null,
        routingConfig: vk.routing_config ? JSON.parse(vk.routing_config) : null,
        enabled: vk.enabled === 1,
        rateLimit: vk.rate_limit,
        maxConcurrency: vk.max_concurrency,
        queueEnabled: vk.queue_enabled === 1,
        queueTimeoutMs: vk.queue_timeout_ms ?? null,
        maxQueueSize: vk.max_queue_size ?? null,
        cacheEnabled: vk.cache_enabled === 1,
        disableLogging: vk.disable_logging === 1,
        contextBudgetTokens: vk.context_budget_tokens ?? null,
        imageCompressionEnabled: vk.image_compression_enabled === 1,
        interceptZeroTemperature: vk.intercept_zero_temperature === 1,
        zeroTemperatureReplacement: vk.zero_temperature_replacement != null ? Number(vk.zero_temperature_replacement) : null,
        piiProtectionEnabled: vk.pii_protection_enabled === 1,
        contextNormalizationEnabled: vk.context_normalization_enabled === 1,
        personalOwnerId: vk.personal_owner_id,
        createdAt: vk.created_at,
        updatedAt: vk.updated_at,
      })),
    };
  });

  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const vk = await virtualKeyDb.getById(id);

    if (!vk) {
      return reply.code(404).send({ error: '虚拟密钥不存在' });
    }

    return {
      id: vk.id,
      keyValue: vk.key_value,
      name: vk.name,
      providerId: vk.provider_id,
      modelId: vk.model_id,
      routingStrategy: vk.routing_strategy,
      modelIds: vk.model_ids ? JSON.parse(vk.model_ids) : null,
      routingConfig: vk.routing_config ? JSON.parse(vk.routing_config) : null,
      enabled: vk.enabled === 1,
      rateLimit: vk.rate_limit,
      maxConcurrency: vk.max_concurrency,
      queueEnabled: vk.queue_enabled === 1,
      queueTimeoutMs: vk.queue_timeout_ms ?? null,
      maxQueueSize: vk.max_queue_size ?? null,
      cacheEnabled: vk.cache_enabled === 1,
      disableLogging: vk.disable_logging === 1,
      contextBudgetTokens: vk.context_budget_tokens ?? null,
      imageCompressionEnabled: vk.image_compression_enabled === 1,
      interceptZeroTemperature: vk.intercept_zero_temperature === 1,
      zeroTemperatureReplacement: vk.zero_temperature_replacement != null ? Number(vk.zero_temperature_replacement) : null,
      piiProtectionEnabled: vk.pii_protection_enabled === 1,
      contextNormalizationEnabled: vk.context_normalization_enabled === 1,
      personalOwnerId: vk.personal_owner_id,
      createdAt: vk.created_at,
      updatedAt: vk.updated_at,
    };
  });

  fastify.post('/', async (request, reply) => {
    const body = createVirtualKeySchema.parse(request.body);

    // 归属只随自动生成的新密钥一起生效：自定义密钥值由管理员自定，可能早已
    // 外泄或分发，无法保证只有归属用户持有，不能签发为专属密钥。
    const personalOwnerId = body.personalOwnerId ?? null;
    if (personalOwnerId !== null && body.keyType !== 'auto') {
      return reply.code(400).send({ error: '个人专属密钥仅支持自动生成密钥值' });
    }

    if (body.modelId) {
      const model = await modelDb.getById(body.modelId);
      if (!model) {
        return reply.code(400).send({ error: '模型不存在' });
      }
    }

    if (body.modelIds && body.modelIds.length > 0) {
      const modelIdentifiers = new Set<string>();
      const modelNames = new Set<string>();

      for (const modelId of body.modelIds) {
        const model = await modelDb.getById(modelId);
        if (!model) {
          return reply.code(400).send({ error: `模型 ${modelId} 不存在` });
        }

        // 检查是否有同名模型（基于 model_identifier）
        if (modelIdentifiers.has(model.model_identifier)) {
          return reply.code(400).send({
            error: `不允许绑定同名模型: 模型标识 "${model.model_identifier}" 已存在于配置中`
          });
        }

        // 检查是否有同名模型（基于 name）
        if (modelNames.has(model.name)) {
          return reply.code(400).send({
            error: `不允许绑定同名模型: 模型名称 "${model.name}" 已存在于配置中`
          });
        }

        modelIdentifiers.add(model.model_identifier);
        modelNames.add(model.name);
      }
    }

    if (body.providerId) {
      const provider = await providerDb.getById(body.providerId);
      if (!provider) {
        return reply.code(400).send({ error: '提供商不存在' });
      }
    }

    const owner = personalOwnerId === null ? undefined : await userDb.findById(personalOwnerId);
    if (personalOwnerId !== null && owner?.id !== personalOwnerId) {
      return reply.code(400).send({ error: '用户不存在' });
    }

    let keyValue: string;
    if (body.keyType === 'auto') {
      keyValue = `vk_${nanoid(21)}`;
    } else {
      if (!body.customKey) {
        return reply.code(400).send({ error: '自定义密钥值不能为空' });
      }

      const validation = validateCustomKey(body.customKey);
      if (!validation.valid) {
        return reply.code(400).send({ error: validation.message });
      }

      const existing = await virtualKeyDb.getByKeyValue(body.customKey);
      if (existing) {
        return reply.code(400).send({ error: '密钥值已存在' });
      }

      keyValue = body.customKey;
    }

    const newKey = {
      id: nanoid(),
      key_value: keyValue,
      key_hash: hashKey(keyValue),
      name: body.name,
      provider_id: body.providerId || null,
      model_id: body.modelId || null,
      routing_strategy: body.routingStrategy || 'single',
      model_ids: body.modelIds ? JSON.stringify(body.modelIds) : null,
      routing_config: body.routingConfig ? JSON.stringify(body.routingConfig) : null,
      enabled: body.enabled !== false ? 1 : 0,
      rate_limit: body.rateLimit || null,
      max_concurrency: body.maxConcurrency ?? null,
      queue_enabled: body.queueEnabled ? 1 : 0,
      queue_timeout_ms: body.queueTimeoutMs ?? null,
      max_queue_size: body.maxQueueSize ?? null,
      cache_enabled: body.cacheEnabled ? 1 : 0,
      disable_logging: body.disableLogging ? 1 : 0,
      context_budget_tokens: body.contextBudgetTokens ?? null,
      image_compression_enabled: body.imageCompressionEnabled ? 1 : 0,
      intercept_zero_temperature: body.interceptZeroTemperature ? 1 : 0,
      zero_temperature_replacement: body.zeroTemperatureReplacement ?? null,
      pii_protection_enabled: body.piiProtectionEnabled ? 1 : 0,
      context_normalization_enabled: body.contextNormalizationEnabled ? 1 : 0,
      personal_owner_id: personalOwnerId,
    };

    let vk;
    try {
      if (personalOwnerId === null) {
        vk = await virtualKeyDb.create(newKey);
      } else {
        // 签发 = 建钥 + 归属绑定同一事务：任一步失败整体回滚，不会留下
        // “已归属却未绑定”的半成品密钥。连接只借给 bind，事务由这里掌握。
        vk = await withTransaction(async (connection) => {
          const created = await virtualKeyDb.create(newKey, connection);
          await userVirtualKeyRepository.bind(personalOwnerId, [created.id], connection);
          return created;
        });
      }
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return reply.code(400).send({ error: '密钥值已存在' });
      }
      throw error;
    }

    if (owner) {
      memoryLogger.info(
        `签发个人专属密钥「${vk.name}」(${vk.id}) 并绑定给用户 ${owner.username}(${personalOwnerId})（操作者 ${request.user.username}）`,
        'UserAccess',
      );
    }

    return {
      virtualKey: {
        id: vk.id,
        keyValue: maskKey(vk.key_value),
        name: vk.name,
        providerId: vk.provider_id,
        modelId: vk.model_id,
        routingStrategy: vk.routing_strategy,
        modelIds: vk.model_ids ? JSON.parse(vk.model_ids) : null,
        routingConfig: vk.routing_config ? JSON.parse(vk.routing_config) : null,
        enabled: vk.enabled === 1,
        rateLimit: vk.rate_limit,
        maxConcurrency: vk.max_concurrency,
        queueEnabled: vk.queue_enabled === 1,
        queueTimeoutMs: vk.queue_timeout_ms ?? null,
        maxQueueSize: vk.max_queue_size ?? null,
        cacheEnabled: vk.cache_enabled === 1,
        disableLogging: vk.disable_logging === 1,
        contextBudgetTokens: vk.context_budget_tokens ?? null,
        imageCompressionEnabled: vk.image_compression_enabled === 1,
        interceptZeroTemperature: vk.intercept_zero_temperature === 1,
        zeroTemperatureReplacement: vk.zero_temperature_replacement != null ? Number(vk.zero_temperature_replacement) : null,
        piiProtectionEnabled: vk.pii_protection_enabled === 1,
        contextNormalizationEnabled: vk.context_normalization_enabled === 1,
        personalOwnerId: vk.personal_owner_id,
        createdAt: vk.created_at,
        updatedAt: vk.updated_at,
      },
      keyValue: vk.key_value,
    };
  });

  fastify.put('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = updateVirtualKeySchema.parse(request.body);

    const vk = await virtualKeyDb.getById(id);
    if (!vk) {
      return reply.code(404).send({ error: '虚拟密钥不存在' });
    }

    if (body.modelId) {
      const model = await modelDb.getById(body.modelId);
      if (!model) {
        return reply.code(400).send({ error: '模型不存在' });
      }
    }

    if (body.modelIds && body.modelIds.length > 0) {
      const modelIdentifiers = new Set<string>();
      const modelNames = new Set<string>();

      for (const modelId of body.modelIds) {
        const model = await modelDb.getById(modelId);
        if (!model) {
          return reply.code(400).send({ error: `模型 ${modelId} 不存在` });
        }

        // 检查是否有同名模型（基于 model_identifier）
        if (modelIdentifiers.has(model.model_identifier)) {
          return reply.code(400).send({
            error: `不允许绑定同名模型: 模型标识 "${model.model_identifier}" 已存在于配置中`
          });
        }

        // 检查是否有同名模型（基于 name）
        if (modelNames.has(model.name)) {
          return reply.code(400).send({
            error: `不允许绑定同名模型: 模型名称 "${model.name}" 已存在于配置中`
          });
        }

        modelIdentifiers.add(model.model_identifier);
        modelNames.add(model.name);
      }
    }

    if (body.providerId !== undefined) {
      const provider = await providerDb.getById(body.providerId);
      if (!provider) {
        return reply.code(400).send({ error: '提供商不存在' });
      }
    }

    // personalOwnerId 不在 update schema 里（zod 默认剥离未知键）：归属创建即定型，
    // PUT 改不了也清不掉；rotate 同样只写 key_value/key_hash。
    const updates: any = {};
    if (body.name !== undefined) updates.name = body.name;
    if (body.providerId !== undefined) updates.provider_id = body.providerId;
    if (body.modelId !== undefined) updates.model_id = body.modelId;
    if (body.routingStrategy !== undefined) updates.routing_strategy = body.routingStrategy;
    if (body.modelIds !== undefined) {
      updates.model_ids = JSON.stringify(body.modelIds);
      // The legacy model_id pin outranks model_ids in routes/proxy/model-resolver.ts.
      // Drop it only when the caller actually removed that model: clearing an untouched
      // pin would silently turn "always serve the pinned model" into "match the requested
      // model name", and clients relying on the override would get model_not_found.
      if (body.modelId === undefined && vk.model_id && !body.modelIds.includes(vk.model_id)) {
        updates.model_id = null;
      }
    }
    if (body.routingConfig !== undefined) updates.routing_config = JSON.stringify(body.routingConfig);
    if (body.enabled !== undefined) updates.enabled = body.enabled ? 1 : 0;
    if (body.rateLimit !== undefined) updates.rate_limit = body.rateLimit;
    if (body.maxConcurrency !== undefined) updates.max_concurrency = body.maxConcurrency;
    if (body.queueEnabled !== undefined) updates.queue_enabled = body.queueEnabled ? 1 : 0;
    if (body.queueTimeoutMs !== undefined) updates.queue_timeout_ms = body.queueTimeoutMs;
    if (body.maxQueueSize !== undefined) updates.max_queue_size = body.maxQueueSize;
    if (body.cacheEnabled !== undefined) updates.cache_enabled = body.cacheEnabled ? 1 : 0;
    if (body.disableLogging !== undefined) updates.disable_logging = body.disableLogging ? 1 : 0;
    if (body.contextBudgetTokens !== undefined) updates.context_budget_tokens = body.contextBudgetTokens;
    if (body.imageCompressionEnabled !== undefined) updates.image_compression_enabled = body.imageCompressionEnabled ? 1 : 0;
    if (body.interceptZeroTemperature !== undefined) updates.intercept_zero_temperature = body.interceptZeroTemperature ? 1 : 0;
    if (body.zeroTemperatureReplacement !== undefined) updates.zero_temperature_replacement = body.zeroTemperatureReplacement;
    if (body.piiProtectionEnabled !== undefined) updates.pii_protection_enabled = body.piiProtectionEnabled ? 1 : 0;
    if (body.contextNormalizationEnabled !== undefined) updates.context_normalization_enabled = body.contextNormalizationEnabled ? 1 : 0;

    await virtualKeyDb.update(id, updates);
    hotConfigCache.invalidateVirtualKey(vk.key_value);

    const updated = await virtualKeyDb.getById(id);
    if (!updated) {
      throw new Error('虚拟密钥不存在');
    }

    return {
      id: updated.id,
      keyValue: updated.key_value,
      name: updated.name,
      providerId: updated.provider_id,
      modelId: updated.model_id,
      routingStrategy: updated.routing_strategy,
      modelIds: updated.model_ids ? JSON.parse(updated.model_ids) : null,
      routingConfig: updated.routing_config ? JSON.parse(updated.routing_config) : null,
      enabled: updated.enabled === 1,
      rateLimit: updated.rate_limit,
      maxConcurrency: updated.max_concurrency,
      queueEnabled: updated.queue_enabled === 1,
      queueTimeoutMs: updated.queue_timeout_ms ?? null,
      maxQueueSize: updated.max_queue_size ?? null,
      cacheEnabled: updated.cache_enabled === 1,
      disableLogging: updated.disable_logging === 1,
      contextBudgetTokens: updated.context_budget_tokens ?? null,
      imageCompressionEnabled: updated.image_compression_enabled === 1,
      interceptZeroTemperature: updated.intercept_zero_temperature === 1,
      zeroTemperatureReplacement: updated.zero_temperature_replacement != null ? Number(updated.zero_temperature_replacement) : null,
      piiProtectionEnabled: updated.pii_protection_enabled === 1,
      contextNormalizationEnabled: updated.context_normalization_enabled === 1,
      personalOwnerId: updated.personal_owner_id,
      createdAt: updated.created_at,
      updatedAt: updated.updated_at,
    };
  });

  fastify.post('/:id/rotate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = rotateVirtualKeySchema.parse(request.body);

    const vk = await virtualKeyDb.getById(id);
    if (!vk) {
      return reply.code(404).send({ error: '虚拟密钥不存在' });
    }
    if (vk.personal_owner_id != null && body.keyType !== 'auto') {
      return reply.code(400).send({ error: '个人专属密钥仅支持自动生成密钥值' });
    }

    let keyValue: string;
    if (body.keyType === 'auto') {
      keyValue = `vk_${nanoid(21)}`;
    } else {
      if (!body.customKey) {
        return reply.code(400).send({ error: '自定义密钥值不能为空' });
      }

      const validation = validateCustomKey(body.customKey);
      if (!validation.valid) {
        return reply.code(400).send({ error: validation.message });
      }

      const existing = await virtualKeyDb.getByKeyValue(body.customKey);
      if (existing) {
        return reply.code(400).send({ error: '密钥值已存在' });
      }

      keyValue = body.customKey;
    }

    let updated;
    try {
      updated = await virtualKeyDb.rotate(id, keyValue, hashKey(keyValue));
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return reply.code(400).send({ error: '密钥值已存在' });
      }
      throw error;
    }
    if (!updated) {
      throw new Error('虚拟密钥不存在');
    }

    // 旧值缓存不清除的话，旧密钥在缓存 TTL 内仍可通过认证
    hotConfigCache.invalidateVirtualKey(vk.key_value);

    return {
      keyValue: updated.key_value,
      updatedAt: updated.updated_at,
    };
  });

  // 并发槽位实时水位：内存态，仅本进程可见（与服务层单进程上限一致）。
  // 实际路径 GET /api/admin/virtual-keys/concurrency。
  fastify.get('/concurrency', async () => {
    return { stats: virtualKeyConcurrency.stats() };
  });

  fastify.get('/concurrency/trend', async (request, reply) => {
    const { period } = concurrencyTrendQuerySchema.parse(request.query);
    if (!concurrencyStore) {
      return reply.code(503).send({
        error: {
          message: '未配置 Redis，并发趋势未启用',
          type: 'service_unavailable',
          param: null,
          code: 'concurrency_trend_disabled',
        },
      });
    }
    try {
      return await concurrencyStore.getTrend(period);
    } catch (error) {
      if (!(error instanceof ConcurrencyTrendUnavailableError)) throw error;
      return reply.code(503).send({
        error: {
          message: error.message,
          type: 'service_unavailable',
          param: null,
          code: 'concurrency_trend_unavailable',
        },
      });
    }
  });

  // 静态段必须先于 /:id 注册，否则会被参数路由吞掉；实际路径带管理前缀：
  // GET /api/admin/virtual-keys/quotas?virtualKeyId=<id>。
  fastify.get('/quotas', async (request, reply) => {
    const { virtualKeyId, period } = z.object({ virtualKeyId: z.string().optional(), period: quotaPeriodSchema.default('daily') }).parse(request.query);
    if (!virtualKeyId) {
      return reply.code(400).send({ error: '缺少 virtualKeyId 查询参数' });
    }

    const vk = await virtualKeyDb.getById(virtualKeyId);
    if (!vk) {
      return reply.code(404).send({ error: '虚拟密钥不存在' });
    }

    const entries = await virtualKeyQuota.snapshot(virtualKeyId);
    const quotas = entries.filter((entry) => period === 'weekly' ? entry.weeklyLimitMillions != null : entry.limitMillions > 0)
      .map((entry) => period === 'weekly'
        ? { model: entry.model, limitMillions: entry.weeklyLimitMillions, usedTokens: entry.weeklyUsedTokens, requestCount: entry.weeklyRequestCount }
        : { model: entry.model, limitMillions: entry.limitMillions, usedTokens: entry.usedTokens, requestCount: entry.requestCount });
    return { quotas };
  });

  // 实际路径 PUT /api/admin/virtual-keys/quotas/bulk。
  fastify.put('/quotas/bulk', async (request, reply) => {
    const body = quotaBulkSchema.parse(request.body);

    const seenModels = new Set<string>();
    for (const entry of body.quotas) {
      if (seenModels.has(entry.model)) {
        return reply.code(400).send({ error: `模型 ${entry.model} 在请求中重复出现` });
      }
      seenModels.add(entry.model);
    }

    const missing: string[] = [];
    for (const id of body.virtualKeyIds) {
      if (!(await virtualKeyDb.getById(id))) missing.push(id);
    }
    if (missing.length > 0) {
      return reply.code(400).send({ error: `虚拟密钥不存在: ${missing.join(', ')}` });
    }

    // 与旧全局额度一致，最多保留 3 位小数，避免浮点尾数入库。
    const quotas = body.quotas.map((entry) => {
      const limit = entry.limitMillions === null ? null : Math.round(entry.limitMillions * 1000) / 1000;
      return body.period === 'weekly'
        ? { model: entry.model, weeklyLimitMillions: limit }
        : { model: entry.model, limitMillions: limit };
    });

    await virtualKeyQuota.applyBulkQuotas(body.virtualKeyIds, quotas);

    memoryLogger.info(
      `虚拟密钥模型额度已更新 | period: ${body.period} | keys: ${body.virtualKeyIds.length} 个 | ${
        body.quotas.map((q) => `${q.model}=${q.limitMillions === null ? '删除' : `${q.limitMillions}M`}`).join(', ') || '(空)'
      }`,
      'Quota',
    );

    return { success: true };
  });

  fastify.post('/quotas/reset-usage', async (request, reply) => {
    const { virtualKeyId, model, period } = quotaUsageResetSchema.parse(request.body);
    if (!(await virtualKeyQuota.resetUsage(virtualKeyId, model, period))) {
      return reply.code(404).send({
        error: {
          message: '该虚拟密钥或模型的所选周期配额不存在',
          type: 'invalid_request_error',
          param: null,
          code: 'quota_not_found',
        },
      });
    }

    memoryLogger.info(
      `虚拟密钥模型用量已清零 | keyId: ${virtualKeyId} | model: ${model} | period: ${period} | operator: ${request.user.userId}`,
      'Quota',
    );
    return { success: true };
  });

  fastify.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };

    const vk = await virtualKeyDb.getById(id);
    if (!vk) {
      return reply.code(404).send({ error: '虚拟密钥不存在' });
    }

    // 两表清理必须同生共死：不包事务的话，中途失败会留下孤儿 session 绑定。
    await withTransaction(async (connection) => {
      await virtualKeyDb.delete(id, connection);
      await contextNormalizationDb.deleteBindingsByScope(id, connection);
    });
    hotConfigCache.invalidateVirtualKey(vk.key_value);

    return { success: true };
  });
}
