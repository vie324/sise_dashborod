import Icon from '../../ui/Icon.jsx';

/** その場所まで送り、少しのあいだ枠を光らせる（id の要素には scroll-mt を付けておく） */
export function scrollToSection(id, { flash = true, block = 'start' } = {}) {
  const el = document.getElementById(id);
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block });
  if (flash) {
    el.classList.add('focus-flash');
    setTimeout(() => el.classList.remove('focus-flash'), 1800);
  }
  return true;
}

/**
 * 長い画面の目次。押すとその場所へ送る
 * @param {Array<{ id:string, label:string, icon?:string }|null|false>} items
 */
export default function SectionNav({ items }) {
  return (
    <nav aria-label="このページの目次" className="no-print scroll-x -mx-4 mb-3 flex gap-1.5 px-4 sm:mx-0 sm:px-0">
      {items.filter(Boolean).map((it) => (
        <button key={it.id} type="button" onClick={() => scrollToSection(it.id)}
          className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink-2 hover:border-line-strong hover:text-ink">
          {it.icon ? <Icon name={it.icon} size={13} className="text-muted" /> : null}{it.label}
        </button>
      ))}
    </nav>
  );
}
