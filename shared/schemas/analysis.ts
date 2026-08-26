import * as z from 'zod/mini'
import { Timestamp, timestamps } from './record'

/**
 * Single source of truth for the files the analysis page accepts. The drop zone
 * and the upload route that receives them both read from here, so the two can
 * never disagree about what is allowed.
 */

/**
 * The formats, as the API stores them: a lowercased extension without its dot.
 * The list the API's `FILE_FORMATS` carries, and the one its
 * `file_metadata_file_format_known` CHECK constraint repeats.
 */
export const ANALYSIS_FILE_FORMATS = ['csv', 'tsv', 'txt', 'xls', 'xlsx', 'json'] as const

/**
 * Doubles as the input's `accept` list, so the file picker offers exactly what
 * the schema will let through. Derived, so adding a format is one edit above.
 */
export const ANALYSIS_FILE_EXTENSIONS = ANALYSIS_FILE_FORMATS.map((format) => `.${format}`)

const MAX_KILOBYTES = 25

export const ANALYSIS_FILE_MAX_BYTES = MAX_KILOBYTES * 1024

/** The size limit as UI copy, so a message and the check cannot drift apart. */
export const ANALYSIS_FILE_MAX_LABEL = `${MAX_KILOBYTES} KB`

/** How many files may be uploaded in one batch. */
export const ANALYSIS_FILE_MAX_COUNT = 10

export const ANALYSIS_FILE_ACCEPT = ANALYSIS_FILE_EXTENSIONS.join(',')

/**
 * The extension is what we check, not the MIME type: browsers report
 * inconsistent — and for CSV exports often empty — types for the spreadsheet
 * formats this page is built around, so `z.mime()` would reject valid files.
 */
export const AnalysisFileSchema = z.file().check(
  z.refine((file) => file.size > 0, { error: 'That file is empty' }),
  z.maxSize(ANALYSIS_FILE_MAX_BYTES, {
    error: `File must be ${ANALYSIS_FILE_MAX_LABEL} or smaller`
  }),
  z.refine(
    (file) => ANALYSIS_FILE_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension)),
    { error: `Unsupported file type. Use ${ANALYSIS_FILE_EXTENSIONS.join(', ')}` }
  )
)

/**
 * A batch. The count rule belongs to the collection rather than to any single
 * file, so it lives here — the page parses the list it has assembled instead of
 * counting by hand, and the upload route will parse the same shape.
 */
export const AnalysisFileListSchema = z.array(AnalysisFileSchema).check(
  z.minLength(1, { error: 'Choose at least one file' }),
  z.maxLength(ANALYSIS_FILE_MAX_COUNT, {
    error: `Up to ${ANALYSIS_FILE_MAX_COUNT} files can be uploaded at once`
  })
)

/**
 * A ceiling for the whole multipart request, checked against `Content-Length`
 * before the upload route buffers a body. The batch limit above bounds the
 * files themselves; this bounds what an unbounded caller can make the server
 * hold in memory to find that out. The slack covers the multipart framing —
 * boundaries, per-part headers — around the files.
 */
export const ANALYSIS_UPLOAD_MAX_BODY_BYTES =
  ANALYSIS_FILE_MAX_BYTES * ANALYSIS_FILE_MAX_COUNT + 64 * 1024

/**
 * Where a stored file is in ingest. Uploading records the bytes and nothing
 * more, so a file starts at `uploaded` with its shape still unknown; whatever
 * parses it later moves it on.
 */
export const ANALYSIS_FILE_STATUSES = ['uploaded', 'parsing', 'ready', 'failed'] as const

/**
 * A stored file, as the API returns it. Metadata only — the bytes are fetched
 * separately, from `/api/files/{id}/content`.
 *
 * Everything from `rowCount` down is null until the file has been parsed, which
 * is why each is nullable rather than optional: the API always sends the key.
 */
export const FileRecordSchema = z.object({
  id: z.uuid(),
  fileName: z.string().check(z.minLength(1)),
  fileFormat: z.enum(ANALYSIS_FILE_FORMATS),
  fileSizeBytes: z.int().check(z.positive()),
  checksumSha256: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
  status: z.enum(ANALYSIS_FILE_STATUSES),
  errorMessage: z.nullable(z.string()),
  rowCount: z.nullable(z.int().check(z.nonnegative())),
  columnCount: z.nullable(z.int().check(z.positive())),
  hasHeader: z.nullable(z.boolean()),
  delimiter: z.nullable(z.string()),
  encoding: z.nullable(z.string()),
  sheetName: z.nullable(z.string()),
  ...timestamps
})

export const FileRecordListSchema = z.array(FileRecordSchema)

/**
 * What a batch delete submits. A JSON body rather than repeated query params,
 * so the ids are parsed as the array they are — the API's own route takes
 * `?id=&id=`, and the route here builds that from this.
 */
export const FileDeleteSchema = z.object({
  ids: z.array(z.uuid()).check(z.minLength(1, { error: 'Choose at least one file to delete' }))
})

/**
 * The statistics the analysis panel can ask for — one button apiece in
 * `AnalysisDrawer`, and the `analysisType` the queued message carries. Adding a
 * statistic is this one edit: the panel renders the list, and the route and the
 * message both validate against it.
 *
 * The members double as their own button labels, capitalised in CSS, so there is
 * no second list of display names to keep in step.
 */
export const ANALYSIS_TYPES = ['summary', 'mean', 'median', 'mode', 'variance'] as const

export const AnalysisTypeSchema = z.enum(ANALYSIS_TYPES)

/**
 * What the panel posts to ask for one statistic. The file is named in the path,
 * so only the type travels in the body.
 */
export const AnalysisRequestSchema = z.object({
  analysisType: AnalysisTypeSchema
})

/**
 * What the API answers a queued request with.
 *
 * The queue is the API's own: this app asks for an analysis over HTTP and never
 * speaks AMQP, so one publisher settles the queue's name, message shape and
 * durability in one place. This schema is only the reply's shape.
 *
 * Two of the four fields were decided upstream. `requestedAt` is stamped by the
 * API's handler rather than read from a browser clock, so a result cannot report
 * a negative latency; `messageId` is the id the worker logs and deduplicates on,
 * which is what ties one click to the result reported for it.
 */
export const AnalysisQueuedSchema = z.object({
  fileId: z.uuid(),
  analysisType: AnalysisTypeSchema,
  // `offset: true` for the reason `timestamps` gives in `record.ts`.
  requestedAt: z.iso.datetime({ offset: true }),
  // A `str` upstream rather than a UUID, so a string here: nothing renders it,
  // and a tighter rule would turn a change in how the API mints ids into a 502.
  messageId: z.string().check(z.minLength(1))
})

/**
 * The kind of analysis a *stored* row records, which is deliberately not
 * `AnalysisTypeSchema`.
 *
 * The API is narrow on the way in and permissive on the way to storage: its
 * request endpoint accepts the five statistics above and 422s anything else,
 * while the `analysis` table's `analysis_type` is open text so a worker that
 * learns to compute a box plot can store one without a migration. Reading the
 * table with the closed enum would turn that first `box_plot` row into a 502 on
 * a page that could have rendered it perfectly well, so this mirrors the
 * shape-only rule the API and the migration both apply — a slug, bounded, and no
 * vocabulary.
 */
export const StoredAnalysisTypeSchema = z
  .string()
  .check(z.minLength(1), z.maxLength(60), z.regex(/^[a-z][a-z0-9_]*$/))

/**
 * The payload column, exactly as wide as the API types it: `dict[str, Any]`
 * behind a single `jsonb_typeof(result) = 'object'` check.
 *
 * Nothing is claimed about the keys here on purpose — the worker decides the
 * document's shape, and re-describing it at this boundary would make the row fail
 * to parse the moment a new analysis stores something this file has not heard of.
 * `ColumnStatisticsResultSchema` below is the *interpretation* of one such
 * document, applied by the component that renders it and allowed to fail
 * without taking the row down with it.
 */
export const AnalysisPayloadSchema = z.record(z.string(), z.unknown())

/**
 * One stored analysis, as `GET /api/files/{id}/analyses` returns it.
 *
 * `messageId` is what ties a row back to the `AnalysisQueuedSchema` reply that
 * asked for it, which is the whole reason a page can queue an analysis and then
 * recognise the result when it lands.
 */
/**
 * A queue message's id, as the API bounds it. A string rather than a UUID for the
 * reason `AnalysisQueuedSchema` gives: ours are uuid4, but the API also accepts
 * ids from other publishers and falls back to a `sha256:<digest>` for a message
 * that arrives without one.
 */
export const MessageIdSchema = z.string().check(z.minLength(1), z.maxLength(120))

export const StoredAnalysisSchema = z.object({
  id: z.uuid(),
  fileId: z.uuid(),
  messageId: MessageIdSchema,
  analysisType: StoredAnalysisTypeSchema,
  result: AnalysisPayloadSchema,
  // Stamped by the publisher and by the worker respectively, so neither is one of
  // the row's own `timestamps`.
  requestedAt: Timestamp,
  completedAt: Timestamp,
  ...timestamps
})

export const StoredAnalysisListSchema = z.array(StoredAnalysisSchema)

/**
 * The list endpoint's one query parameter, narrowing the history to a single
 * kind. Optional rather than defaulted: an absent `analysisType` is "every kind",
 * which is not a value the parameter can carry.
 */
export const AnalysisListQuerySchema = z.object({
  analysisType: z.optional(StoredAnalysisTypeSchema)
})

/**
 * What arrives on `GET /api/files/{id}/analyses/events`, the file's live event
 * stream.
 *
 * Every notice is a nudge rather than a payload: it names what changed and the
 * client goes and fetches it. That is the whole design, and it is what makes the
 * channel safe to be lossy — a client that misses a notice, receives two, or
 * never connects at all is still correct, just slower, because the record is the
 * database and re-reading it is always available. There is no `id:` on the wire
 * and so no replay, which is why the page re-reads the list on every connect.
 *
 * The SSE `event:` name is the notice's own `kind`, so a listener can take the
 * analysis traffic and ignore the ingest traffic without parsing anything — and
 * the union below is discriminated on the same field.
 */

/**
 * The statuses an ingest notice can carry: the worker's three, not the file's
 * four.
 *
 * `uploaded` is missing on purpose. It is the state a file is in *before*
 * anything has looked at it, so there is no transition into it for the worker to
 * announce — which is why the API's `IngestStatus` is deliberately narrower than
 * the `status` on a file record.
 */
export const INGEST_NOTICE_STATUSES = ['parsing', 'ready', 'failed'] as const

export const IngestNoticeSchema = z.object({
  kind: z.literal('ingest'),
  fileId: z.uuid(),
  status: z.enum(INGEST_NOTICE_STATUSES)
})

/**
 * One analysis was stored. Ids and no result — `analysisId` is what to fetch, and
 * `messageId` is what lets the client that got a `messageId` back from its 202
 * recognise the answer to its own request among several in flight.
 */
export const AnalysisNoticeSchema = z.object({
  kind: z.literal('analysis'),
  fileId: z.uuid(),
  analysisId: z.uuid(),
  messageId: MessageIdSchema,
  analysisType: StoredAnalysisTypeSchema
})

/** Discriminated on `kind`, which is also the SSE event name that carried it. */
export const AnalysisStreamNoticeSchema = z.discriminatedUnion('kind', [
  IngestNoticeSchema,
  AnalysisNoticeSchema
])

/**
 * Whether a column's values are something the numeric statistics can be taken
 * of. `mode` is the one statistic that also means something for text, which is
 * why the API reports the distinction rather than leaving it to be assumed.
 */
export const COLUMN_KINDS = ['numeric', 'text'] as const

export const ColumnKindSchema = z.enum(COLUMN_KINDS)

/**
 * The measures a column statistic can carry, in the order a reader wants them:
 * where the values start and stop, then the middle, then the spread.
 *
 * Every one of them is nullable and the API sends all of them on every result —
 * a `mean` request answers with nulls for the other five — so this list is also
 * what lets the detail table hide the columns that hold nothing. `mode` is not
 * here because it is a list of strings rather than a number, and it is rendered
 * as its own column.
 */
export const ANALYSIS_MEASURES = [
  { key: 'minimum', label: 'Minimum' },
  { key: 'maximum', label: 'Maximum' },
  { key: 'mean', label: 'Mean' },
  { key: 'median', label: 'Median' },
  { key: 'stdDev', label: 'Std dev' },
  { key: 'variance', label: 'Variance' }
] as const

/**
 * One column's answer to one analysis type.
 *
 * The two counts are always present because they are what makes the rest
 * readable — a mean over three values and a mean over three thousand are not the
 * same claim. Every measure is `nullish` rather than nullable: the API leaves the
 * ones it was not asked for unset and dumps them as null, and a document stored
 * by an older worker may not carry the key at all.
 *
 * `z.number()` rejects NaN and Infinity, which is the right rule here — the
 * worker already maps an undefined measure (a mean of nothing, a sample variance
 * of one value) to null, so a non-finite number arriving would be a bug and not
 * a value to render.
 */
export const ColumnStatisticSchema = z.object({
  column: z.string(),
  kind: ColumnKindSchema,
  count: z.int().check(z.nonnegative()),
  nullCount: z.int().check(z.nonnegative()),
  minimum: z.nullish(z.number()),
  maximum: z.nullish(z.number()),
  mean: z.nullish(z.number()),
  median: z.nullish(z.number()),
  stdDev: z.nullish(z.number()),
  variance: z.nullish(z.number()),
  // A list, because a column can have several equally common values and picking
  // one of them would be a coin toss reported as a fact. Strings, because a mode
  // may be a number or a text value and one field cannot be both.
  mode: z.nullish(z.array(z.string()))
})

/**
 * A column the analysis could not speak to, and why. Rendered rather than
 * dropped for the reason the API reports it: a result listing two of a file's
 * five columns is indistinguishable from a broken parse unless it says what
 * became of the other three.
 */
export const SkippedColumnSchema = z.object({
  column: z.string(),
  reason: z.string().check(z.minLength(1))
})

/**
 * The one payload shape this app knows how to render: the per-column statistics
 * the worker computes for the five statistics above.
 *
 * Applied to `StoredAnalysisSchema.result` *after* the row has parsed, never as
 * part of it. A payload that does not match is a document written by a worker
 * this build has not met, and the panel falls back to showing it raw — which is
 * a good deal more useful than a 502 over a result that is perfectly valid
 * upstream.
 *
 * `columns` and `skipped` fall back to empty lists rather than being required.
 * The API sends both on every result, and being tolerant here costs nothing
 * while keeping a leaner future document renderable.
 */
export const ColumnStatisticsResultSchema = z.object({
  analysisType: StoredAnalysisTypeSchema,
  requestedAt: Timestamp,
  completedAt: Timestamp,
  rowCount: z.int().check(z.nonnegative()),
  columnCount: z.int().check(z.positive()),
  columns: z._default(z.array(ColumnStatisticSchema), []),
  skipped: z._default(z.array(SkippedColumnSchema), [])
})

export type AnalysisFile = z.infer<typeof AnalysisFileSchema>
export type AnalysisFileList = z.infer<typeof AnalysisFileListSchema>
export type FileRecord = z.infer<typeof FileRecordSchema>
export type AnalysisType = z.infer<typeof AnalysisTypeSchema>
export type AnalysisQueued = z.infer<typeof AnalysisQueuedSchema>
export type StoredAnalysis = z.infer<typeof StoredAnalysisSchema>
export type AnalysisNotice = z.infer<typeof AnalysisNoticeSchema>
export type IngestNotice = z.infer<typeof IngestNoticeSchema>
export type AnalysisStreamNotice = z.infer<typeof AnalysisStreamNoticeSchema>
export type ColumnStatistic = z.infer<typeof ColumnStatisticSchema>
export type ColumnStatisticsResult = z.infer<typeof ColumnStatisticsResultSchema>
/** The measure keys, so a table column id cannot drift from the schema field. */
export type AnalysisMeasure = (typeof ANALYSIS_MEASURES)[number]['key']
