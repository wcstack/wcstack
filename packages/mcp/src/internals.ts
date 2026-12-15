/**
 * `attachInternals()`, which happy-dom does not have: what a custom element that takes part in a form
 * says of itself. Without it such an element of the page throws as it is made, and does nothing.
 *
 * It keeps what the element says: its value goes with the form (`new FormData(form)`), its states are a
 * set (no selector finds them by `:state()`), and while it is not valid the form is not sent. It is told
 * of a reset, and not of the form it comes into, nor of a `<fieldset disabled>`.
 */

/** What each element that takes part in a form goes there with, by element. */
const values = new WeakMap<Element, unknown>();
const attached = new WeakMap<Element, ElementInternals>();

class ElementInternals {
  readonly states = new Set<string>();
  role: string | null = null;
  #element: HTMLElement;
  #flags: Record<string, boolean> = {};
  #message = "";

  constructor(element: HTMLElement) {
    this.#element = element;
  }

  /** Refuses what only an element whose class says `static formAssociated = true` may do. */
  #check(member: string): void {
    if ((this.#element.constructor as { formAssociated?: unknown }).formAssociated === true) return;
    throw new DOMException(`Failed to execute '${member}' on 'ElementInternals': The target element is not a form-associated custom element.`, "NotSupportedError");
  }

  get shadowRoot(): ShadowRoot | null {
    return this.#element.shadowRoot;
  }

  get form(): HTMLFormElement | null {
    this.#check("form");
    const id = this.#element.getAttribute("form");
    return id === null ? this.#element.closest("form") : document.querySelector<HTMLFormElement>(`form[id=${JSON.stringify(id)}]`);
  }

  get labels(): readonly Element[] {
    this.#check("labels");
    const { id } = this.#element;
    return [...document.querySelectorAll("label")].filter((label) => (label.hasAttribute("for") ? id !== "" && label.getAttribute("for") === id : label.contains(this.#element)));
  }

  get willValidate(): boolean {
    this.#check("willValidate");
    return !this.#element.hasAttribute("disabled");
  }

  get validity(): Readonly<Record<string, boolean>> {
    this.#check("validity");
    return { ...this.#flags, valid: !Object.values(this.#flags).includes(true) };
  }

  get validationMessage(): string {
    return this.validity.valid ? "" : this.#message;
  }

  setFormValue(value: unknown): void {
    this.#check("setFormValue");
    values.set(this.#element, value);
  }

  setValidity(flags: Record<string, boolean> = {}, message = ""): void {
    this.#check("setValidity");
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

/** What an element of the page's own goes with its form as, when that is a text. */
export function formValueOf(element: Element): string | undefined {
  const value = values.get(element);
  return typeof value === "string" ? value : undefined;
}

/** `HTMLElement.prototype.attachInternals`, for a window. */
export function attachInternals(win: Window & typeof globalThis): (this: HTMLElement) => ElementInternals {
  return function () {
    if (win.customElements.get(this.localName) === undefined || attached.has(this)) {
      throw new DOMException(`Failed to execute 'attachInternals' on 'HTMLElement': ${attached.has(this) ? "ElementInternals for the specified element was already attached" : "Unable to attach ElementInternals to non-custom elements"}.`, "NotSupportedError");
    }
    const internals = new ElementInternals(this);
    attached.set(this, internals);
    return internals;
  };
}

/** A form as the page has it: happy-dom's methods are called on what stands behind that. */
function formOf(form: HTMLFormElement): HTMLFormElement {
  const proxy = Object.getOwnPropertySymbols(form).find(({ description }) => description === "proxy");
  return (proxy === undefined ? undefined : Reflect.get(form, proxy) as HTMLFormElement | undefined) ?? form;
}

/** The elements of the page's own that take part in a form. */
function partsOf(given: HTMLFormElement): Element[] {
  const form = formOf(given);
  return [...document.querySelectorAll("*")].filter((element) => {
    if (!attached.has(element) || (element.constructor as { formAssociated?: unknown }).formAssociated !== true) return false;
    const id = element.getAttribute("form");
    return (id === null ? element.closest("form") : document.getElementById(id)) === form;
  });
}

/** Asks the page's own elements in a form whether they are valid; each that is not hears of it (`invalid`). */
export function checkInternals(form: HTMLFormElement): boolean {
  return partsOf(form).filter((element) => !element.hasAttribute("disabled") && !(attached.get(element) as ElementInternals).checkValidity()).length === 0;
}

/** Tells the page's own elements in a form that it was reset. */
export function resetInternals(form: HTMLFormElement): void {
  for (const element of partsOf(form)) (element as { formResetCallback?(): void } & Element).formResetCallback?.();
}

/** What an element of the page's own says of its validity, or `undefined` for one that says nothing. */
export function internalValidity(element: Element): { readonly validity: Readonly<Record<string, boolean>>; readonly message: string } | undefined {
  const internals = attached.get(element);
  return internals === undefined ? undefined : { validity: internals.validity, message: internals.validationMessage };
}

/** What the form's custom elements go with, by name. */
export function internalValues(form: HTMLFormElement): [string, unknown][] {
  return partsOf(form).flatMap((element): [string, unknown][] => {
    const value = values.get(element);
    const name = element.getAttribute("name");
    if (value === undefined || value === null || element.hasAttribute("disabled")) return [];
    // (a FormData goes in with the names it has)
    if (typeof value === "object" && Symbol.iterator in value) return [...(value as Iterable<[string, unknown]>)];
    return name === null || name === "" ? [] : [[name, value]];
  });
}
