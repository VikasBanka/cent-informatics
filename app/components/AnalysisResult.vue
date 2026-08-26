<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue'
import {
  columnVisibilityFeature,
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable
} from '@tanstack/vue-table'
import {
  ANALYSIS_MEASURES,
  ColumnStatisticsResultSchema,
  type ColumnStatistic,
  type StoredAnalysis
} from '#shared/schemas/analysis'

/**
 * One stored analysis, rendered.
 *
 * The row itself parsed at the boundary; its `result` did not, and deliberately
 * so — the API types the payload as an opaque object precisely so a worker can
 * store a box plot or a correlation matrix without a migration or a change here.
 * So the interpretation happens in this component and is allowed to fail: a
 * document this build recognises gets the table below, and anything else gets
 * shown raw. A page that 502'd over a result which is perfectly valid upstream
 * would be the worse answer.
 */
const props = defineProps<{ analysis: StoredAnalysis }>()

/** `null` when the payload is not the per-column statistics document. */
const interpreted = computed(() => {
  const parsed = ColumnStatisticsResultSchema.safeParse(props.analysis.result)
  return parsed.success ? parsed.data : null
})

/** The fallback rendering: the document as it was stored. */
const raw = computed(() => JSON.stringify(props.analysis.result, null, 2))

const rows = computed<ColumnStatistic[]>(() => interpreted.value?.columns ?? [])
const skipped = computed(() => interpreted.value?.skipped ?? [])

// --- Table -----------------------------------------------------------------

/**
 * Built once in setup, never inside the table options: a fresh `features` or
 * `columns` reference throws away the memoised row models.
 *
 * `columnVisibilityFeature` is registered because which measures a result carries
 * is decided by the data rather than by the viewport — a `mean` request answers
 * with nulls for the other five measures, and six empty columns describe the
 * request instead of the answer. That is not something a CSS breakpoint can
 * express, which is the one case the responsive rule's `hidden md:table-cell`
 * trick does not cover.
 */
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic },
  columnVisibilityFeature
})

const helper = createColumnHelper<typeof features, ColumnStatistic>()

const columns = helper.columns([
  helper.accessor('column', { header: 'Column', meta: { tdClass: 'font-medium' } }),
  // Hidden below `md` and folded into the column cell there, so nothing is lost
  // on a phone — see the `#cell-column` slot.
  helper.accessor('kind', {
    header: 'Kind',
    meta: { thClass: 'hidden md:table-cell', tdClass: 'hidden md:table-cell' }
  }),
  helper.accessor('count', { header: 'Values' }),
  helper.accessor('nullCount', {
    header: 'Nulls',
    meta: { thClass: 'hidden sm:table-cell', tdClass: 'hidden sm:table-cell' }
  }),
  // One column per measure, declared from the schema's own list so a column id
  // cannot drift from the field it reads. All six always exist; visibility below
  // decides which are rendered.
  //
  // Formatted through `cell` rather than through a slot: these are numbers, and
  // the slot rule is about cells that need a click handler or daisyUI markup. A
  // measure the analysis did not compute is null, and an em dash says "not
  // reported" where a `0` would claim a value.
  ...ANALYSIS_MEASURES.map((measure) =>
    helper.accessor(measure.key, {
      header: measure.label,
      cell: (info) => {
        const value = info.getValue()
        return value === null || value === undefined ? '—' : formatMeasure(value)
      },
      meta: { tdClass: 'font-mono whitespace-nowrap' }
    })
  ),
  // Never sortable: a list of equally common values has no order to sort by.
  helper.accessor('mode', { header: 'Mode', enableSorting: false })
])

const table = useTable({
  features,
  columns,
  // The computed itself, never `.value` — that is what lets a new analysis reach
  // the table.
  data: rows,
  // The index is part of the id because column names are not unique: two columns
  // called `total` is an ordinary thing for a spreadsheet to hold, which is why
  // the API measures them by position rather than by name.
  getRowId: (row: ColumnStatistic, index: number) => `${index}:${row.column}`
})

/**
 * Which measure columns hold anything.
 *
 * Driven from the data rather than from `analysisType`, so a result stored by a
 * worker that reports a different mix of measures still renders exactly the ones
 * it computed. Only an explicit `false` hides a column, so the map names every
 * measure rather than only the empty ones.
 */
watch(
  interpreted,
  () => {
    const present = (key: keyof ColumnStatistic) =>
      rows.value.some((row) => row[key] !== null && row[key] !== undefined)

    table.setColumnVisibility({
      ...Object.fromEntries(
        ANALYSIS_MEASURES.map((measure) => [measure.key, present(measure.key)])
      ),
      // A mode is a list, so "present" means a non-empty one: `mode` requests
      // fill it and every other analysis type sends null.
      mode: rows.value.some((row) => row.mode?.length)
    })
  },
  { immediate: true }
)
</script>

<template>
  <div class="flex min-w-0 flex-col gap-4">
    <template v-if="interpreted">
      <!-- Vertical on a phone, where two stats side by side leave no room for
           either the label or the number, and horizontal from `sm`. -->
      <div class="stats stats-vertical w-full border border-base-300 sm:stats-horizontal">
        <div class="stat">
          <div class="stat-title">Rows</div>
          <div class="stat-value text-2xl">{{ formatCount(interpreted.rowCount) }}</div>
          <div class="stat-desc">analysed</div>
        </div>
        <div class="stat">
          <div class="stat-title">Columns</div>
          <div class="stat-value text-2xl">{{ formatCount(interpreted.columnCount) }}</div>
          <!-- The two numbers only differ when a column could not answer, and
               that difference is the whole reason `skipped` is reported. -->
          <div class="stat-desc">
            {{ formatCount(rows.length) }} measured<template v-if="skipped.length">
              · {{ formatCount(skipped.length) }} skipped</template
            >
          </div>
        </div>
      </div>

      <!-- A file of nothing but text columns has no mean, and that is an answer
           about the file rather than a failure: the request parsed, the file
           parsed, and every column is accounted for below.

           The viewport is bounded, so this one box owns both scrollbars: a
           summary is ten columns wide and a wide file is hundreds of rows deep,
           and an unbounded table puts its horizontal scrollbar under the last
           row — reachable only by scrolling past everything first. Bounding it
           also switches `pin-rows` on from decoration to the thing that keeps the
           headers in view while you scroll down. `svh`, not `vh`, so a phone's
           address bar collapsing does not change the height. -->
      <AppDataTable
        :table="table"
        size="sm"
        pin-rows
        viewport-class="max-h-[50svh] rounded-box border border-base-300"
        empty-message="No column could answer this analysis. Every one of them is listed below."
      >
        <!-- The kind column is hidden below `md`, so the column cell carries it
             there. Nothing is dropped on a phone, it just stacks. -->
        <template #cell-column="{ row }">
          <div class="font-medium break-words">{{ row.column }}</div>
          <div class="text-xs text-base-content/60 md:hidden">
            {{ row.kind }}<span class="sm:hidden"> · {{ formatCount(row.nullCount) }} null</span>
          </div>
        </template>

        <template #cell-kind="{ row }">
          <span class="badge badge-sm" :class="row.kind === 'numeric' ? 'badge-info' : 'badge-ghost'">
            {{ row.kind }}
          </span>
        </template>

        <!-- The measure columns need no slot: their `cell` already formats them,
             and a number is not something to hang a handler on. -->

        <!-- Several equally common values are all reported: picking one of them
             would be a coin toss shown as a fact. -->
        <template #cell-mode="{ row }">
          <div v-if="row.mode?.length" class="flex flex-wrap gap-1">
            <span v-for="(value, index) in row.mode" :key="`${index}:${value}`" class="badge badge-sm badge-ghost font-mono">
              {{ value }}
            </span>
          </div>
          <span v-else class="text-base-content/40">—</span>
        </template>
      </AppDataTable>

      <!-- Named rather than dropped, for the reason the API reports them: a
           result listing two of a file's five columns is indistinguishable from a
           broken parse unless it says what became of the other three. -->
      <div v-if="skipped.length" class="flex flex-col gap-2">
        <h4 class="flex items-center gap-2 text-sm font-semibold">
          <TriangleAlert class="size-4 shrink-0 text-warning" />
          {{ formatCount(skipped.length) }}
          {{ skipped.length === 1 ? 'column was' : 'columns were' }} skipped
        </h4>
        <ul class="list rounded-box bg-base-200">
          <!-- Two children, so the reason takes every pixel the column name does
               not: `list-row` is a grid and only its second child grows. -->
          <li v-for="entry in skipped" :key="entry.column" class="list-row items-start">
            <span class="shrink-0 font-mono text-sm break-words">{{ entry.column }}</span>
            <span class="min-w-0 text-sm break-words text-base-content/60">{{ entry.reason }}</span>
          </li>
        </ul>
      </div>
    </template>

    <!-- The payload is not the document this build knows how to render, which is
         expected rather than broken: the table's `analysis_type` is open text so a
         new statistic needs no migration, and this app may simply be older than
         the worker that stored it. Shown raw, because the answer is still here. -->
    <template v-else>
      <div role="status" class="alert alert-info alert-soft">
        <span class="min-w-0 break-words">
          This is a <span class="font-mono">{{ analysis.analysisType }}</span> result, which this app
          has no table for yet. The stored answer is below.
        </span>
      </div>
      <!-- Scrolls inside its own container, so a wide document cannot widen the
           page. `break-words` is not enough on its own: JSON has long unbroken
           runs and wrapping them would destroy the indentation that makes it
           readable. -->
      <div class="max-h-96 overflow-auto rounded-box bg-base-200 p-4">
        <pre class="text-xs"><code>{{ raw }}</code></pre>
      </div>
    </template>
  </div>
</template>
