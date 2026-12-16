import type { FetchError } from 'ofetch'

/**
 * Loads data from an API route that needs a session. 401 goes to the sign-in,
 * and any other refusal shows the error page. The API route is the protection:
 * code in the browser only decides what to show.
 */
export async function useProtected<T>(path: string) {
  const nuxtApp = useNuxtApp()
  const { data, error } = await useFetch<T, FetchError<{ message?: string }>>(path)
  if (error.value) {
    const { statusCode = 500, data: body } = error.value
    if (statusCode === 401) await nuxtApp.runWithContext(() => navigateTo('/auth/login', { external: true }))
    else throw createError({ statusCode, message: body?.message, fatal: true })
  }
  return data
}
