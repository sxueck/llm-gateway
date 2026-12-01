import { FastifyInstance } from 'fastify';
import { appConfig } from '../config/index.js';
import { systemConfigDb } from '../db/index.js';
import { memoryLogger } from '../services/logger.js';

export async function publicConfigRoutes(fastify: FastifyInstance) {
  fastify.get('/runtime-config.js', async (_request, reply) => {
    const license = appConfig.primeVueLicense?.trim();
    const payload: { primeVueLicense?: string } = {};
    if (license) {
      payload.primeVueLicense = license;
    }

    const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
    return reply
      .header('Content-Type', 'application/javascript; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(`window.__LLM_GATEWAY_RUNTIME_CONFIG__=${serialized};`);
  });

  fastify.get('/system-settings', async (_request, reply) => {
    try {
      const allowRegCfg = await systemConfigDb.get('allow_registration');
      const corsEnabledCfg = await systemConfigDb.get('cors_enabled');
      const dashboardHideRequestSourceCardCfg = await systemConfigDb.get('dashboard_hide_request_source_card');
      const trafficAnalysisRegionCfg = await systemConfigDb.get('traffic_analysis_region');

      return {
        allowRegistration: !(allowRegCfg && allowRegCfg.value === 'false'),
        corsEnabled: corsEnabledCfg ? corsEnabledCfg.value === 'true' : true,
        dashboardHideRequestSourceCard: dashboardHideRequestSourceCardCfg ? dashboardHideRequestSourceCardCfg.value === 'true' : false,
        trafficAnalysisRegion: trafficAnalysisRegionCfg?.value || null,
      };
    } catch (error: any) {
      memoryLogger.error(`获取系统配置失败: ${error.message}`, 'System');
      return reply.code(500).send({
        error: {
          message: `获取系统配置失败: ${error.message}`,
          type: 'internal_error',
          code: 'system_config_error'
        }
      });
    }
  });
}
