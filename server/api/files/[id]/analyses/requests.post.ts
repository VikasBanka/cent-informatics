import * as z from 'zod/mini'
import { AnalysisQueuedSchema, AnalysisRequestSchema } from '#shared/schemas/analysis'

/**
 * Asks the API to queue one statistic for one stored file.
 *
 * A pass-through, and mirroring the API's own path so the two cannot be read as
 * different operations. Publishing used to be this app's job; it is the API's
 * now, which is why nothing here speaks AMQP — the browser posts here, this
 * forwards, and the broker stays behind one service.
 *
 * 202, not 201: nothing has been computed and there is nothing to fetch yet. The
 * body is the message the API published — the `requestedAt` its handler stamped
 * and the `messageId` the worker logs — so the result, reported separately once
 * the worker has computed it, can be matched to the click that asked for it.
 */

/**
 * Re-shapes the two failures the panel has words for.
 *
 * `apiFetch` puts a `HTTPException`'s prose in `statusMessage`, and the panel
 * reads `data.messages` — so without this a missing file and a broker that
 * refused the message would both surface as the panel's generic fallback. The
 * API's own text is dropped rather than forwarded: `No file with id 3f2a…` names
 * a row, not something the person who clicked can act on.
 */
function withPanelMessage(error: unknown) {
  const { statusCode } = error as { statusCode?: number }

  // The panel is opened from a list that may be minutes old, so the row behind
  // it can be gone by the time a button is pressed. That is a stale list rather
  // than something to retry.
  if (statusCode === 404) {
    return createError({
      statusCode: 404,
      statusMessage: 'That file is no longer stored',
      data: { messages: ['That file is no longer stored. Refresh the list and try again.'] }
    })
  }

  // The API reached the broker and it would not take the message. Nothing was
  // queued, so the same request can simply be made again.
  if (statusCode === 503) {
    return createError({
      statusCode: 503,
      statusMessage: 'The analysis queue is unreachable',
      data: { messages: ['Could not reach the analysis queue. Please try again.'] }
    })
  }

  return error
}

export default defineEventHandler(async (event) => {
  const params = await getValidatedRouterParams(event, IdParams.safeParse)
  if (!params.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid file id',
      data: { messages: ['That is not a file this app can analyse.'] }
    })
  }

  const body = await readValidatedBody(event, AnalysisRequestSchema.safeParse)
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid analysis request',
      data: z.flattenError(body.error).fieldErrors
    })
  }

  // The file is not looked up first: the API's handler does that before it
  // publishes, so checking here would be a second round trip to learn the same
  // thing a moment earlier — and a file deleted between the two calls would make
  // the check a lie anyway.
  let queued: unknown
  try {
    queued = await apiFetch(event, `/files/${params.data.id}/analyses/requests`, {
      method: 'POST',
      // Only the type: the file is named in the path, and `requestedAt` is the
      // API's to stamp.
      body: { analysisType: body.data.analysisType }
    })
  } catch (error) {
    throw withPanelMessage(error)
  }

  setResponseStatus(event, 202)
  return readUpstream(AnalysisQueuedSchema, queued)
})
