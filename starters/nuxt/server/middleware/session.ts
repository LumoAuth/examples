// Runs before every page and API route. They read `event.context.session`.
export default defineEventHandler(async (event) => {
  event.context.session ??= await readSession(event)
})
