import { StoredAnalysisSchema } from '#shared/schemas/analysis'

/**
 * One stored analysis of one file, including its payload.
 *
 * Both ids travel, because upstream both ids are in the predicate: an analysis is
 * addressed *through* its file, and answering for another file's analysis would
 * make the path's own file id decorative. A 404 therefore covers a file that does
 * not exist, an analysis that does not exist, and an analysis belonging to a
 * different file — three cases a caller cannot act on differently.
 *
 * The list route beside this one already returns each row's `result` in full, so
 * a page that has the list needs nothing from here. This is the route for
 * addressing one result on its own: a link straight to a single analysis, or a
 * re-read of one that was queued after the list was fetched.
 */
export default defineEventHandler(async (event) => {
  const params = await getValidatedRouterParams(event, AnalysisParams.safeParse)
  if (!params.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid analysis id',
      data: { messages: ['That is not an analysis this app can show.'] }
    })
  }

  const analysis = await apiFetch(
    event,
    `/files/${params.data.id}/analyses/${params.data.analysisId}`
  )

  return readUpstream(StoredAnalysisSchema, analysis)
})
