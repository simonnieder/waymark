import { useSyncExternalStore } from "react"

export interface Store<T> {
  get: () => T
  set: (next: T | ((prev: T) => T)) => void
  subscribe: (fn: () => void) => () => void
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial
  const subs = new Set<() => void>()
  return {
    get: () => state,
    set(next) {
      const value = typeof next === "function" ? (next as (p: T) => T)(state) : next
      if (Object.is(value, state)) return
      state = value
      for (const fn of subs) fn()
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
}

export function useStore<T>(store: Store<T>): T
export function useStore<T, S>(store: Store<T>, select: (s: T) => S): S
export function useStore<T, S>(store: Store<T>, select?: (s: T) => S): T | S {
  const get = () => (select ? select(store.get()) : store.get())
  return useSyncExternalStore(store.subscribe, get, get)
}
