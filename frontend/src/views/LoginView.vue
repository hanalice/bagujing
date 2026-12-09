<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useUserStore } from '@/stores/user';
import { DEMO_CREDENTIALS, fetchDemoMode } from '@/utils/demo-mode';

const router = useRouter();
const userStore = useUserStore();

const username = ref('');
const password = ref('');
const isDemoMode = ref(false);

onMounted(async () => {
  isDemoMode.value = await fetchDemoMode();
});

const handleLogin = async () => {
  const success = await userStore.login(username.value, password.value);
  if (success) {
    router.push('/settings');
  }
};

/** 一键填入离线 Demo 体验账号并自动登录 */
const handleDemoQuickLogin = async () => {
  username.value = DEMO_CREDENTIALS.username;
  password.value = DEMO_CREDENTIALS.password;
  await handleLogin();
};
</script>

<template>
  <div class="min-h-full bg-[#F8FAFC] flex flex-col justify-center px-7 py-12">
    <div class="sm:mx-auto sm:w-full sm:max-w-md">
      <div class="w-20 h-20 bg-blue-500 rounded-3xl mx-auto flex items-center justify-center shadow-lg shadow-blue-500/20 mb-8">
        <div class="i-carbon-user-avatar text-4xl text-white"></div>
      </div>
      <h2 class="text-center text-3xl font-[900] text-[#0F172A] tracking-tight">Welcome Back</h2>
      <p class="mt-2 text-center text-sm font-medium text-slate-400">
        Login to sync your study progress
      </p>
    </div>

    <div class="mt-10 sm:mx-auto sm:w-full sm:max-w-md">
      <form
        class="bg-white py-8 px-8 shadow-[0_12px_50px_-12px_rgba(0,0,0,0.05)] rounded-[2.5rem] border border-white/50 space-y-6"
        @submit.prevent="handleLogin"
      >
        <div>
          <label for="username" class="block text-sm font-[700] text-slate-700 ml-1 mb-2">Username</label>
          <input
            id="username"
            v-model="username"
            type="text"
            required
            class="block w-full px-5 py-4 rounded-2xl bg-slate-50 border-none focus:ring-2 focus:ring-blue-500/20 transition-all placeholder-slate-300 font-medium"
            placeholder="Enter your username"
          />
        </div>

        <div>
          <label for="password" class="block text-sm font-[700] text-slate-700 ml-1 mb-2">Password</label>
          <input
            id="password"
            v-model="password"
            type="password"
            required
            class="block w-full px-5 py-4 rounded-2xl bg-slate-50 border-none focus:ring-2 focus:ring-blue-500/20 transition-all placeholder-slate-300 font-medium"
            placeholder="••••••••"
          />
        </div>

        <div v-if="userStore.error" class="text-red-500 text-sm font-medium px-1 flex items-center gap-2">
          <div class="i-carbon-warning text-lg"></div>
          {{ userStore.error }}
        </div>

        <div
          v-if="isDemoMode"
          data-testid="demo-mode-banner"
          class="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-800 flex items-center justify-between gap-3"
        >
          <div>
            <p class="font-bold">离线 Demo 模式（Mock AI 响应）</p>
            <p class="mt-0.5 text-amber-700">体验账号：{{ DEMO_CREDENTIALS.username }} / {{ DEMO_CREDENTIALS.password }}</p>
          </div>
          <button
            type="button"
            data-testid="demo-quick-login-btn"
            :disabled="userStore.loading"
            class="shrink-0 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold transition-colors disabled:opacity-50"
            @click="handleDemoQuickLogin"
          >
            一键填入体验账号
          </button>
        </div>

        <button
          type="submit"
          :disabled="userStore.loading"
          class="w-full flex justify-center py-4 px-4 rounded-2xl shadow-lg shadow-blue-500/20 text-sm font-[800] text-white bg-blue-500 hover:bg-blue-600 focus:outline-none transition-all disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98]"
        >
          <span v-if="userStore.loading" class="i-carbon-circle-dash animate-spin text-xl mr-2"></span>
          {{ userStore.loading ? 'Logging in...' : 'Sign In' }}
        </button>

        <div class="text-center">
          <p class="text-sm font-medium text-slate-400">
            Don't have an account?
            <RouterLink to="/register" class="text-blue-500 font-bold hover:underline">Register now</RouterLink>
          </p>
        </div>
      </form>
    </div>
  </div>
</template>
