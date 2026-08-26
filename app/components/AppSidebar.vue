<script setup lang="ts">
import { Building2, ChevronUp, FileText, LayoutDashboard, ChevronLeft, ChevronRight, ChartColumn } from '@lucide/vue'

const navLinks = [
  { label: 'Dashboard', to: '/', icon: LayoutDashboard },
  { label: 'Analysis', to: '/analysis', icon: ChartColumn },
  { label: 'Organizations', to: '/organizations', icon: Building2 },
  { label: 'Reports', to: '/reports', icon: FileText }
]

// Placeholder account until auth is wired up.
const user = {
  name: 'Demo User',
  role: 'Lab analyst',
  initials: 'DU'
}
</script>

<template>
  <!-- One `#app-drawer` checkbox drives two different things, because `drawer`
       gives us nothing else to hang state on:

       - below `lg` it is open/closed, and closed means the whole sidebar is
         translated off-screen — so a *closed* sidebar has no visible layout to
         style and `is-drawer-close:` would be styling nothing;
       - from `lg` the `lg:drawer-open` in the layout pins the sidebar in place
         whatever the checkbox says, so there the checkbox is only ever
         expanded/collapsed.

       An unchecked checkbox is the initial state, so the state that must read as
       *expanded* is the unchecked one — otherwise every desktop first paint
       starts as the rail. That makes the bare classes the expanded sidebar (also
       exactly what a phone wants when it opens the drawer) and
       `lg:is-drawer-open:` the collapsed rail: checked means collapsed, and only
       from `lg`, which is the one breakpoint where the toggle is visible. -->
  <div
    class="relative flex min-h-full w-64 flex-col bg-base-200 transition-[width] duration-200 lg:is-drawer-open:w-16"
  >
    <!-- Straddles the sidebar's right border. -->
    <label
      for="app-drawer"
      class="btn btn-circle btn-sm drawer-button absolute -right-4 top-6 z-10 hidden border-base-300 bg-base-100 shadow-sm lg:flex"
      aria-label="Toggle sidebar"
    >
      <ChevronLeft class="lg:is-drawer-open:hidden" />
      <ChevronRight class="hidden lg:is-drawer-open:block" />
    </label>

    <div class="m-2 lg:is-drawer-open:tooltip lg:is-drawer-open:tooltip-right" data-tip="CENT">
      <NuxtLink
        to="/"
        class="btn btn-ghost h-auto w-full justify-start gap-2 p-2 text-base lg:is-drawer-open:justify-center"
      >
        <img src="/favicon.ico" alt="" class="size-7 shrink-0 rounded-selector" />
        <span class="font-semibold lg:is-drawer-open:hidden">
          <span class="text-primary">CENT</span>
        </span>
      </NuxtLink>
    </div>

    <ul class="menu w-full grow gap-1 px-2">
      <li v-for="link in navLinks" :key="link.to">
        <NuxtLink
          :to="link.to"
          exact-active-class="menu-active"
          class="lg:is-drawer-open:justify-center"
          :aria-label="link.label"
        >
          <component :is="link.icon" class="shrink-0" />
          <span class="lg:is-drawer-open:hidden">{{ link.label }}</span>
        </NuxtLink>
      </li>
    </ul>

    <div class="p-2">
      <button
        class="btn btn-ghost h-auto w-full justify-start gap-2 px-2 py-2 lg:is-drawer-open:tooltip lg:is-drawer-open:tooltip-right lg:is-drawer-open:justify-center lg:is-drawer-open:px-0"
        popovertarget="user-menu"
        style="anchor-name:--user-menu"
        :data-tip="user.name"
        aria-label="Open account menu"
      >
        <div class="avatar avatar-placeholder shrink-0">
          <div class="size-8 rounded-full bg-neutral text-neutral-content">
            <span class="text-xs">{{ user.initials }}</span>
          </div>
        </div>
        <span class="grow text-left leading-tight lg:is-drawer-open:hidden">
          <span class="block text-sm font-medium">{{ user.name }}</span>
          <span class="block text-xs font-normal text-base-content/60">{{ user.role }}</span>
        </span>
        <ChevronUp :size="16" class="shrink-0 text-base-content/60 lg:is-drawer-open:hidden" />
      </button>
      <ul
        id="user-menu"
        popover
        class="dropdown dropdown-top menu w-52 rounded-box bg-base-100 shadow-sm"
        style="position-anchor:--user-menu"
      >
        <li class="menu-title">{{ user.name }}</li>
        <li><a>Profile</a></li>
        <li><a>Settings</a></li>
        <li><a>Sign out</a></li>
      </ul>
    </div>
  </div>
</template>
