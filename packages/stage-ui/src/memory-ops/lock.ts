const queues = new Map<string, Promise<void>>()

export async function withMemoryLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks != null)
    return navigator.locks.request(name, fn)

  // Without Web Locks, serialize writers in this JavaScript context.
  const result = (queues.get(name) ?? Promise.resolve()).then(fn)
  const tail = result.then(() => {}, () => {})
  queues.set(name, tail)
  try {
    return await result
  }
  finally {
    if (queues.get(name) === tail)
      queues.delete(name)
  }
}
