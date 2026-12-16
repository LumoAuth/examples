// Only these fields reach the browser, never the tokens. Null when signed out.
export default defineEventHandler(event => ({ user: event.context.session?.user ?? null }))
