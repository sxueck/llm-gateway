import { memoryLogger } from '../services/logger.js';

export function getModelIdsFromVirtualKey(key: { model_id?: string | null; model_ids?: string | null }): string[] {
  const ids = new Set<string>();
  if (key.model_id) ids.add(key.model_id);
  if (key.model_ids) {
    try {
      const parsed: unknown = JSON.parse(key.model_ids);
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === 'string' && id) ids.add(id);
        }
      }
    } catch (error) {
      memoryLogger.error(`Failed to parse model_ids: ${error}`, 'Proxy');
    }
  }
  return [...ids];
}
