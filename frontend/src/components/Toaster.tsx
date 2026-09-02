import { useEffect } from 'react'
import { CheckCircle, XCircle, X, AlertTriangle } from 'lucide-react'
import { useToastStore } from '../store/toast'
import { useI18n } from '../i18n'

export default function Toaster() {
  const { t } = useI18n()
  const toasts = useToastStore((s) => s.toasts)
  const dismiss = useToastStore((s) => s.dismiss)
  const confirmRequest = useToastStore((s) => s.confirmRequest)
  const resolveConfirm = useToastStore((s) => s.resolveConfirm)

  // Esc cancela o modal de confirmacao.
  useEffect(() => {
    if (!confirmRequest) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') resolveConfirm(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmRequest, resolveConfirm])

  return (
    <>
      {/* Stack de toasts */}
      <div
        className="fixed top-4 right-4 z-50 flex flex-col gap-2 w-full max-w-sm pointer-events-none"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((toast) => {
          const isError = toast.kind === 'error'
          return (
            <div
              key={toast.id}
              role={isError ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 rounded-lg border p-4 shadow-lg ${
                isError
                  ? 'border-red-200 bg-red-50 text-red-900'
                  : 'border-green-200 bg-green-50 text-green-900'
              }`}
            >
              {isError ? (
                <XCircle className="w-5 h-5 text-red-600 mt-0.5 flex-shrink-0" />
              ) : (
                <CheckCircle className="w-5 h-5 text-green-700 mt-0.5 flex-shrink-0" />
              )}
              <p className="flex-1 text-sm leading-snug break-words">{toast.message}</p>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label={t('common.closeNotification')}
                className="text-current/60 hover:text-current transition-colors flex-shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )
        })}
      </div>

      {/* Modal de confirmacao */}
      {confirmRequest && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => resolveConfirm(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-message"
            className="surface-panel w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-6">
              <AlertTriangle className="w-6 h-6 text-amber-600 mt-0.5 flex-shrink-0" />
              <p id="confirm-message" className="text-[var(--ink)] leading-snug">
                {confirmRequest.message}
              </p>
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="btn btn-secondary"
              >
                {confirmRequest.cancelLabel || t('common.cancel')}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => resolveConfirm(true)}
                className="btn btn-primary"
              >
                {confirmRequest.confirmLabel || t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
