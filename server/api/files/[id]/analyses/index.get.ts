import { AnalysisListQuerySchema, StoredAnalysisListSchema } from '#shared/schemas/analysis'

/**
 * Every analysis stored for one file, newest first.
 *
 * A pass-through, mirroring the API's own path so the two cannot be read as
 * different operations — the same shape as the `analyses/requests` route beside
 * it. Where that one queues work and answers 202 with nothing computed, this is
 * what makes an analysis outlive the worker's log: it is polled with the
 * `messageId` a 202 handed back, and the result is here once the worker has
 * finished.
 *
 * An empty list is the honest answer to three different questions — the file has
 * never been analysed, the worker has not finished yet, or the `analysisType`
 * filter matched nothing — and none of them is an error. A 404 is reserved for a
 * file that is not stored at all, which is the one case a caller can act on.
 */
export default defineEventHandler(async (event) => {
  const params = await getValidatedRouterParams(event, IdParams.safeParse)
  if (!params.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid file id',
      data: { messages: ['That is not a file this app can show analyses for.'] }
    })
  }

  // The filter is validated like every other value crossing the boundary, even
  // though it is only ever sent by our own page: the URL is the caller's to
  // write. Rejecting an unparseable one here rather than forwarding it is what
  // keeps the API from having to decide what `?analysisType=DROP` means.
  const query = await getValidatedQuery(event, AnalysisListQuerySchema.safeParse)
  if (!query.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid analysis filter',
      data: { messages: ['That is not a kind of analysis this app can filter by.'] }
    })
  }

  const analyses = await apiFetch(event, `/files/${params.data.id}/analyses`, {
    // `undefined` is dropped by ofetch rather than sent as a string, so an absent
    // filter is a request for every kind — which is what the API's own default
    // already is.
    query: { analysisType: query.data.analysisType }
  })

  return readUpstream(StoredAnalysisListSchema, analyses)
})
