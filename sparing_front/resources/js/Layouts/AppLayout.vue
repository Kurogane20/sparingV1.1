<template>
  <div class="flex min-h-dvh md:h-screen md:overflow-hidden">
    <!-- Phones scroll the document (so the browser bar can collapse); from md up
         the layout is a fixed-height column where only <main> scrolls. -->

    <!-- Mobile Overlay -->
    <transition name="fade">
      <div
        v-if="sidebarOpen && isMobile"
        class="fixed inset-0 bg-slate-900/50 z-30 md:hidden"
        @click="sidebarOpen = false"
      ></div>
    </transition>

    <!-- Sidebar -->
    <Sidebar :is-open="sidebarOpen" @close="sidebarOpen = false" />

    <!-- Main Content — from md up a fixed-height column where only <main>
         scrolls, so the utility strip stays pinned at the top and the footer at
         the bottom of the viewport even when page content is long. -->
    <div class="flex-1 flex flex-col min-w-0 min-h-0">

      <div class="sticky top-0 z-20 md:static">
        <UtilityStrip :last-sync="lastSync">
          <template #bell>
            <AlertDropdown />
          </template>
        </UtilityStrip>
      </div>

      <!-- relative: absolutely positioned descendants (sr-only text) belong to this
           scroll area; without it they stretched the document (a second scrollbar). -->
      <main class="relative flex-1 p-4 md:p-6 md:overflow-y-auto min-h-0">
        <slot />
      </main>

      <!-- Reference info only; hidden on phones where it cost ~70px of every screen. -->
      <footer class="app-foot px-4 md:px-6 py-3 border-t border-[#D7E0E1] bg-white hidden md:flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#617377]">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>SPARING Web v2</span>
          <span class="hidden sm:inline">Sesi berakhir otomatis setelah 30 menit tidak aktif</span>
          <a href="#" class="text-primary hover:underline">Helpdesk</a>
        </div>
        <div class="font-mono">Zona waktu tampilan: WIB (UTC+7)</div>
      </footer>
    </div>

    <IdleLogout />
  </div>
</template>

<script setup>
import { ref, provide, onMounted, onUnmounted } from 'vue';
import Sidebar from '@/Components/Sidebar.vue';
import UtilityStrip from '@/Components/UtilityStrip.vue';
import AlertDropdown from '@/Components/AlertDropdown.vue';
import IdleLogout from '@/Components/IdleLogout.vue';

const sidebarOpen = ref(true);
const isMobile    = ref(false);
const lastSync    = ref('');

const toggleSidebar = () => { sidebarOpen.value = !sidebarOpen.value; };

// PageHeader (and any other descendant) can trigger the sidebar toggle
// without AppLayout needing to thread an emit through every page.
provide('toggleSidebar', toggleSidebar);

const checkScreen = () => {
  const nowMobile = window.innerWidth < 768;
  // Only (re)set the open state when the breakpoint actually changes. Mobile
  // browsers fire `resize` constantly (URL bar show/hide on scroll); resetting
  // on every resize would slam the sidebar shut right after the user opens it.
  if (nowMobile !== isMobile.value) {
    isMobile.value    = nowMobile;
    sidebarOpen.value = !nowMobile;   // desktop → open, mobile → closed
  }
};

onMounted(() => {
  checkScreen();
  window.addEventListener('resize', checkScreen);
});

onUnmounted(() => {
  window.removeEventListener('resize', checkScreen);
});
</script>

<style scoped>
.fade-enter-active,
.fade-leave-active { transition: opacity 0.25s ease; }
.fade-enter-from,
.fade-leave-to     { opacity: 0; }
</style>
