/**
 * `attachInternals()`, which happy-dom does not have: what a custom element that takes part in a form
 * says of itself. Without it such an element of the page throws as it is made, and does nothing.
 *
 * It keeps what the element says: its value goes with the form (`new FormData(form)`), its states are a
 * set (no selector finds them by `:state()`), its validity is what it was set to. A form does not ask it
 * whether it may be sent, nor does one tell it of a reset.
 */

/** What each element that takes part in a form goes there with, by element. */
const values = new WeakMap<Element, unknown>();

class ElementInternals {
  readonly states = new Set<string>();
  role: string | null = null;
  #element: HTMLElement;
  #flags: Record<string, boolean> = {};
  #message = "";

  constructor(element: HTMLElement) {
    this.#element = element;
  }

  get shadowRoot(): ShadowRoot | null {
    return this.#element.shadowRoot;
  }

  get form(): HTMLFormElement | null {
    const id = this.#element.getAttribute("form");
    return id === null ? this.#element.closest("form") : document.querySelector<HTMLFormElement>(`form[id=${JSON.stringify(id)}]`);
  }

  get labels(): readonly Element[] {
    const { id } = this.#element;
    return [...document.querySelectorAll("label")].filter((label) => (label.hasAttribute("for") ? id !== "" && label.getAttribute("for") === id : label.contains(this.#element)));
  }

  get willValidate(): boolean {
    return !this.#element.hasAttribute("disabled");
  }

  get validity(): Readonly<Record<string, boolean>> {
    return { ...this.#flags, valid: !Object.values(this.#flags).includes(true) };
  }

  get validationMessage(): string {
    return this.validity.valid ? "" : this.#message;
  }

  setFormValue(value: unknown): void {
    values.set(this.#element, value);
  }

  setValidity(flags: Record<string, boolean> = {}, message = ""): void {
    if (Object.values(flags).includes(true) && message === "") throw new TypeError("Failed to execute 'setValidity' on 'ElementInternals': The second argument should not be empty if one or more flags in the first argument are true.");
    this.#flags = { ...flags };
    this.#message = message;
  }

  checkValidity(): boolean {
    if (this.validity.valid) return true;
    this.#element.dispatchEvent(new Event("invalid", { cancelable: true }));
    return false;
  }

  reportValidity(): boolean {
    return this.checkValidity();
  }
}

/** `HTMLElement.prototype.attachInternals`, for a window. */
export function attachInternals(win: Window & typeof globalThis): (this: HTMLElement) => ElementInternals {
  const attached = new WeakSet<Element>();
  return function () {
    if (win.customElements.get(this.localName) === undefined || attached.has(this)) {
      throw new DOMException(`Failed to execute 'attachInternals' on 'HTMLElement': ${attached.has(this) ? "ElementInternals for the specified element was already attached" : "Unable to attach ElementInternals to non-custom elements"}.`, "NotSupportedError");
    }
    attached.add(this);
    return new ElementInternals(this);
  };
}

/** What the form's custom elements go with, by name. */
export function internalValues(form: HTMLFormElement): [string, unknown][] {
  return [...document.querySelectorAll("*")].flatMap((element): [string, unknown][] => {
    const value = values.get(element);
    const name = element.getAttribute("name");
    if (value === undefined || value === null || element.hasAttribute("disabled")) return [];
    const id = element.getAttribute("form");
    if ((id === null ? element.closest("form") : document.getElementById(id)) !== form) return [];
    // (a FormData goes in with the names it has)
    if (typeof value === "object" && Symbol.iterator in value) return [...(value as Iterable<[string, unknown]>)];
    return name === null || name === "" ? [] : [[name, value]];
  });
}
