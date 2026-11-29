import { createRouter, createWebHistory } from 'vue-router';
import { authState, initAuth } from './auth/lumo';
import HomeView from './views/HomeView.vue';
import CallbackView from './views/CallbackView.vue';
import DashboardView from './views/DashboardView.vue';

declare module 'vue-router' {
  interface RouteMeta {
    requiresAuth?: boolean;
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    { path: '/auth/callback', name: 'callback', component: CallbackView },
    {
      path: '/dashboard',
      name: 'dashboard',
      component: DashboardView,
      meta: { requiresAuth: true },
    },
  ],
});

router.beforeEach(async (to) => {
  if (!to.meta.requiresAuth) return true;
  await initAuth();
  if (!authState.isSignedIn) {
    return { name: 'home' };
  }
  return true;
});
