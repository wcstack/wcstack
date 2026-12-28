import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attributeCause, findAudioRoot } from "./AudioNodeShell.js";
import { reflectAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-voice poly="N">` — turns its subtree into a patch template.
 *
 * Outside a voice the graph is live and monophonic (last-note priority, legato,
 * optional glide). Inside one, the whole subtree is instantiated afresh per held
 * note, which is what makes "markup as patch template" cheap: polyphony costs a
 * `poly` attribute rather than a second copy of the patch.
 *
 * It deliberately declares no `static wcBindable`. `poly` is **structural** — a
 * change rebuilds the graph and cuts every sounding voice — so advertising it as
 * a bindable input would invite exactly the reactive write that should not
 * happen. Set it in markup, not from state. (A change that cuts sounding voices
 * is reported once per root, `[wcs/audio-voices-cut]`.)
 */
export class WcsVoice extends HTMLElement {
  static observedAttributes = ["poly"];

  /** Marks this element for the patch compiler (tag names are configurable). */
  readonly isAudioVoice = true;

  readonly patchKey: string;

  private static _next = 0;

  /** Set by the first `connectedCallback` (`attributeCause`). */
  private _connectedOnce = false;

  constructor() {
    super();
    this.patchKey = `v${++WcsVoice._next}`;
  }

  get poly(): number {
    const raw = this.getAttribute("poly");
    const n = raw === null ? NaN : parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : 8;
  }

  // Not a wc-bindable input, but a property all the same: `null` removes the
  // attribute (8), `undefined` restores the one in the markup, and neither is
  // written as a string (a stray "undefined" cost a rebuild for nothing).
  set poly(value: number | null | undefined) {
    reflectAttribute(this, "poly", value);
  }

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this._connectedOnce = true;
    findAudioRoot(this)?.requestRebuild({ element: this });
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    findAudioRoot(this)?.requestRebuild(attributeCause(this, name, this._connectedOnce));
  }
}
