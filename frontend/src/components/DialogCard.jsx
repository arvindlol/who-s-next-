import { useDialogFocus } from '../hooks/useDialogFocus.js'

/**
 * The visible box of a modal dialog, with keyboard focus handled (see hooks/useDialogFocus.js).
 * Renders `as` (default `section`) with `aria-modal="true"`; every other prop is passed through,
 * so existing class names, roles and labels stay as they were.
 */
export default function DialogCard({ as = 'section', role = 'dialog', children, ...props }) {
  const ref = useDialogFocus()
  const Tag = as
  return (
    <Tag ref={ref} role={role} aria-modal="true" {...props}>
      {children}
    </Tag>
  )
}
