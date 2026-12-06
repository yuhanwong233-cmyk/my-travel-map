import './year-picker.css';

export function mountYearPicker(select) {
  const picker = document.createElement('div');
  picker.className = 'year-picker';
  picker.innerHTML = `
    <button type="button" class="year-trigger" aria-haspopup="menu" aria-expanded="false" aria-controls="year-choices">
      <span></span><svg viewBox="0 0 10 7" aria-hidden="true"><path d="m1.2 2 3.6 3.3L8.8 1.7"/></svg>
    </button>
    <div class="year-menu" id="year-choices" role="menu" aria-label="旅行年份" inert>
      <svg class="year-paper" viewBox="0 0 84 82" preserveAspectRatio="none" aria-hidden="true">
        <path d="M10 2.6 Q39 1.5 70 2.2 Q81 1.8 81.6 12 L82 60 Q82 69.7 73 70.2 L30 70.9 L17.7 79.4 L20 70.6 Q3 72.2 2.6 61 L2 16 Q1.8 3.7 10 2.6Z"/>
      </svg>
    </div>`;
  const trigger = picker.querySelector('.year-trigger');
  const menu = picker.querySelector('.year-menu');
  let items = [];
  function rebuildItems() {
    for (const old of items) old.remove();
    items = Array.from(select.options, option => {
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.tabIndex = -1;
      item.dataset.year = option.value;
      item.textContent = option.text;
      item.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 14 12" aria-hidden="true"><path d="m1.7 6.1 3.5 3.5q3-4.4 7-8"/></svg>');
      item.addEventListener('click', () => {
        if (select.value !== option.value) {
          select.value = option.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        setOpen(false, true);
      });
      menu.append(item);
      return item;
    });
  }
  function sync() {
    const signature = Array.from(select.options, o => o.value).join(',');
    if (signature !== items.map(i => i.dataset.year).join(',')) rebuildItems();
    trigger.querySelector('span').textContent = select.value;
    trigger.setAttribute('aria-label', '选择旅行年份，当前 ' + select.value + ' 年');
    for (const item of items) item.setAttribute('aria-checked', String(item.dataset.year === select.value));
  }
  function setOpen(open, focusTrigger = false) {
    if (focusTrigger) trigger.focus({ preventScroll: true });
    menu.inert = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) items[select.selectedIndex]?.focus({ preventScroll: true });
  }
  trigger.onclick = () => setOpen(menu.inert);
  picker.addEventListener('keydown', event => {
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape' && !menu.inert) {
      setOpen(false, true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      if (menu.inert) setOpen(true);
      else if (event.key === 'Home') items[0].focus();
      else if (event.key === 'End') items.at(-1).focus();
      else items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  document.addEventListener('pointerdown', event => {
    if (!menu.inert && !picker.contains(event.target)) setOpen(false);
  });
  picker.addEventListener('focusout', event => {
    if (event.relatedTarget && !picker.contains(event.relatedTarget)) setOpen(false);
  });
  sync();
  select.hidden = true;
  select.after(picker);
  return sync;
}
