<script setup lang="ts">
import * as z from 'zod/mini'
import { ChartScatter, ChevronRight, Download, RefreshCw, X } from '@lucide/vue'
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable
} from '@tanstack/vue-table'
import {
  ANALYSIS_TYPES,
  AnalysisStreamNoticeSchema,
  FileRecordSchema,
  StoredAnalysisListSchema,
  type FileRecord,
  type StoredAnalysis
} from '#shared/schemas/analysis'

/**
 * Every analysis stored for one file, and the payload of whichever one is
 * selected.
 *
 * The two GETs the API added are what this page is: the list is polled with the
 * `messageId` a queued request handed back, which is what makes an analysis
 * outlive the worker's log, and the single-analysis route is what lets a result
 * be addressed on its own. Queueing lives here too — the drawer this page opens
 * is the same one the upload page opens — so one click ends in a visible answer
 * rather than in a toast and a manual refresh.
 */

const route = useRoute()

/**
 * The URL is a boundary like any other. A 404 rather than a 400 because a
 * malformed id is not a file that exists, which is what a reader of the page
 * needs to know — and `fatal` so it renders as the error page instead of as a
 * page with nothing on it.
 */
const params = z.object({ id: z.uuid() }).safeParse(route.params)
if (!params.success) {
  throw createError({ statusCode: 404, statusMessage: 'No such file', fatal: true })
}

const fileId = params.data.id

// --- The file --------------------------------------------------------------

/** Named in the header, and the record the drawer needs to queue against. */
const {
  data: file,
  error: fileError,
  refresh: refreshFile
} = await useFetch(`/api/files/${fileId}`, {
  transform: (payload) => {
    const parsed = FileRecordSchema.safeParse(payload)
    if (!parsed.success) {
      throw createError({ statusCode: 502, statusMessage: 'Malformed file record' })
    }
    return parsed.data
  }
})

/**
 * A file that is not stored is not a page.
 *
 * Left to the alert below, an unknown id renders as two stacked errors under an
 * empty table inviting you to run the first analysis on something that does not
 * exist. Only a 404 is treated this way: the service being unreachable or a
 * record that would not parse are transient and leave the page standing, because
 * the id in the URL is still good and a refresh may well fix it.
 */
if (fileError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'No such file', fatal: true })
}

// --- The analyses ----------------------------------------------------------

/** `null` is every kind — not a value the query parameter can carry. */
const typeFilter = ref<string | null>(null)

const {
  data: analyses,
  status,
  error: listError,
  refresh: refreshAnalyses
} = await useFetch(`/api/files/${fileId}/analyses`, {
  // A computed, so changing the filter re-fetches. `undefined` is dropped rather
  // than sent, which is what makes "every kind" the absence of a parameter.
  query: computed(() => ({ analysisType: typeFilter.value ?? undefined })),
  default: (): StoredAnalysis[] => [],
  transform: (payload) => {
    const parsed = StoredAnalysisListSchema.safeParse(payload)
    if (!parsed.success) {
      throw createError({ statusCode: 502, statusMessage: 'Malformed analysis list' })
    }
    return parsed.data
  }
})

/**
 * What the filter can offer: the five statistics that can be requested, plus any
 * other kind actually stored against this file.
 *
 * The second half matters because the API's list endpoint takes free text rather
 * than the request endpoint's closed set — a worker that has learned to compute a
 * box plot stores one, and a filter built only from `ANALYSIS_TYPES` could never
 * name it. Only ever grows from what is on screen, so a filter cannot offer a
 * kind that would return nothing.
 */
const filterableTypes = computed(() => {
  const stored = analyses.value.map((analysis) => analysis.analysisType)
  return [...new Set<string>([...ANALYSIS_TYPES, ...stored])]
})

// --- The result dialog -----------------------------------------------------

const resultDialog = useTemplateRef<HTMLDialogElement>('resultDialog')

/** Which analysis the dialog is showing. Only ever set by pressing View. */
const selectedId = ref<string | null>(null)

const selected = computed(
  () => analyses.value.find((analysis) => analysis.id === selectedId.value) ?? null
)

function view(analysis: StoredAnalysis) {
  selectedId.value = analysis.id
  resultDialog.value?.showModal()
}

/**
 * The dialog's subject can go out from under it — the filter narrowing to another
 * kind, or a notice from the stream prompting a re-read the row has left. A dialog
 * left open over nothing is worse than one that closed, so it closes.
 *
 * Nothing here ever *opens* it: a result that lands while you are waiting takes
 * its place at the top of the table and the waiting notice clears, and looking at
 * it is still a click. A dialog opening on its own because a message arrived is
 * not something the page should do.
 */
watch(selected, (analysis) => {
  if (!analysis) resultDialog.value?.close()
})

// --- The live event stream -------------------------------------------------

/**
 * The file's own SSE stream, which is what tells this page that something has
 * changed. Nothing here asks on a timer.
 *
 * Every notice is a nudge and not a payload — `analysis` carries the id of a
 * result, `ingest` a file's new status — so acting on one means re-reading. That
 * is what makes the channel safe to be lossy in the ways it documents: a notice
 * that arrives twice costs a redundant read, and one that never arrives is
 * recovered by the re-read on the next connect, because the record is the
 * database and not the stream.
 */

/** `messageId`s queued from this page whose result has not arrived yet. */
const awaiting = ref<string[]>([])

/**
 * Whether the stream is up. Surfaced because with no polling this is the only
 * thing that distinguishes "the worker is still working" from "this page stopped
 * being told anything" — a distinction the poll ceiling used to make badly, by
 * giving up after ninety seconds whether or not anything was wrong.
 */
const streamState = ref<'connecting' | 'open' | 'closed'>('connecting')

let stream: EventSource | null = null

/** Drops the ids the list can now account for. */
function reconcile() {
  awaiting.value = awaiting.value.filter(
    (messageId) => !analyses.value.some((analysis) => analysis.messageId === messageId)
  )
}

/**
 * One notice off the wire. The stream is a boundary like any other — these bytes
 * crossed a process and a network to get here — so it is parsed before it is
 * acted on, and an unreadable one is dropped rather than thrown: the connection
 * is still good, and the next notice may well be fine.
 */
function readNotice(data: string) {
  try {
    return AnalysisStreamNoticeSchema.safeParse(JSON.parse(data))
  } catch {
    return null
  }
}

onMounted(() => {
  // Client-only: `EventSource` does not exist during SSR, and a stream is not
  // something a rendered page can carry with it anyway.
  stream = new EventSource(`/api/files/${fileId}/analyses/events`)

  stream.onopen = async () => {
    streamState.value = 'open'
    // On *every* connect, not only the first. The channel emits no `id:` and so
    // offers no replay, which means whatever happened while it was down exists
    // only in the table — re-reading is how a reconnect gets back in step.
    await refreshAnalyses()
    reconcile()
  }

  stream.onerror = () => {
    // `EventSource` reconnects on its own after a dropped connection, and only
    // reaches CLOSED when it will not try again.
    streamState.value = stream?.readyState === EventSource.CLOSED ? 'closed' : 'connecting'
  }

  stream.addEventListener('analysis', async (message) => {
    const notice = readNotice(message.data)
    if (!notice?.success || notice.data.kind !== 'analysis') return

    await refreshAnalyses()
    // The row is now at the top of the table, which is where it belongs. Nothing
    // is opened: reading it is a click.
    reconcile()
  })

  stream.addEventListener('ingest', async (message) => {
    const notice = readNotice(message.data)
    if (!notice?.success || notice.data.kind !== 'ingest') return

    // The status badge and the row/column counts in the header are what this
    // changes, and `GET /files/{id}` is where the rest of the transition is.
    await refreshFile()
  })
})

// The connection outlives the component unless it is closed with it, and a page
// left behind holding an open stream keeps a subscriber on the API.
onScopeDispose(() => {
  stream?.close()
  stream = null
})

const toast = useTemplateRef<{ show: (message: string) => void }>('toast')
const drawer = useTemplateRef<{ open: (record: FileRecord) => void }>('drawer')

function analyze() {
  if (file.value) drawer.value?.open(file.value)
}

function onQueued(detail: { message: string; messageId: string; analysisType: string }) {
  toast.value?.show(detail.message)

  // Cleared, because a filter narrower than the request just made would hide the
  // very result being waited for — and a spinner beside a list that can never
  // show the answer is worse than no spinner at all.
  typeFilter.value = null

  // Recognising the answer to this click is what the notice's `messageId` is for.
  awaiting.value = [...new Set([...awaiting.value, detail.messageId])]
}

// --- Table -----------------------------------------------------------------

/**
 * Built once in setup, never inside the table options: a fresh `features` or
 * `columns` reference throws away the memoised row models. Sorting only — the
 * list is one file's history, so there is nothing to page.
 */
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic }
})

const helper = createColumnHelper<typeof features, StoredAnalysis>()

const columns = helper.columns([
  helper.accessor('analysisType', { header: 'Analysis' }),
  // An accessor function returning the parsed instant, not the ISO string: the
  // API's timestamps are timezone-aware, so two rows written under different
  // offsets sort correctly by number and not at all by text.
  helper.accessor((row) => Date.parse(row.requestedAt), {
    id: 'requestedAt',
    header: 'Requested',
    sortFn: 'basic'
  }),
  // A display column: no accessor, so it is never sortable. `w-0` shrinks it to
  // the button, which is what keeps the analysis column wide.
  helper.display({ id: 'actions', header: 'Actions', meta: { thClass: 'w-0' } })
])

const table = useTable({
  features,
  columns,
  // The ref itself, never `.value` — that is what lets `refresh()` reach the table.
  data: analyses,
  getRowId: (row: StoredAnalysis) => row.id
})
</script>

<template>
  <div class="flex flex-col gap-6">
    <!-- Scrolls inside itself if a file name outgrows the container, which is
         what keeps a long one from widening the page. -->
    <div class="breadcrumbs max-w-full text-sm">
      <ul>
        <li><NuxtLink to="/analysis">Analysis</NuxtLink></li>
        <li class="text-base-content/60">{{ file?.fileName ?? 'File' }}</li>
      </ul>
    </div>

    <!-- Stacked by default; the action only moves up beside the heading once
         there is room for it, so it is never a stranded half-width button. -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div class="min-w-0">
        <!-- `break-words`, not `truncate`: this is the page's subject, and a file
             name from the API can outrun any column. -->
        <h1 class="text-xl font-semibold break-words sm:text-2xl">
          {{ file?.fileName ?? 'Analyses' }}
        </h1>
        <div
          v-if="file"
          class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-base-content/60"
        >
          <span>{{ formatSize(file.fileSizeBytes) }} · {{ file.fileFormat.toUpperCase() }}</span>
          <span
            class="badge badge-sm"
            :class="{
              'badge-error': file.status === 'failed',
              'badge-success': file.status === 'ready',
              'badge-ghost': file.status === 'uploaded' || file.status === 'parsing'
            }"
          >
            {{ file.status }}
          </span>
          <!-- Only known once something has parsed the file. -->
          <span v-if="file.rowCount !== null && file.columnCount !== null">
            {{ formatCount(file.rowCount) }} rows · {{ formatCount(file.columnCount) }} columns
          </span>
        </div>
      </div>

      <div class="flex gap-2 sm:shrink-0">
        <a
          v-if="file"
          class="btn btn-ghost flex-1 sm:flex-none"
          :href="`/api/files/${file.id}/content`"
          :download="file.fileName"
          :aria-label="`Download ${file.fileName}`"
        >
          <Download />
          <span class="hidden sm:inline">Download</span>
        </a>
        <button
          type="button"
          class="btn btn-primary flex-1 sm:flex-none"
          :disabled="!file"
          @click="analyze"
        >
          <ChartScatter />
          Run analysis
        </button>
      </div>
    </div>

    <div v-if="fileError" role="alert" class="alert alert-error alert-soft">
      <span class="min-w-0 break-words">
        Could not load this file. It may no longer be stored.
      </span>
    </div>

    <div class="card card-border bg-base-100">
      <!-- The default `card-body` padding costs 3rem of a 360px screen, which is
           width the table needs more than the card needs breathing room. -->
      <div class="card-body gap-4 p-4 sm:p-6">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex min-w-0 items-center gap-2">
            <h2 class="card-title">Stored analyses</h2>
            <!-- Whether this page is still being told things. With nothing
                 polling, a quiet table means "no news" only while the stream is
                 up — so the state is shown rather than left to be assumed. The
                 dot is never the only carrier: each state has its own word. -->
            <span
              class="flex shrink-0 items-center gap-1 text-xs text-base-content/60"
              :title="
                streamState === 'open'
                  ? 'Results appear here as soon as the worker stores them.'
                  : 'Not receiving updates. Refresh to catch up.'
              "
            >
              <span
                class="status status-sm"
                :class="{
                  'status-success': streamState === 'open',
                  'status-warning': streamState === 'connecting',
                  'status-error': streamState === 'closed'
                }"
                aria-hidden="true"
              ></span>
              <!-- "Connecting" covers both the first connect and a reconnect,
                   which are the same state and the same wait. It is also what
                   SSR renders, since the stream is only opened on mount. -->
              {{
                streamState === 'open'
                  ? 'Live'
                  : streamState === 'connecting'
                    ? 'Connecting'
                    : 'Offline'
              }}
            </span>
          </div>
          <button
            type="button"
            class="btn btn-sm btn-ghost w-full sm:w-auto"
            :disabled="status === 'pending'"
            @click="refreshAnalyses()"
          >
            <RefreshCw class="size-4" />
            Refresh
          </button>
        </div>

        <!-- A radio group, because narrowing to one kind is what a radio group
             is: the browser then supplies the single-select behaviour, the
             arrow-key navigation and the `checked` semantics that a row of
             buttons would each need hand-wiring.
             A `<form>` with a real `type="reset"`, not a `v-model`-bound
             `filter-reset` radio: `filter` hides the unchosen options as soon as
             one is checked, so binding the reset to the `null` state would check
             it on first paint and collapse the whole control to a lone ×. Left
             unchecked, every option shows until one is picked — which is what
             "every kind" looks like. The `@reset` is what carries the browser's
             own reset back into the query.
             Scrolls sideways inside itself rather than wrapping into three rows
             on a phone. -->
        <div class="-mx-1 overflow-x-auto px-1 pb-1">
          <form class="filter" @reset="typeFilter = null">
            <input
              class="btn btn-sm btn-square"
              type="reset"
              value="×"
              aria-label="Show every kind"
            />
            <input
              v-for="analysisType in filterableTypes"
              :key="analysisType"
              v-model="typeFilter"
              class="btn btn-sm capitalize"
              type="radio"
              name="analysis-type-filter"
              :aria-label="analysisType.replace('_', ' ')"
              :value="analysisType"
            />
          </form>
        </div>

        <!-- Waiting is stated rather than implied by a table that has not
             changed: the request is queued, the worker computes separately, and
             there is nothing on screen to say so until the row arrives. It clears
             when the stream names this request's own `messageId`. -->
        <div v-if="awaiting.length" role="status" class="alert alert-info alert-soft">
          <span class="loading loading-spinner loading-sm shrink-0"></span>
          <span class="min-w-0 break-words">
            Waiting for
            {{ awaiting.length === 1 ? 'a queued analysis' : `${awaiting.length} queued analyses` }}
            to finish. The result appears here on its own.
          </span>
        </div>

        <div v-if="listError" role="alert" class="alert alert-error alert-soft">
          <span class="min-w-0 break-words">
            Could not load the analyses for this file. Please try again.
          </span>
        </div>

        <AppDataTable
          :table="table"
          :loading="status === 'pending' && !analyses.length"
          :empty-message="
            typeFilter
              ? `No ${typeFilter.replace('_', ' ')} has been computed for this file yet.`
              : 'No analyses yet. Run the first one to get started.'
          "
        >
          <!-- The actions column is labelled for screen readers only; a visible
               "Actions" heading would just widen the column. -->
          <template #header-actions>
            <span class="sr-only">Actions</span>
          </template>

          <!-- Two columns and the action, so nothing needs folding into a cell at
               a breakpoint: both fit at 360px as they are. -->
          <template #cell-analysisType="{ row }">
            <div class="font-medium capitalize">{{ row.analysisType.replace('_', ' ') }}</div>
          </template>

          <template #cell-requestedAt="{ row }">
            <AppTimestamp :value="row.requestedAt" />
          </template>

          <template #cell-actions="{ row }">
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              :aria-label="`Show the ${row.analysisType} of ${file?.fileName ?? 'this file'}`"
              @click="view(row)"
            >
              <span class="hidden sm:inline">View</span>
              <ChevronRight class="size-4" />
            </button>
          </template>
        </AppDataTable>
      </div>
    </div>

    <!-- The payload of the row whose View was pressed.
         A sheet on a phone and a centred box from `sm`, like every other dialog
         here. Wider than the default box because it holds a table of statistics
         rather than a form, and wider again on an ultra-wide screen — the same
         step-up the page column takes at `2xl`. Caps, never fixed widths. -->
    <dialog
      ref="resultDialog"
      class="modal modal-bottom sm:modal-middle"
      aria-labelledby="analysis-result-title"
    >
      <!-- `flex flex-col` plus `overflow-hidden`, and still no height of its own:
           `modal-box` already caps that, and turning it into a column with a
           `grow min-h-0` body is what moves the scrolling off the box and into
           the body. That is what keeps the header — and the close button in it —
           at the top instead of scrolling away with the content. -->
      <div class="modal-box flex max-w-5xl flex-col overflow-hidden 2xl:max-w-7xl">
        <!-- `v-if` on the content rather than on the dialog: a `<dialog>` that is
             removed from the DOM cannot be told to close, and the ref would be
             gone before the watcher above reached it. -->
        <template v-if="selected">
          <div class="flex shrink-0 items-start justify-between gap-3">
            <div class="min-w-0">
              <h3 id="analysis-result-title" class="text-lg font-bold capitalize">
                {{ selected.analysisType.replace('_', ' ') }}
              </h3>
              <!-- The file is not repeated: it is the page's own heading, and
                   this dialog only ever opens over it. -->
              <p class="text-sm text-base-content/60">
                Requested <AppTimestamp :value="selected.requestedAt" />
              </p>
            </div>
            <!-- The only close control, so it is a real button with a spelled-out
                 accessible name rather than a bare glyph. Esc and the backdrop
                 still close it too. -->
            <button
              type="button"
              class="btn btn-ghost btn-sm btn-square shrink-0"
              aria-label="Close analysis result"
              @click="resultDialog?.close()"
            >
              <X />
            </button>
          </div>

          <!-- The scrolling body. `min-h-0` because a flex item will not shrink
               below its content otherwise, and without it this grows instead of
               scrolling and pushes the header out of the box.
               Keyed on the analysis id, so opening a different row re-renders
               rather than patching one result's table with another's columns. -->
          <div class="min-h-0 grow overflow-auto pt-4">
            <AnalysisResult :key="selected.id" :analysis="selected" />
          </div>
        </template>
      </div>
      <form method="dialog" class="modal-backdrop">
        <button>close</button>
      </form>
    </dialog>

    <!-- The panel reports what it queued rather than showing it, so both it and
         the table above share the one toast. -->
    <AnalysisDrawer ref="drawer" @queued="onQueued" />
    <AppToast ref="toast" />
  </div>
</template>
