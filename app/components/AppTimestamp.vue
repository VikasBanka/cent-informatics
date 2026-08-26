<script setup lang="ts">
/**
 * One of the API's timestamps, rendered as something a person reads.
 *
 * Its own component because both halves of that rendering depend on the reader
 * rather than on the value: `2 minutes ago` is measured against their clock and
 * the exact form is printed in their locale and timezone. The server has neither,
 * so producing either during SSR would make the markup disagree with the client's
 * first render — a hydration mismatch on every row, and on a boundary ("59
 * seconds ago" server-side, "a minute ago" a moment later) a visibly wrong one.
 *
 * So SSR gets the one form of the instant that is the same everywhere — its
 * calendar date, straight out of the ISO string — and the relative form arrives
 * on mount. `onMounted` runs *after* the first client render, so that render
 * still matches the server's and Vue has nothing to complain about.
 */
const props = defineProps<{
  /** An ISO 8601 timestamp with an offset, as every API timestamp carries. */
  value: string
}>()

const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

/** `2026-08-26` — timezone-free, so both sides render it identically. */
const stable = computed(() => props.value.slice(0, 10))
</script>

<template>
  <!-- The exact instant is the title rather than the text: it is the detail you
       go looking for, and spelling it out inline would cost the width a file name
       or a column of statistics needs more. -->
  <span class="whitespace-nowrap" :title="mounted ? formatExact(value) : undefined">
    {{ mounted ? formatWhen(value) : stable }}
  </span>
</template>
