import { createRouter, createWebHistory } from 'vue-router';
import type { RouteLocation } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useLoadingStore } from '@/stores/loading';

/**
 * 旧地址重定向到新位置。query / hash 必须跟着走：
 * 虚拟密钥页用 ?virtualKeyId= 传递过滤条件，直接丢弃会让跳转后列表不过滤。
 */
function legacy(path: string) {
  return (to: RouteLocation) => ({ path, query: to.query, hash: to.hash });
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'Login',
      component: () => import('@/views/auth/LoginView.vue'),
      meta: { requiresAuth: false },
    },
    {
      path: '/register',
      name: 'Register',
      component: () => import('@/views/auth/RegisterView.vue'),
      meta: { requiresAuth: false },
    },
    {
      path: '/',
      component: () => import('@/layouts/MainLayout.vue'),
      meta: { requiresAuth: true },
      children: [
        {
          path: '',
          redirect: '/dashboard',
        },
        {
          // 管理员/普通用户共用同一个书签地址，按角色分发到对应仪表盘
          path: 'dashboard',
          name: 'Dashboard',
          component: () => import('@/views/DashboardRoute.vue'),
          meta: { wideLayout: true },
        },
        {
          // 普通用户自助区：数据来自 /api/me/*，与管理端接口隔离
          path: 'me',
          children: [
            {
              path: 'virtual-keys',
              name: 'MyVirtualKeys',
              component: () => import('@/views/MyVirtualKeysView.vue'),
            },
            {
              path: 'api-requests',
              name: 'MyApiRequests',
              component: () => import('@/views/MyApiRequestsView.vue'),
              meta: { wideLayout: true },
            },
          ],
        },
        {
          path: 'providers',
          name: 'Providers',
          component: () => import('@/views/ProvidersView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'models',
          name: 'Models',
          component: () => import('@/views/ModelsView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'virtual-keys',
          name: 'VirtualKeys',
          component: () => import('@/views/VirtualKeysView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'virtual-models',
          name: 'VirtualModels',
          component: () => import('@/views/VirtualModelsView.vue'),
          meta: { requiresAdmin: true },
        },
        // 导航已拍平（见 composables/useNavigation.ts）：每个页面直接注册，
        // 路径不变以保住书签与深链接；详情页用 meta.title 供面包屑显示。
        {
          path: 'monitoring/worker-monitoring',
          name: 'WorkerMonitoring',
          component: () => import('@/views/WorkerMonitoringView.vue'),
          meta: { requiresAdmin: true, wideLayout: true },
        },
        {
          path: 'monitoring/worker-monitoring/runs/:id',
          name: 'AgentRunDetail',
          component: () => import('@/views/AgentRunDetailView.vue'),
          meta: { requiresAdmin: true, title: 'layout.pageTitle.agentRunDetail' },
        },
        {
          path: 'monitoring/operations-monitoring',
          name: 'OperationsMonitoring',
          component: () => import('@/views/OperationsMonitoringView.vue'),
          meta: { requiresAdmin: true, wideLayout: true },
        },
        {
          path: 'monitoring/traffic-analysis',
          name: 'TrafficAnalysis',
          component: () => import('@/views/TrafficAnalysisView.vue'),
          meta: { requiresAdmin: true, wideLayout: true },
        },
        {
          path: 'monitoring',
          redirect: '/monitoring/operations-monitoring',
        },
        {
          path: 'experimental/expert-routing',
          name: 'ExpertRouting',
          component: () => import('@/views/ExpertRoutingView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'experimental/expert-routing/:id',
          name: 'ExpertRoutingDetail',
          component: () => import('@/views/ExpertRoutingDetailView.vue'),
          meta: { requiresAdmin: true, title: 'layout.pageTitle.expertRoutingDetail' },
        },
        {
          path: 'experimental/worker-plugins',
          name: 'WorkerPlugins',
          component: () => import('@/views/WorkerPluginsView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'experimental/cost-analysis',
          name: 'CostAnalysis',
          component: () => import('@/views/CostAnalysisView.vue'),
          meta: { requiresAdmin: true, wideLayout: true },
        },
        {
          path: 'experimental',
          redirect: '/experimental/expert-routing',
        },
        {
          path: 'tools/playground',
          name: 'Playground',
          component: () => import('@/views/PlaygroundView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'tools/logs',
          name: 'Logs',
          component: () => import('@/views/LogsView.vue'),
          meta: { requiresAdmin: true, wideLayout: true },
        },
        {
          path: 'tools/api-requests',
          name: 'ApiRequests',
          component: () => import('@/views/ApiRequestsView.vue'),
          meta: { requiresAdmin: true, wideLayout: true },
        },
        {
          path: 'tools',
          redirect: '/tools/playground',
        },
        {
          path: 'settings/general',
          name: 'Settings',
          component: () => import('@/views/SettingsView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'settings/security-settings',
          name: 'SecuritySettings',
          component: () => import('@/views/SecuritySettingsView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'settings/alert-rules',
          name: 'AlertRules',
          component: () => import('@/views/AlertRulesView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'settings/user-access',
          name: 'UserAccess',
          component: () => import('@/views/UserAccessView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'settings/backup',
          name: 'Backup',
          component: () => import('@/views/BackupView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'settings/developer-settings',
          name: 'DeveloperSettings',
          component: () => import('@/views/DeveloperSettingsView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'settings/db-maintenance',
          name: 'DatabaseMaintenance',
          component: () => import('@/views/DatabaseMaintenanceView.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'settings',
          redirect: '/settings/general',
        },

        // ---- 旧地址兼容（书签和外部链接）----
        { path: 'worker-monitoring', redirect: legacy('/monitoring/worker-monitoring') },
        {
          path: 'worker-monitoring/runs/:id',
          redirect: (to) => ({
            path: `/monitoring/worker-monitoring/runs/${to.params.id}`,
            query: to.query,
          }),
        },
        { path: 'operations-monitoring', redirect: legacy('/monitoring/operations-monitoring') },
        { path: 'traffic-analysis', redirect: legacy('/monitoring/traffic-analysis') },
        { path: 'expert-routing', redirect: legacy('/experimental/expert-routing') },
        {
          path: 'expert-routing/:id',
          redirect: (to) => ({
            path: `/experimental/expert-routing/${to.params.id}`,
            query: to.query,
          }),
        },
        { path: 'worker-plugins', redirect: legacy('/experimental/worker-plugins') },
        { path: 'cost-analysis', redirect: legacy('/experimental/cost-analysis') },
        { path: 'playground', redirect: legacy('/tools/playground') },
        { path: 'logs', redirect: legacy('/tools/logs') },
        { path: 'api-requests', redirect: legacy('/tools/api-requests') },
        { path: 'security-settings', redirect: legacy('/settings/security-settings') },
        { path: 'backup', redirect: legacy('/settings/backup') },
        { path: 'developer-settings', redirect: legacy('/settings/developer-settings') },
        { path: 'db-maintenance', redirect: legacy('/settings/db-maintenance') },
      ],
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
});

router.beforeEach(async (to, _from, next) => {
  const loadingStore = useLoadingStore();
  loadingStore.startRouteLoading();

  const authStore = useAuthStore();
  const requiresAuth = to.matched.some(record => record.meta.requiresAuth !== false);

  if (requiresAuth && !authStore.token) {
    next('/login');
    return;
  }

  if (!requiresAuth && authStore.token && (to.path === '/login' || to.path === '/register')) {
    next('/dashboard');
    return;
  }

  if (requiresAuth) {
    await authStore.ensureProfileLoaded();
    if (!authStore.token) {
      next('/login');
      return;
    }
  }

  const requiresAdmin = to.matched.some(record => record.meta.requiresAdmin === true);
  if (requiresAdmin && !authStore.isAdmin) {
    // 静默收敛到仪表盘：普通用户的导航里本就没有管理页入口
    next('/dashboard');
    return;
  }

  next();
});

router.afterEach(() => {
  const loadingStore = useLoadingStore();
  loadingStore.stopRouteLoading();
});

router.onError(() => {
  const loadingStore = useLoadingStore();
  loadingStore.stopRouteLoading();
});

export default router;
