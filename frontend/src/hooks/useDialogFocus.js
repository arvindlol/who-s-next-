import { useEffect, useRef } from 'react'

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** Focusable, visible elements inside `container`, in tab order. */
function focusableIn(container) {
  return [...container.querySelectorAll(FOCUSABLE)].filter(element => element.offsetParent !== null || element === document.activeElement)
}

/** True when `container` is the most recently opened modal dialog on the page. */
function isTopDialog(container) {
  const dialogs = document.querySelectorAll('[aria-modal="true"]')
  return dialogs[dialogs.length - 1] === container
}

/**
 * Keyboard focus for a modal dialog, as screen-reader and keyboard users expect:
 *  - on open, focus moves into the dialog (an element marked `data-autofocus`, else the first
 *    form field, else the dialog itself);
 *  - Tab and Shift+Tab stay inside the top-most dialog;
 *  - on close, focus returns to the element that opened the dialog.
 * Closing (Escape, backdrop click) stays with each dialog's own code.
 *
 * Usage: `const ref = useDialogFocus()` and `<section ref={ref} role="dialog" aria-modal="true" …>`.
 *
 * @returns {import('react').RefObject<HTMLElement>}
 */
export function useDialogFocus() {
  const ref = useRef(null)

  useEffect(() => {
    const container = ref.current
    if (!container) return undefined
    const opener = document.activeElement

    const preferred = container.querySelector('[data-autofocus]')
      || container.querySelector('input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])')
      || focusableIn(container)[0]
    if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1')
    ;(preferred || container).focus({ preventScroll: true })

    const onKeyDown = event => {
      if (event.key !== 'Tab' || !isTopDialog(container)) return
      const items = focusableIn(container)
      if (!items.length) {
        event.preventDefault()
        container.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!container.contains(active) || (event.shiftKey && active === first)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  return ref
}
