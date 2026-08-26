import { FileRecordSchema } from '#shared/schemas/analysis'

/**
 * One stored file's metadata. The bytes are a separate route
 * (`[id]/content.get.ts`) — this is only what a page needs to name the file it is
 * showing analyses for.
 *
 * `/api/files` already returns every record, so a page holding the list needs
 * nothing from here. The analyses page is reached by its URL, which carries a
 * file id and no list, and asking for one record is a great deal less than
 * fetching all of them to find it.
 */
export default defineEventHandler(async (event) => {
  const params = await getValidatedRouterParams(event, IdParams.safeParse)
  if (!params.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid file id',
      data: { messages: ['That is not a file this app can show.'] }
    })
  }

  return readUpstream(FileRecordSchema, await apiFetch(event, `/files/${params.data.id}`))
})
