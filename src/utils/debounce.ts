export function debounce<T extends (...args: any[]) => void>(fn: T, delay: number): T & { cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const debounced = function(this: any, ...args: any[]) {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn.apply(this, args), delay)
  } as T & { cancel(): void }
  debounced.cancel = () => { if (timer) clearTimeout(timer) }
  return debounced
}
