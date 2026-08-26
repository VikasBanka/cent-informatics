/**
 * The file's live event stream, proxied from the API to the browser.
 *
 * A pass-through like the routes beside it, and it has to be one for the same
 * reason they do: `apiBaseUrl` is server-only, deliberately outside
 * `runtimeConfig.public`, so the browser never reaches the service directly and
 * the service needs no CORS policy or public origin. An `EventSource` is no
 * exception to that just because the response stays open.
 *
 * What travels is notices, not results: `event: ingest` with a file's new status,
 * `event: analysis` with the id of one that has just been stored. This route does
 * not read them — it is a pipe, and the bytes are already the `text/event-stream`
 * framing the browser wants. Validation happens where a notice is acted on, in
 * the page, against `AnalysisStreamNoticeSchema`.
 *
 * Not `apiFetch`: that parses a JSON body and returns it whole, which for a
 * response with no end would buffer forever. Not `readUpstream` either, for the
 * same reason — there is no document here to validate, only a stream of them.
 */
export default defineEventHandler(async (event) => {
  const params = await getValidatedRouterParams(event, IdParams.safeParse)
  if (!params.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid file id',
      data: { messages: ['That is not a file this app can stream events for.'] }
    })
  }

  const { apiBaseUrl } = useRuntimeConfig(event)

  /**
   * Closing the browser's `EventSource` has to reach the API, or its hub keeps a
   * subscriber and a queue per abandoned panel: the API only unregisters when
   * *its* client disconnects, and its client is this route. Without this the
   * upstream response stays open for the life of the Nitro process.
   */
  const controller = new AbortController()
  event.node.req.on('close', () => controller.abort())

  let upstream: Response
  try {
    upstream = await fetch(`${apiBaseUrl}/files/${params.data.id}/analyses/events`, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal
    })
  } catch {
    // No response at all: the service is down or unreachable. Reported as a
    // status, which an `EventSource` sees as a failed connection and retries.
    throw createError({
      statusCode: 502,
      statusMessage: 'The informatics API is unreachable'
    })
  }

  // The status is still ours to choose here, which is the whole reason the API
  // checks the file *before* it starts streaming: once bytes are on the wire a
  // 404 can only arrive as a stream that ends. A 404 matters because
  // `EventSource` retries indefinitely on a dropped connection — reporting it as
  // a status is what lets the page stop rather than reconnect forever.
  if (!upstream.ok || !upstream.body) {
    throw createError({
      statusCode: upstream.status === 404 ? 404 : 502,
      statusMessage:
        upstream.status === 404
          ? 'That file is no longer stored'
          : 'The informatics API would not open the event stream'
    })
  }

  // Re-stated rather than copied from the upstream response: these are what keep
  // the stream a stream. `no-transform` and `X-Accel-Buffering` are the two that
  // matter in practice — a proxy that buffers or compresses an event stream makes
  // a working endpoint look dead.
  setResponseHeaders(event, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no'
  })

  return sendStream(event, upstream.body)
})
