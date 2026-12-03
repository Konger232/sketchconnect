import Icon from '../common/Icon'

/**
 * Capture's tools as a row of icon buttons (design doc, item 57): at the
 * top of the right panel, and at the top of the floating panel on a phone.
 * tools: [{ key, label, short, icon, disabled }]. A tool with no icon shows
 * "…". Its short name sits under the icon, always (user test, December 3,
 * 2026: on a phone there is no hover, so the icons had no names); the full
 * name is its accessible name. A tool with `dot` gets a small blue dot:
 * not opened yet (Capture invites exploring).
 */
export default function ToolRow({ tools, active, onPick }) {
  return (
    <div className="flex items-center justify-between gap-1 border-b border-sc-divider px-2 py-1.5" role="toolbar" aria-label="Tools">
      {tools.map((t, i) => (
        <button
          key={t.key}
          type="button"
          onClick={() => onPick(t.key)}
          disabled={t.disabled}
          aria-label={t.label}
          aria-pressed={active === t.key}
          title={t.label}
          className={`relative flex h-[52px] min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-[10px] transition-colors disabled:opacity-30 ${
            active === t.key ? 'bg-sc-border text-white' : 'text-sc-text2 hover:text-white'
          }`}
        >
          {t.icon ? <Icon name={t.icon} size={20} /> : <span className="flex h-5 items-center text-xl font-bold leading-none">…</span>}
          <span aria-hidden="true" className="text-[10px] font-medium leading-none">{t.short || t.label}</span>
          {t.dot && <span aria-hidden="true" className="absolute right-2 top-2 h-2 w-2 rounded-full bg-sc-guide" />}
        </button>
      ))}
    </div>
  )
}
