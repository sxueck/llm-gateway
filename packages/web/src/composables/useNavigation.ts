import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '@/stores/auth';
import type { NavIconName } from '@/components/nav-icons';

/**
 * 侧栏导航：拍平为四组、组内直接是页面（设计稿结构），不再有"枢纽页 + Tab"层级。
 * 路由路径保持原样（/monitoring/*、/tools/*、/settings/*），书签与深链接不受影响。
 */
export interface NavLeaf {
  key: string;
  path: string;
  label: string;
  iconName: NavIconName;
}

export interface NavGroup {
  key: string;
  label: string;
  entries: NavLeaf[];
}

/** 命令面板 / 面包屑用的扁平索引，带上所属分组名。 */
export interface NavPage extends NavLeaf {
  groupKey: string;
  groupLabel: string;
}

export function useNavigation() {
  const { t } = useI18n();
  const authStore = useAuthStore();

  // 普通用户只保留自助三页；与管理菜单分开维护，避免在 admin 分支里到处 if。
  const userGroups = computed<NavGroup[]>(() => [
    {
      key: 'workspace',
      label: t('layout.sectionWorkspace'),
      entries: [
        { key: 'dashboard', path: '/dashboard', label: t('userDashboard.title'), iconName: 'dashboard' },
        {
          key: 'my-virtual-keys',
          path: '/me/virtual-keys',
          label: t('menu.myVirtualKeys'),
          iconName: 'keys',
        },
        {
          key: 'my-api-requests',
          path: '/me/api-requests',
          label: t('menu.myApiRequests'),
          iconName: 'tools',
        },
      ],
    },
  ]);

  const adminGroups = computed<NavGroup[]>(() => [
    {
      key: 'operations',
      label: t('layout.sectionOperations'),
      entries: [
        { key: 'dashboard', path: '/dashboard', label: t('menu.dashboard'), iconName: 'dashboard' },
        { key: 'api-requests', path: '/tools/api-requests', label: t('menu.apiRequests'), iconName: 'tools' },
        {
          key: 'operations-monitoring',
          path: '/monitoring/operations-monitoring',
          label: t('menu.operationsMonitoring'),
          iconName: 'monitoring',
        },
        {
          key: 'traffic-analysis',
          path: '/monitoring/traffic-analysis',
          label: t('menu.trafficAnalysis'),
          iconName: 'monitoring',
        },
        {
          key: 'cost-analysis',
          path: '/experimental/cost-analysis',
          label: t('menu.costAnalysis'),
          iconName: 'dashboard',
        },
      ],
    },
    {
      key: 'resources',
      label: t('layout.sectionResources'),
      entries: [
        { key: 'providers', path: '/providers', label: t('menu.providers'), iconName: 'providers' },
        { key: 'models', path: '/models', label: t('menu.models'), iconName: 'models' },
        { key: 'virtual-models', path: '/virtual-models', label: t('menu.virtualModels'), iconName: 'routing' },
        { key: 'virtual-keys', path: '/virtual-keys', label: t('menu.virtualKeys'), iconName: 'keys' },
      ],
    },
    {
      key: 'debug',
      label: t('layout.sectionDebug'),
      entries: [
        { key: 'playground', path: '/tools/playground', label: t('menu.playground'), iconName: 'tools' },
        {
          key: 'worker-monitoring',
          path: '/monitoring/worker-monitoring',
          label: t('menu.workerMonitoring'),
          iconName: 'monitoring',
        },
        {
          key: 'worker-plugins',
          path: '/experimental/worker-plugins',
          label: t('menu.workerPlugins'),
          iconName: 'experimental',
        },
        {
          key: 'expert-routing',
          path: '/experimental/expert-routing',
          label: t('menu.expertRouting'),
          iconName: 'experimental',
        },
        { key: 'logs', path: '/tools/logs', label: t('menu.logs'), iconName: 'tools' },
      ],
    },
    {
      key: 'system',
      label: t('layout.sectionSystem'),
      entries: [
        { key: 'general', path: '/settings/general', label: t('settings.general'), iconName: 'settings' },
        {
          key: 'security-settings',
          path: '/settings/security-settings',
          label: t('settings.security'),
          iconName: 'security',
        },
        {
          key: 'alert-rules',
          path: '/settings/alert-rules',
          label: t('settings.alertRules'),
          iconName: 'alerts',
        },
        { key: 'user-access', path: '/settings/user-access', label: t('menu.userAccess'), iconName: 'users' },
        { key: 'backup', path: '/settings/backup', label: t('settings.backup'), iconName: 'backup' },
        {
          key: 'developer-settings',
          path: '/settings/developer-settings',
          label: t('settings.developerDebug'),
          iconName: 'tools',
        },
        { key: 'db-maintenance', path: '/settings/db-maintenance', label: t('settings.dbMaintenance'), iconName: 'database' },
      ],
    },
  ]);

  const groups = computed(() => (authStore.isAdmin ? adminGroups.value : userGroups.value));

  /** 命令面板索引：每个真实页面一行，带所属分组名便于二次筛选。 */
  const pages = computed<NavPage[]>(() =>
    groups.value.flatMap((group) =>
      group.entries.map((leaf) => ({ ...leaf, groupKey: group.key, groupLabel: group.label }))
    )
  );

  /**
   * 当前路由命中的导航项：详情页（如 /monitoring/worker-monitoring/runs/:id）
   * 归到所属页面，面包屑再由路由 meta.title 覆盖页面名。
   */
  function pageByPath(path: string): NavPage | null {
    let best: NavPage | null = null;
    for (const page of pages.value) {
      const matches = path === page.path || path.startsWith(`${page.path}/`);
      if (matches && (!best || page.path.length > best.path.length)) best = page;
    }
    return best;
  }

  return { groups, pages, pageByPath };
}
