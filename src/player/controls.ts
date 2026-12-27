/** Мелочи интерфейса, общие для окошка расширения и панели в плеере. */

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & { attrs?: Record<string, string> } = {},
  ...children: Array<Node | string | null>
): HTMLElementTagNameMap[K] {
  const { attrs, ...rest } = props;
  const node = Object.assign(doc.createElement(tag), rest);
  for (const [name, value] of Object.entries(attrs ?? {})) node.setAttribute(name, value);
  node.append(...children.filter((child) => child !== null));
  return node;
}

export interface Toggle {
  row: HTMLLabelElement;
  input: HTMLInputElement;
}

/** Строка с выключателем справа. Нажимается вся строка. */
export function toggle(doc: Document, text: string, id: string, onChange: (on: boolean) => void): Toggle {
  const input = el(doc, 'input', { type: 'checkbox', className: 'toggle', id, attrs: { role: 'switch' } });
  input.addEventListener('change', () => onChange(input.checked));
  // Нажали мышью – не держим фокус, иначе следующий пробел переключит настройку, а не паузу.
  let byMouse = false;
  const row = el(doc, 'label', { className: 'row', htmlFor: id }, text, input);
  row.addEventListener('pointerdown', () => (byMouse = true));
  row.addEventListener('keydown', () => (byMouse = false));
  input.addEventListener('click', () => byMouse && setTimeout(() => input.blur()));
  return { row, input };
}

export interface Segments<T> {
  row: HTMLElement;
  set(value: T): void;
}

/** Строка с выбором одного из нескольких: всё видно сразу, раскрывать нечего. */
export function segments<T extends string | number>(doc: Document, text: string, options: ReadonlyArray<readonly [T, string]>, onChange: (value: T) => void): Segments<T> {
  const name = `choice-${text}`;
  const inputs = options.map(([value]) => {
    const input = el(doc, 'input', { type: 'radio', name, value: String(value) });
    input.addEventListener('change', () => onChange(value));
    return input;
  });
  const labels = options.map(([, title], index) => el(doc, 'label', {}, inputs[index]!, el(doc, 'span', { textContent: title })));
  const row = el(doc, 'div', { className: 'row' }, el(doc, 'span', { textContent: text }), el(doc, 'div', { className: 'segments', attrs: { role: 'radiogroup', 'aria-label': text } }, ...labels));
  return { row, set: (value) => options.forEach(([own], index) => (inputs[index]!.checked = own === value)) };
}
