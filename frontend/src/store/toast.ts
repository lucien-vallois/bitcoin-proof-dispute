import { create } from 'zustand'

export type ToastKind = 'success' | 'error'

export interface Toast {
  id: number
  kind: ToastKind
  message: string
}

interface ConfirmRequest {
  id: number
  message: string
  confirmLabel: string
  cancelLabel: string
  resolve: (ok: boolean) => void
}

interface ConfirmOptions {
  confirmLabel?: string
  cancelLabel?: string
}

interface ToastStore {
  toasts: Toast[]
  confirmRequest: ConfirmRequest | null
  push: (kind: ToastKind, message: string) => void
  success: (message: string) => void
  error: (message: string) => void
  dismiss: (id: number) => void
  confirm: (message: string, options?: ConfirmOptions) => Promise<boolean>
  resolveConfirm: (ok: boolean) => void
}

const TOAST_TTL = 5000
let nextId = 1

export const useToastStore = create<ToastStore>((set, get) => ({
  toasts: [],
  confirmRequest: null,

  push: (kind, message) => {
    const id = nextId++
    set((s) => ({ toasts: [...s.toasts, { id, kind, message }] }))
    setTimeout(() => get().dismiss(id), TOAST_TTL)
  },

  success: (message) => get().push('success', message),
  error: (message) => get().push('error', message),

  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  confirm: (message, options) =>
    new Promise<boolean>((resolve) => {
      set({
        confirmRequest: {
          id: nextId++,
          message,
          confirmLabel: options?.confirmLabel ?? '',
          cancelLabel: options?.cancelLabel ?? '',
          resolve,
        },
      })
    }),

  resolveConfirm: (ok) => {
    const req = get().confirmRequest
    if (!req) return
    req.resolve(ok)
    set({ confirmRequest: null })
  },
}))

// Atalhos imperativos para uso fora de componentes (callbacks, mutations).
export const toast = {
  success: (message: string) => useToastStore.getState().success(message),
  error: (message: string) => useToastStore.getState().error(message),
}

export const confirmDialog = (message: string, options?: ConfirmOptions) =>
  useToastStore.getState().confirm(message, options)
