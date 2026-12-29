// A page may only hold a handful of AudioContexts before browsers start
// refusing to create more, so every <wcs-audio> on a page shares one. The
// registry key is a `Symbol.for`, not a module-level variable, so two copies of
// this bundle (a version-mixed CDN page) still converge on a single context
// instead of quietly splitting the page's audio in two.
const SHARED = Symbol.for("@wcstack/audio.context");
/**
 * Default context provider: one lazily created, page-wide `AudioContext`.
 * Returns `null` where Web Audio is absent (SSR, or a browser without it) so the
 * caller can report `"unsupported"` instead of throwing.
 *
 * Resolved at call time, never cached in a field, so tests can swap the global
 * and an unsupported environment is reported honestly.
 */
function defaultCreateContext() {
    const registry = globalThis;
    const existing = registry[SHARED];
    if (existing)
        return existing;
    const Ctor = registry.AudioContext ?? registry.webkitAudioContext;
    if (!Ctor)
        return null;
    const ctx = new Ctor();
    registry[SHARED] = ctx;
    return ctx;
}
/**
 * Whether `defaultCreateContext()` would now create an `AudioContext` the
 * browser refuses to start: none exists yet, Web Audio is there, and the page
 * has had no user gesture (`navigator.userActivation.hasBeenActive`; where the
 * API is missing, assume none). Chromium and Firefox print a warning for such a
 * context, so `<wcs-audio>` waits for the gesture instead (4.17).
 *
 * False where Web Audio is absent: the caller should go on and report
 * `"unsupported"` at once rather than wait for a gesture that changes nothing.
 */
function contextAwaitsGesture() {
    const registry = globalThis;
    if (registry[SHARED])
        return false;
    if (!(registry.AudioContext ?? registry.webkitAudioContext))
        return false;
    return registry.navigator?.userActivation?.hasBeenActive !== true;
}
/** Drop the shared context (tests, and pages that tear everything down). */
function releaseSharedContext() {
    const registry = globalThis;
    delete registry[SHARED];
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/config-store.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * Shared configuration store helpers (`deepFreeze`, `deepClone`, `createConfigStore`)
 * used by @wcstack packages with `config`, `getConfig()`, and `setConfig()`.
 */
function deepFreeze(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
        deepFreeze(obj[key]);
    }
    return obj;
}
function deepClone(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    if (Array.isArray(obj))
        return obj.map((item) => deepClone(item));
    const clone = {};
    for (const key of Object.keys(obj)) {
        clone[key] = deepClone(obj[key]);
    }
    return clone;
}
/**
 * Creates a live mutable config store with cached frozen snapshot reads (`getConfig`)
 * and strict runtime option validation (`setConfig`).
 *
 * Undefined entries are ignored. Unknown options, wrong types (including `null` or
 * array/object mismatch), or unknown/non-string `tagNames` entries throw before
 * mutating any option.
 */
function createConfigStore(initial, label) {
    const _config = initial;
    let frozenConfig = null;
    const invalid = (key) => {
        throw new Error(`${label}: "${key}" is not one of its options, or not of the option's type.`);
    };
    return {
        config: _config,
        getConfig() {
            if (!frozenConfig) {
                frozenConfig = deepFreeze(deepClone(_config));
            }
            return frozenConfig;
        },
        setConfig(partialConfig) {
            const options = _config;
            const tags = _config.tagNames;
            const given = Object.entries(partialConfig).filter(([, value]) => value !== undefined);
            const givenTags = Object.entries(partialConfig.tagNames ?? {}).filter(([, tag]) => tag !== undefined);
            for (const [key, value] of given) {
                const current = options[key];
                if (!Object.hasOwn(options, key) || value === null || typeof value !== typeof current || Array.isArray(value) !== Array.isArray(current)) {
                    invalid(key);
                }
            }
            for (const [name, tag] of givenTags) {
                if (!Object.hasOwn(tags, name) || typeof tag !== "string")
                    invalid(`tagNames.${name}`);
            }
            for (const [key, value] of given) {
                if (key !== "tagNames") {
                    options[key] = value;
                }
            }
            for (const [name, tag] of givenTags)
                tags[name] = tag;
            frozenConfig = null;
        },
    };
}

const store = createConfigStore({
    tagNames: {
        audio: "wcs-audio",
        voice: "wcs-voice",
        osc: "wcs-osc",
        noise: "wcs-noise",
        biquad: "wcs-biquad",
        gain: "wcs-gain",
        delay: "wcs-delay",
        shaper: "wcs-shaper",
        env: "wcs-env",
        lfo: "wcs-lfo",
        analyser: "wcs-analyser",
    },
    createContext: defaultCreateContext,
}, "[@wcstack/audio] bootstrapAudio");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/audio","version":"5.4.0"};

/** Stable error codes for `<wcs-audio>`. */
const WCS_AUDIO_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    NotAllowed: "not-allowed",
    ContextError: "context-error",
};
/** Map an AudioContext error discriminator (`"unsupported"` or `Error.name`) to `WcsIoErrorInfo`. */
function deriveAudioErrorInfo(name, message) {
    if (name === "unsupported") {
        return { code: WCS_AUDIO_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (name === "NotAllowedError") {
        return { code: WCS_AUDIO_ERROR_CODE.NotAllowed, phase: "start", recoverable: true, message };
    }
    return { code: WCS_AUDIO_ERROR_CODE.ContextError, phase: "execute", recoverable: true, message };
}

/**
 * The ear-protection limiter each `<wcs-audio>` root puts between its master gain
 * and the destination, unless `limiter="off"` (4.17; it was a bare compressor with
 * only its threshold set, which let the README's 8-voice patch peak above 0 dBFS):
 *
 *   compressor → makeup compensation → soft clip (4x oversampled) → hard clip
 *
 * - **Compression from -18 dBFS**, 4:1, hard knee. A `DynamicsCompressorNode`
 *   adds an automatic makeup gain of `(1 / curve(1.0)) ^ 0.6` (Web Audio,
 *   "DynamicsCompressorNode" processing). With a hard knee the curve at 0 dBFS
 *   is `threshold * (1 - 1 / ratio)` dB, so the makeup is
 *   `-0.6 * threshold * (1 - 1 / ratio)` dB — +8.1 dB here, which would push a
 *   quiet patch louder than its gains say. The gain after the compressor takes it
 *   back out: a signal under the threshold leaves at the level it came in.
 *   (Chromium, Firefox and Safari share the compressor's code; measured exact in
 *   Chromium and Firefox.)
 * - **A ceiling at -6 dBFS** (amplitude 0.501). The compressor reacts in
 *   milliseconds, so an attack or a burst gets past it. A curve clamped to the
 *   ceiling and run without oversampling bounds every sample exactly; an
 *   oversampled clipper does not (its down-sampling filter rings past the clamp —
 *   measured +2.4 dB over it on a burst). So the soft stage, oversampled to keep
 *   the clipping it does free of aliasing, rounds the peaks off first, and the
 *   hard stage only trims the little the soft stage's filter lets past.
 */
/** Where compression starts, in dBFS. */
const LIMITER_THRESHOLD = -18;
/** The compression ratio above the threshold. */
const LIMITER_RATIO = 4;
/** -6 dBFS as an amplitude (a hair under 10^(-6/20)): no sample leaves the limiter above it. */
const LIMITER_CEILING = 0.501;
/** Where the soft stage starts to bend, as an amplitude (-9 dBFS). Below it the stage is transparent. */
const SOFT_KNEE = 0.355;
// Odd, so input 0 lands on a point (0 out: no offset).
const CURVE_POINTS = 2049;
/** The linear gain that cancels the compressor's automatic makeup gain. */
const MAKEUP_COMPENSATION = 10 ** ((0.6 * LIMITER_THRESHOLD * (1 - 1 / LIMITER_RATIO)) / 20);
let softCurve = null;
let hardCurve = null;
/** A WaveShaper curve over [-1, 1]; an input beyond it takes the end value, so the bound holds for any input. */
function makeCurve(shape) {
    // Backed by a plain ArrayBuffer so the type matches WaveShaperNode.curve.
    const curve = new Float32Array(new ArrayBuffer(CURVE_POINTS * Float32Array.BYTES_PER_ELEMENT));
    for (let i = 0; i < CURVE_POINTS; i++) {
        const x = (i / (CURVE_POINTS - 1)) * 2 - 1;
        curve[i] = Math.sign(x) * shape(Math.abs(x));
    }
    return curve;
}
/** Transparent up to the knee, then bends smoothly (slope 1 at the knee) towards the ceiling. */
function softClipCurve() {
    return softCurve ??= makeCurve((a) => a <= SOFT_KNEE
        ? a
        : SOFT_KNEE + (LIMITER_CEILING - SOFT_KNEE) * Math.tanh((a - SOFT_KNEE) / (LIMITER_CEILING - SOFT_KNEE)));
}
/** The identity, clamped to the ceiling. Linear interpolation between points never exceeds it. */
function hardClipCurve() {
    return hardCurve ??= makeCurve((a) => Math.min(a, LIMITER_CEILING));
}
/**
 * Build the limiter's stages, in signal order. They are not connected: the root
 * wires master → stages → destination, and rewires around them for `limiter="off"`.
 * The curves are shared: a WaveShaperNode copies the array it is given.
 */
function buildLimiter(ctx) {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = LIMITER_THRESHOLD;
    compressor.knee.value = 0;
    compressor.ratio.value = LIMITER_RATIO;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    const makeup = ctx.createGain();
    makeup.gain.value = MAKEUP_COMPENSATION;
    const soft = ctx.createWaveShaper();
    soft.curve = softClipCurve();
    soft.oversample = "4x";
    const hard = ctx.createWaveShaper();
    hard.curve = hardClipCurve();
    hard.oversample = "none";
    return [compressor, makeup, soft, hard];
}

const nodeKey = (n) => `${n.kind}#${n.key}@${n.id ?? ""}|${(n.out ?? []).join(",")}|${n.param ?? ""}` +
    `|${n.note ? 1 : 0}|${n.master ? 1 : 0}(${(n.children ?? []).map(nodeKey).join(" ")})`;
/**
 * Serialize everything about a patch that affects graph **topology** — kinds,
 * keys, ids, routing, nesting, voice templates — and deliberately nothing about
 * its **values**.
 *
 * That split is what makes `setPatch()` self-classifying: a patch differing only
 * in numbers produces the same key and is applied as a live update, while any
 * structural difference triggers a rebuild. Callers can therefore re-submit the
 * whole patch on any change without deciding which kind of change it was, and a
 * redundant re-submission is free (ADR-14 G5: idempotent `setPatch`).
 */
function structureKey(patch) {
    const nodes = patch.nodes.map(nodeKey).join(" ");
    const voices = (patch.voices ?? [])
        .map((v) => `voice#${v.key}*${v.poly}(${v.nodes.map(nodeKey).join(" ")})`)
        .join(" ");
    return `${nodes}||${voices}`;
}

/** A `<wcs-voice>` template plus the notes currently allocated from it. */
class VoiceAllocator {
    def;
    active = [];
    constructor(def) {
        this.def = def;
    }
    get poly() {
        return Math.max(this.def.poly, 1);
    }
    /** Notes still sounding — a released voice is no longer one of them. */
    get sounding() {
        return this.active.filter((a) => !a.released).length;
    }
    /** Voices still holding audio nodes, released-but-not-yet-reclaimed included. */
    get allocated() {
        return this.active.length;
    }
    add(allocation) {
        this.active.push(allocation);
    }
    /** Voices playing `note` that have not been released yet. */
    matching(note) {
        return this.active.filter((a) => a.note === note && !a.released);
    }
    /** Oldest sounding voice — the one note stealing takes when `poly` is full. */
    oldest() {
        return this.active.find((a) => !a.released);
    }
    /** Begin the release tail. `freeAt` is on the audio clock, never wall-clock. */
    release(allocation, t) {
        allocation.released = true;
        let tail = 0.08;
        if (allocation.gates.length > 0) {
            for (const gate of allocation.gates)
                gate.off(t);
            tail = Math.max(...allocation.gates.map((g) => g.release()), tail);
        }
        else {
            allocation.gain.gain.setTargetAtTime(0, t, tail / 3);
        }
        // setTargetAtTime approaches its target exponentially; three time constants
        // is ~95%, and the extra 0.3s covers the tail below audibility.
        allocation.freeAt = t + tail * 3 + 0.3;
    }
    /** Steal: a fast fade so the reused voice does not click. */
    steal(allocation, t) {
        allocation.released = true;
        allocation.gain.gain.cancelScheduledValues(t);
        allocation.gain.gain.setTargetAtTime(0, t, 0.01);
        allocation.freeAt = t + 0.08;
    }
    /** Reclaim every released voice whose tail has elapsed on the audio clock. */
    sweep(now) {
        for (const allocation of [...this.active]) {
            if (allocation.released && allocation.freeAt <= now)
                this.dispose(allocation);
        }
    }
    dispose(allocation) {
        for (const inst of allocation.instances.values())
            inst.dispose?.();
        try {
            allocation.gain.disconnect();
        }
        catch { /* already detached */ }
        const i = this.active.indexOf(allocation);
        if (i !== -1)
            this.active.splice(i, 1);
    }
    disposeAll() {
        for (const allocation of [...this.active])
            this.dispose(allocation);
    }
}

const num = (v, dflt) => {
    const n = typeof v === "number" ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : dflt;
};
const isModulator = (node) => node.param != null || node.kind === "lfo";
const isMasterTap = (node) => node.kind === "analyser" && node.master === true;
/** Parameter name → default. Only names listed here are AudioParams. */
const PARAM_DEFAULTS = {
    osc: { frequency: 440, detune: 0 },
    noise: {},
    biquad: { frequency: 1000, q: 1, gain: 0, detune: 0 },
    gain: { gain: 1 },
    delay: { time: 0.3, feedback: 0.3 },
    shaper: {},
    env: {},
    lfo: { rate: 5, depth: 10 },
    analyser: {},
};
/** Soft-clipping transfer curve; `k` is the drive amount. */
function shaperCurve(k) {
    const n = 1024;
    // Backed by a plain ArrayBuffer so the type matches WaveShaperNode.curve,
    // which does not accept a SharedArrayBuffer-backed view.
    const curve = new Float32Array(new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT));
    for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    return curve;
}
// One noise buffer per context: two seconds of white noise, looped. Regenerating
// it per voice would allocate a megabyte on every keypress.
const noiseBuffers = new WeakMap();
function noiseBuffer(ctx) {
    let buffer = noiseBuffers.get(ctx);
    if (!buffer) {
        buffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * 2)), ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++)
            data[i] = Math.random() * 2 - 1;
        noiseBuffers.set(ctx, buffer);
    }
    return buffer;
}
const base = (kind, node) => 
// glide / transpose are always present so the note-setting path needs no
// defaulting branch; only the oscillator ever changes them from 0.
({ key: node.key, kind, params: {}, nodes: [], glide: 0, transpose: 0 });
const BUILDERS = {
    osc(ctx, node) {
        const osc = ctx.createOscillator();
        osc.start();
        return {
            ...base("osc", node), osc, output: osc, sources: [osc], nodes: [osc],
            params: { frequency: osc.frequency, detune: osc.detune },
        };
    },
    noise(ctx, node) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer(ctx);
        src.loop = true;
        src.start();
        return { ...base("noise", node), output: src, sources: [src], nodes: [src] };
    },
    biquad(ctx, node) {
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        return {
            ...base("biquad", node), filter, input: filter, output: filter, nodes: [filter],
            params: { frequency: filter.frequency, q: filter.Q, gain: filter.gain, detune: filter.detune },
        };
    },
    gain(ctx, node) {
        const g = ctx.createGain();
        return { ...base("gain", node), input: g, output: g, nodes: [g], params: { gain: g.gain } };
    },
    delay(ctx, node) {
        const input = ctx.createGain();
        const delay = ctx.createDelay(5);
        const feedback = ctx.createGain();
        const wet = ctx.createGain();
        const dry = ctx.createGain();
        const output = ctx.createGain();
        input.connect(dry).connect(output);
        input.connect(delay);
        delay.connect(feedback).connect(delay);
        delay.connect(wet).connect(output);
        feedback.gain.value = 0.3;
        wet.gain.value = 0.5;
        dry.gain.value = 0.5;
        return {
            ...base("delay", node), input, output, wet, dry,
            nodes: [input, delay, feedback, wet, dry, output],
            params: { time: delay.delayTime, feedback: feedback.gain },
        };
    },
    shaper(ctx, node) {
        const shaper = ctx.createWaveShaper();
        shaper.curve = shaperCurve(20);
        shaper.oversample = "2x";
        return { ...base("shaper", node), shaper, input: shaper, output: shaper, nodes: [shaper] };
    },
    /**
     * ADSR envelope with two roles decided by the patch: in the chain (no `param`)
     * it is a VCA — a gain whose value follows the envelope. With `param` it is a
     * modulator — a constant source scaled by the same envelope.
     */
    env(ctx, node) {
        const g = ctx.createGain();
        g.gain.value = 0;
        const inst = {
            ...base("env", node),
            envParam: g.gain,
            adsr: { a: 0.01, d: 0.1, s: 0.7, r: 0.3, depth: 1 },
            nodes: [g],
        };
        if (isModulator(node)) {
            const src = ctx.createConstantSource();
            src.offset.value = 1;
            src.start();
            src.connect(g);
            inst.output = g;
            inst.sources = [src];
            inst.nodes.push(src);
        }
        else {
            inst.input = g;
            inst.output = g;
        }
        const adsr = inst.adsr;
        const param = inst.envParam;
        inst.gate = {
            on: (t, velocity) => {
                const peak = adsr.depth * velocity;
                param.cancelScheduledValues(t);
                param.setValueAtTime(param.value, t);
                param.linearRampToValueAtTime(peak, t + adsr.a);
                param.setTargetAtTime(peak * adsr.s, t + adsr.a, adsr.d / 3);
            },
            off: (t) => {
                param.cancelScheduledValues(t);
                param.setValueAtTime(param.value, t);
                param.setTargetAtTime(0, t, adsr.r / 3);
            },
            release: () => adsr.r,
        };
        return inst;
    },
    /** Always a modulator: `rate` in Hz, `depth` in the target parameter's units. */
    lfo(ctx, node) {
        const osc = ctx.createOscillator();
        const depth = ctx.createGain();
        osc.connect(depth);
        osc.start();
        return {
            ...base("lfo", node), osc, output: depth, sources: [osc], nodes: [osc, depth],
            params: { rate: osc.frequency, depth: depth.gain },
        };
    },
    analyser(ctx, node) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.85;
        // Keep the analyser on an always-pulled path: Chromium can silently drop an
        // edge into a sink-only AnalyserNode, notably one wired while the context is
        // still suspended. The keep-alive must terminate at `destination` — routing
        // it back through the master would close a feedback loop — and its gain of 0
        // means it carries no signal, so nothing bypasses the limiter.
        const mute = ctx.createGain();
        mute.gain.value = 0;
        analyser.connect(mute).connect(ctx.destination);
        return {
            ...base("analyser", node), analyser, input: analyser, output: analyser,
            nodes: [analyser, mute],
        };
    },
};
/** Non-AudioParam settings, applied at build time and on every live update. */
const PROPS = {
    osc: {
        type: (i, v) => { try {
            i.osc.type = (v ?? "sine");
        }
        catch { /* invalid type */ } },
        glide: (i, v) => { i.glide = Math.max(num(v, 0), 0); },
        transpose: (i, v) => { i.transpose = num(v, 0); },
    },
    noise: {},
    biquad: {
        type: (i, v) => { try {
            i.filter.type = (v ?? "lowpass");
        }
        catch { /* invalid type */ } },
    },
    gain: {},
    delay: {
        mix: (i, v) => {
            const mix = Math.min(Math.max(num(v, 0.5), 0), 1);
            i.wet.gain.value = mix;
            i.dry.gain.value = 1 - mix;
        },
    },
    shaper: {
        amount: (i, v) => { i.shaper.curve = shaperCurve(num(v, 20)); },
    },
    env: {
        attack: (i, v) => { i.adsr.a = Math.max(num(v, 0.01), 0.001); },
        decay: (i, v) => { i.adsr.d = Math.max(num(v, 0.1), 0.001); },
        sustain: (i, v) => { i.adsr.s = Math.min(Math.max(num(v, 0.7), 0), 1); },
        release: (i, v) => { i.adsr.r = Math.max(num(v, 0.3), 0.001); },
        depth: (i, v) => { i.adsr.depth = num(v, 1); },
    },
    lfo: {
        type: (i, v) => { try {
            i.osc.type = (v ?? "sine");
        }
        catch { /* invalid type */ } },
    },
    analyser: {
        fft: (i, v) => { try {
            i.analyser.fftSize = num(v, 2048);
        }
        catch { /* not a power of two */ } },
        smoothing: (i, v) => { i.analyser.smoothingTimeConstant = Math.min(Math.max(num(v, 0.85), 0), 1); },
    },
};
/** MIDI note number → frequency in Hz (A4 = 69 = 440 Hz). */
const midiToFreq = (note) => 440 * 2 ** ((note - 69) / 12);
/**
 * Retune an oscillator instance. `initial` writes the value directly (a fresh
 * voice must start in tune); later changes glide or step on the audio clock.
 */
function setOscNote(inst, freq, t, initial) {
    const param = inst.params.frequency;
    const target = freq * 2 ** (inst.transpose / 12);
    if (initial)
        param.value = target;
    else if (inst.glide > 0)
        param.setTargetAtTime(target, t, inst.glide / 3);
    else
        param.setValueAtTime(target, t);
}

const UNSUPPORTED = "unsupported";
const detailOf = (event) => event.detail;
/** The master level: a number in [0, 1]; outside it is clamped, and anything else is the default 0.8. */
const clampVolume = (value) => Math.min(1, Math.max(0, num(value, 0.8)));
/**
 * Headless Web Audio graph primitive.
 *
 * Takes a **patch** — a plain-object descriptor tree — and turns it into a live
 * audio graph. It never touches the DOM: `<wcs-audio>` walks the markup and
 * hands the result here, but the patch can equally be written by hand, which is
 * what makes this a real headless surface rather than a shell of the element.
 *
 * Two invariants from docs/architecture-hardening/14-handle-graph-wiring.md:
 *
 * - **G1** — the descriptor tree is the source of truth for topology. Topology
 *   is not a value: it is read at build time, never diffed as reactive state.
 * - **G2** — the `AudioNode`s are owned and disposed here and never cross the
 *   protocol boundary, exactly as `worker` / `websocket` / `broadcast` treat
 *   their handles. What is published is values: context state, voice count,
 *   warnings, error.
 *
 * Timing (ADR-14 G4): writes are accepted synchronously and the getters reflect
 * them at once, but **when a write becomes audible is not specified** — that
 * depends on the render quantum and the output latency. The effective value is
 * never read back.
 */
class AudioGraphCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "state", event: "wcs-audio:statechange", semantics: "state" },
            { name: "running", event: "wcs-audio:statechange", semantics: "state", getter: (e) => detailOf(e) === "running" },
            { name: "suspended", event: "wcs-audio:statechange", semantics: "state", getter: (e) => detailOf(e) === "suspended" },
            { name: "unsupported", event: "wcs-audio:statechange", semantics: "state", getter: (e) => detailOf(e) === UNSUPPORTED },
            { name: "voices", event: "wcs-audio:voices", semantics: "state" },
            { name: "noteOn", event: "wcs-audio:noteon", semantics: "event" },
            { name: "noteOff", event: "wcs-audio:noteoff", semantics: "event" },
            { name: "warnings", event: "wcs-audio:warnings", semantics: "state" },
            { name: "error", event: "wcs-audio:error", semantics: "state" },
            { name: "errorInfo", event: "wcs-audio:error-info-changed", semantics: "state" },
        ],
        commands: [
            { name: "resume", async: true },
            { name: "suspend", async: true },
            { name: "noteOn" },
            { name: "noteOff" },
            { name: "allNotesOff" },
        ],
    };
    _target;
    _createContext;
    _ctx = null;
    _master = null;
    /** The limiter's stages in signal order (`limiter.ts`); empty without a context. */
    _limiter = [];
    _masterTaps = [];
    _patch = null;
    _structureKey = null;
    _desired = new Map();
    _instances = new Map();
    _live = null;
    _allocators = [];
    _held = [];
    _volume = 0.8;
    _limiterEnabled = true;
    _state = "suspended";
    _voices = 0;
    _warnings = [];
    _error = null;
    _errorInfo = null;
    // Bumped by every resume()/suspend() and by dispose(): an in-flight transition
    // that settles after a newer one (or after teardown) must not publish.
    _gen = 0;
    // Bumped by every setPatch() and dispose(): a call that sees another number after an
    // event was replaced by a listener's.
    _patchCall = 0;
    // Warnings a build has found, told once it is complete (see _tellWarnings).
    _untold = [];
    _ready = Promise.resolve();
    constructor(options, target) {
        super();
        this._target = target ?? this;
        this._createContext = options?.createContext ?? defaultCreateContext;
    }
    // --- Observable getters ---
    get state() { return this._state; }
    get running() { return this._state === "running"; }
    get suspended() { return this._state === "suspended"; }
    get unsupported() { return this._state === UNSUPPORTED; }
    get voices() { return this._voices; }
    get warnings() { return this._warnings; }
    get error() { return this._error; }
    get errorInfo() { return this._errorInfo; }
    get ready() { return this._ready; }
    /** Sounding notes, released tails excluded. */
    get soundingVoices() {
        return this._allocators.reduce((n, a) => n + a.sounding, 0);
    }
    /** Voices still holding nodes, including tails not yet reclaimed. */
    get allocatedVoices() {
        return this._allocators.reduce((n, a) => n + a.allocated, 0);
    }
    /**
     * Whether a held note is sounding on the live (monophonic) graph, outside any
     * voice: a key is down and the live graph has an envelope or a `note`
     * oscillator it plays. Every note is held there too, so a patch whose notes
     * all go to `<wcs-voice>` has nothing on the live graph to sound.
     */
    get liveNoteHeld() {
        // A note is held only while a live graph exists: noteOn() pushes it with one
        // in hand, and _teardown() clears both.
        return this._held.length > 0 && (this._live.gates.length > 0 || this._live.noteOscs.length > 0);
    }
    // --- Lifecycle ---
    /**
     * Install a patch and start observing. Idempotent — re-submitting the same
     * structure only applies values.
     */
    observe(patch) {
        this.setPatch(patch);
        return this._ready;
    }
    /**
     * Release every node this Core built. The shared `AudioContext` is left alone:
     * other `<wcs-audio>` elements on the page are still using it.
     *
     * Not terminal. A later `observe()` / `setPatch()` rebuilds from scratch, so
     * an element that is detached and re-attached — or simply moved in the DOM —
     * comes back playing. `PermissionCore` treats its subscription the same way.
     *
     * What it changes is published (timing-and-firing-contract.md §22): `voices`
     * goes to 0, and `state` to `"suspended"` — a Core holding no context reads as
     * one that has not started yet. A route that removes `<wcs-audio>` keeps its
     * bindings for the way back, and they learn a value only from its event; and
     * since the Core stops listening to the shared context here, a `running` left
     * behind could not even follow it. The reconnect's `setPatch()` publishes the
     * context's real state again, an edge the same-value guard would otherwise eat.
     * `"unsupported"` stays: there was no context to let go of.
     */
    dispose() {
        this._gen++;
        this._teardown();
        const ctx = this._ctx;
        // Detach the shared context's listener: the context outlives this Core, so
        // leaving it attached would keep every disposed instance reachable.
        ctx?.removeEventListener?.("statechange", this._onContextState);
        for (const node of this._master ? [this._master, ...this._limiter] : []) {
            try {
                node.disconnect();
            }
            catch { /* already detached */ }
        }
        this._master = null;
        this._limiter = [];
        this._ctx = null;
        // Force the next setPatch() to rebuild rather than compare against a key
        // whose graph no longer exists.
        this._structureKey = null;
        this._patchCall++;
        this._publishVoices();
        // A listener of that event may have installed a patch again: the context is held,
        // and its state is told.
        if (this._ctx === null && this._state !== UNSUPPORTED)
            this._setState("suspended");
    }
    // --- Patch ---
    /**
     * Hand over the whole patch. Returns `true` when the topology changed and the
     * graph was rebuilt, `false` when only values were applied.
     *
     * A rebuild **cuts sounding voices** — that discontinuity is audible, and it
     * is why the structure key deliberately excludes numbers.
     */
    setPatch(patch) {
        const call = ++this._patchCall;
        if (!this._ensureContext())
            return false;
        // A listener of the context's state disposed, or installed a later patch.
        if (call !== this._patchCall)
            return false;
        this._patch = patch;
        const key = structureKey(patch);
        if (key === this._structureKey) {
            this._applyValues(patch);
            return false;
        }
        this._structureKey = key;
        this._seedDesired(patch);
        this._rebuild();
        return true;
    }
    /** Live parameter update: applies to every instance, sounding voices included. */
    setParam(key, name, value) {
        const v = num(value, NaN);
        if (!Number.isFinite(v))
            return;
        this._desiredFor(key).params.set(name, v);
        if (!this._ctx)
            return;
        for (const inst of this._instances.get(key) ?? []) {
            const param = inst.params[name];
            // A short ramp rather than a step: an instantaneous parameter jump is an
            // audible click.
            if (param)
                param.setTargetAtTime(v, this._ctx.currentTime, 0.02);
        }
    }
    /**
     * Live update of a non-AudioParam setting (`type`, `mix`, ADSR times, …).
     * `null` clears it: sounding instances and the ones built later get the
     * builder's default back.
     */
    setProp(key, name, value) {
        const desired = this._desiredFor(key).props;
        if (value === null)
            desired.delete(name);
        else
            desired.set(name, value);
        for (const inst of this._instances.get(key) ?? []) {
            PROPS[inst.kind]?.[name]?.(inst, value);
        }
    }
    /**
     * Master output level, in [0, 1]: a value outside is clamped, not refused, and
     * one that is not a number is the default 0.8. Desired only — the effective
     * gain is never read back.
     */
    setVolume(value) {
        this._volume = clampVolume(value);
        if (this._master && this._ctx) {
            this._master.gain.setTargetAtTime(this._volume, this._ctx.currentTime, 0.02);
        }
    }
    /** Toggle the ear-protection limiter. Rewires the master chain in place. */
    setLimiter(enabled) {
        if (this._limiterEnabled === enabled)
            return;
        this._limiterEnabled = enabled;
        this._wireMaster();
    }
    // --- Context ---
    /** Resume the shared context. Never rejects; failures land on `error`. */
    resume() {
        const ctx = this._ctx;
        if (!ctx || typeof ctx.resume !== "function")
            return Promise.resolve();
        const gen = ++this._gen;
        this._ready = ctx.resume().then(() => {
            // A listener of each event may have issued the next command, or disposed
            // (async-io-node-guidelines.md §3.3).
            if (gen !== this._gen)
                return;
            this._setError(null);
            if (gen !== this._gen)
                return;
            this._syncState();
            if (gen !== this._gen)
                return;
            // Chromium can drop an edge into a sink-only AnalyserNode that was wired
            // while the context was suspended. Re-kick the taps once it is running.
            this.rekickTaps();
        }, (error) => {
            if (gen !== this._gen)
                return;
            this._setError(this._messageOf(error), error?.name);
        });
        return this._ready;
    }
    /** Suspend the shared context. Never rejects. */
    suspend() {
        const ctx = this._ctx;
        if (!ctx || typeof ctx.suspend !== "function")
            return Promise.resolve();
        const gen = ++this._gen;
        this._ready = ctx.suspend().then(() => { if (gen === this._gen)
            this._syncState(); }, (error) => {
            if (gen !== this._gen)
                return;
            this._setError(this._messageOf(error), error?.name);
        });
        return this._ready;
    }
    /** Re-attach every master analyser tap (see `resume()`). */
    rekickTaps() {
        const master = this._master;
        if (!master)
            return;
        for (const tap of this._masterTaps) {
            try {
                master.disconnect(tap);
            }
            catch { /* not connected */ }
            master.connect(tap);
        }
    }
    // --- Notes ---
    noteOn(note, velocity = 1) {
        const ctx = this._ctx;
        if (!ctx)
            return;
        const t = ctx.currentTime;
        this.sweep(t);
        for (const allocator of this._allocators)
            this._voiceNoteOn(allocator, note, velocity, t);
        if (this._live) {
            this._held = this._held.filter((n) => n !== note);
            this._held.push(note);
            const freq = midiToFreq(note);
            for (const inst of this._live.noteOscs)
                setOscNote(inst, freq, t, false);
            for (const gate of this._live.gates)
                gate.on(t, velocity);
        }
        this._tellWarnings();
        this._publishVoices();
        if (this._ctx !== ctx)
            return; // a listener of those events disposed
        this._target.dispatchEvent(new CustomEvent("wcs-audio:noteon", { detail: { note, velocity }, bubbles: true }));
    }
    noteOff(note) {
        const ctx = this._ctx;
        if (!ctx)
            return;
        const t = ctx.currentTime;
        for (const allocator of this._allocators) {
            for (const allocation of allocator.matching(note))
                allocator.release(allocation, t);
        }
        if (this._live) {
            // Last-note priority: releasing the top note falls back to the one below
            // rather than cutting the line off (monophonic legato).
            const wasTop = this._held[this._held.length - 1] === note;
            this._held = this._held.filter((n) => n !== note);
            if (this._held.length === 0) {
                for (const gate of this._live.gates)
                    gate.off(t);
            }
            else if (wasTop) {
                const freq = midiToFreq(this._held[this._held.length - 1]);
                for (const inst of this._live.noteOscs)
                    setOscNote(inst, freq, t, false);
            }
        }
        this.sweep(t);
        this._publishVoices();
        if (this._ctx !== ctx)
            return; // a listener of that event disposed
        this._target.dispatchEvent(new CustomEvent("wcs-audio:noteoff", { detail: { note }, bubbles: true }));
    }
    allNotesOff() {
        const ctx = this._ctx;
        if (!ctx)
            return;
        const t = ctx.currentTime;
        for (const allocator of this._allocators)
            allocator.disposeAll();
        // No live graph yet: called from an event of the first setPatch().
        for (const gate of this._live?.gates ?? [])
            gate.off(t);
        this._held = [];
        this._publishVoices();
    }
    /** Reclaim released voices whose tail has elapsed on the audio clock. */
    sweep(now = this._ctx?.currentTime ?? 0) {
        for (const allocator of this._allocators)
            allocator.sweep(now);
    }
    // --- Analyser ---
    /**
     * Read an analyser node. Returns a **freshly allocated** array every call: the
     * producer never hands out a buffer it will later overwrite (producer snapshot
     * contract), so a consumer that retains a frame is safe.
     */
    sample(key, mode = "wave") {
        for (const inst of this._instances.get(key) ?? []) {
            if (!inst.analyser)
                continue;
            const analyser = inst.analyser;
            if (mode === "fft") {
                const data = new Uint8Array(analyser.frequencyBinCount);
                analyser.getByteFrequencyData(data);
                return data;
            }
            const data = new Uint8Array(analyser.fftSize);
            analyser.getByteTimeDomainData(data);
            return data;
        }
        return null;
    }
    // --- Internal: context ---
    _ensureContext() {
        if (this._ctx)
            return true;
        const ctx = this._createContext();
        if (!ctx) {
            this._setState(UNSUPPORTED);
            this._setError(UNSUPPORTED, UNSUPPORTED);
            return false;
        }
        this._ctx = ctx;
        this._master = ctx.createGain();
        this._master.gain.value = this._volume;
        // Ear protection, on by default: compression from -18 dBFS and a ceiling at
        // -6 dBFS, so stacking a chord cannot reach a painful level through
        // headphones (limiter.ts).
        this._limiter = buildLimiter(ctx);
        this._wireMaster();
        // Subscribed before the event: a listener that disposes there takes this off too.
        ctx.addEventListener?.("statechange", this._onContextState);
        this._syncState();
        return true;
    }
    _wireMaster() {
        const ctx = this._ctx;
        const master = this._master;
        if (!ctx || !master)
            return;
        for (const node of [master, ...this._limiter]) {
            try {
                node.disconnect();
            }
            catch { /* not connected */ }
        }
        // limiter="off" takes out every stage, the ceiling included: a measurement
        // reads the patch's own level.
        const stages = this._limiterEnabled ? this._limiter : [];
        stages.reduce((from, to) => from.connect(to), master).connect(ctx.destination);
        // Master taps hang off the master gain, so they survive the rewire above
        // only if re-attached.
        for (const tap of this._masterTaps)
            master.connect(tap);
    }
    _onContextState = () => { this._syncState(); };
    // Only called with a context in hand.
    _syncState() {
        this._setState(this._ctx.state);
    }
    _messageOf(error) {
        return typeof error?.message === "string" && error.message !== "" ? error.message : "Audio error";
    }
    // --- Internal: patch values ---
    _desiredFor(key) {
        let desired = this._desired.get(key);
        if (!desired)
            this._desired.set(key, (desired = { params: new Map(), props: new Map() }));
        return desired;
    }
    _walk(patch, visit) {
        const descend = (node) => {
            visit(node);
            for (const child of node.children ?? [])
                descend(child);
        };
        for (const node of patch.nodes)
            descend(node);
        for (const voice of patch.voices ?? [])
            for (const node of voice.nodes)
                descend(node);
    }
    _seedDesired(patch) {
        this._desired.clear();
        this._walk(patch, (node) => {
            const desired = this._desiredFor(node.key);
            for (const [name, value] of Object.entries(node.params ?? {}))
                desired.params.set(name, value);
            for (const [name, value] of Object.entries(node.props ?? {}))
                desired.props.set(name, value);
        });
    }
    _applyValues(patch) {
        this._walk(patch, (node) => {
            const desired = this._desiredFor(node.key);
            for (const [name, value] of Object.entries(node.params ?? {})) {
                if (desired.params.get(name) !== value)
                    this.setParam(node.key, name, value);
            }
            for (const [name, value] of Object.entries(node.props ?? {})) {
                if (desired.props.get(name) !== value)
                    this.setProp(node.key, name, value);
            }
        });
    }
    // --- Internal: graph ---
    _warn(message, node) {
        // Fresh array assigned before notifying (producer snapshot contract).
        this._warnings = [...this._warnings, { message, key: node.key }];
        this._untold.push(this._warnings);
    }
    // Called when the graph is built: a listener may play it, replace it or dispose. One
    // that builds again tells what is left here first, so the last told is the last found.
    _tellWarnings() {
        for (let told = this._untold.shift(); told; told = this._untold.shift()) {
            this._target.dispatchEvent(new CustomEvent("wcs-audio:warnings", { detail: told, bubbles: true }));
        }
    }
    _rebuild() {
        this._teardown();
        const master = this._master;
        const scope = this._buildScope(this._patch.nodes, master, null);
        this._live = scope;
        this._allocators = (this._patch.voices ?? []).map((def) => new VoiceAllocator(def));
        for (const tap of scope.masterTaps) {
            master.connect(tap);
            this._masterTaps.push(tap);
        }
        this._tellWarnings();
        this._publishVoices();
    }
    _teardown() {
        for (const allocator of this._allocators)
            allocator.disposeAll();
        const master = this._master;
        for (const tap of this._masterTaps) {
            try {
                master?.disconnect(tap);
            }
            catch { /* already gone */ }
        }
        this._masterTaps = [];
        if (this._live)
            for (const inst of this._live.instances.values())
                inst.dispose?.();
        this._live = null;
        this._allocators = [];
        this._held = [];
    }
    _createInstance(node) {
        const build = BUILDERS[node.kind];
        if (!build) {
            this._warn(`unknown node kind "${node.kind}"`, node);
            return null;
        }
        const inst = build(this._ctx, node);
        const desired = this._desired.get(node.key);
        for (const [name, dflt] of Object.entries(PARAM_DEFAULTS[node.kind])) {
            const param = inst.params[name];
            if (param)
                param.value = desired?.params.has(name) ? desired.params.get(name) : dflt;
        }
        for (const name of Object.keys(PROPS[node.kind])) {
            const value = desired?.props.get(name);
            if (value !== undefined)
                PROPS[node.kind][name](inst, value);
        }
        let set = this._instances.get(node.key);
        if (!set)
            this._instances.set(node.key, (set = new Set()));
        set.add(inst);
        inst.dispose = () => {
            set.delete(inst);
            for (const source of inst.sources ?? []) {
                try {
                    source.stop();
                }
                catch { /* already stopped */ }
            }
            for (const n of inst.nodes) {
                try {
                    n.disconnect();
                }
                catch { /* already detached */ }
            }
        };
        return inst;
    }
    /**
     * Build a graph from `nodes`, in two passes: instantiate along the nesting,
     * then resolve the id-based `out` / `param` wires (which may point forward).
     *
     * Inside a voice, audio leaving the voice is funneled through `dest` — the
     * per-voice gain — so note stealing can fade the whole voice at once instead
     * of clicking each node independently.
     */
    _buildScope(nodes, dest, voice) {
        const inVoice = voice !== null;
        const scope = {
            instances: new Map(), byId: new Map(), gates: [], noteOscs: [], masterTaps: [],
            defaultDestUsed: false, externalTargets: new Set(),
        };
        const wires = [];
        const lookup = (id) => scope.byId.get(id) ?? (inVoice ? this._live.byId.get(id) ?? null : null);
        const connectAudioTo = (inst, id, node) => {
            const target = lookup(id);
            if (!target?.input) {
                this._warn(`out="${id}": no reachable audio input with that id`, node);
                return;
            }
            if (inVoice && !scope.byId.has(id)) {
                // Leaving the voice: go through the per-voice gain so stealing can fade
                // this send along with everything else the voice produces.
                inst.output.connect(dest);
                scope.externalTargets.add(target.input);
            }
            else {
                inst.output.connect(target.input);
            }
        };
        const connectParamTo = (inst, spec, node) => {
            const dot = spec.indexOf(".");
            const target = lookup(spec.slice(0, dot));
            const param = target?.params?.[spec.slice(dot + 1)];
            if (!param) {
                this._warn(`"${spec}": no reachable AudioParam with that id.name`, node);
                return;
            }
            inst.output.connect(param);
        };
        const process = (node, parent) => {
            const inst = this._createInstance(node);
            if (!inst)
                return;
            scope.instances.set(node.key, inst);
            if (node.id)
                scope.byId.set(node.id, inst);
            const modulator = isModulator(node);
            const tap = isMasterTap(node);
            // Nesting is the signal chain — but a modulator or a master tap is not in
            // the chain, so it must not take the parent's audio.
            if (!modulator && !tap && parent?.output && inst.input)
                parent.output.connect(inst.input);
            if (modulator) {
                const spec = node.param;
                if (spec && spec.includes(".")) {
                    wires.push(() => connectParamTo(inst, spec, node));
                }
                else if (spec) {
                    const param = parent?.params?.[spec];
                    if (param)
                        inst.output.connect(param);
                    else
                        this._warn(`param="${spec}": parent has no such AudioParam`, node);
                }
                else if (!node.out?.length) {
                    this._warn(`modulator needs param (or out="id.param")`, node);
                }
            }
            if (inst.gate)
                scope.gates.push(inst.gate);
            if (node.kind === "osc" && node.note)
                scope.noteOscs.push(inst);
            if (tap)
                scope.masterTaps.push(inst.input);
            let chainChildren = 0;
            for (const child of node.children ?? []) {
                if (!isModulator(child) && !isMasterTap(child))
                    chainChildren++;
                process(child, inst);
            }
            for (const ref of node.out ?? []) {
                if (ref.includes("."))
                    wires.push(() => connectParamTo(inst, ref, node));
                else
                    wires.push(() => connectAudioTo(inst, ref, node));
            }
            // A leaf with no explicit routing goes to the destination: that is what
            // makes the simplest possible patch audible without any wiring at all.
            if (!modulator && !tap && inst.output && chainChildren === 0 && !node.out?.length) {
                inst.output.connect(dest);
                scope.defaultDestUsed = true;
            }
        };
        for (const node of nodes)
            process(node, null);
        for (const wire of wires)
            wire();
        return scope;
    }
    // --- Internal: voices ---
    _voiceNoteOn(allocator, note, velocity, t) {
        const ctx = this._ctx;
        for (const allocation of allocator.matching(note))
            allocator.release(allocation, t);
        // sounding >= poly guarantees at least one sounding voice to take.
        while (allocator.sounding >= allocator.poly)
            allocator.steal(allocator.oldest(), t);
        const gain = ctx.createGain();
        const scope = this._buildScope(allocator.def.nodes, gain, allocator);
        if (scope.defaultDestUsed)
            gain.connect(this._master);
        for (const target of scope.externalTargets)
            gain.connect(target);
        const freq = midiToFreq(note);
        // A voice with no `note` oscillator would be silent-but-allocated; treat
        // every oscillator as note-following so a minimal patch still plays.
        const followers = scope.noteOscs.length > 0
            ? scope.noteOscs
            : [...scope.instances.values()].filter((i) => i.kind === "osc");
        for (const inst of followers)
            setOscNote(inst, freq, t, true);
        const allocation = {
            note, instances: scope.instances, gates: scope.gates, gain,
            released: false, freeAt: Infinity,
        };
        if (scope.gates.length > 0) {
            gain.gain.value = 1;
            for (const gate of scope.gates)
                gate.on(t, velocity);
        }
        else {
            // No envelope in the patch: a 5ms fade-in stands in, so a gateless voice
            // cannot sustain forever and cannot click on attack.
            gain.gain.value = 0;
            gain.gain.setValueAtTime(0, t);
            gain.gain.linearRampToValueAtTime(velocity, t + 0.005);
        }
        allocator.add(allocation);
    }
    // --- Internal: state setters ---
    _setState(state) {
        if (this._state === state)
            return;
        this._state = state;
        this._target.dispatchEvent(new CustomEvent("wcs-audio:statechange", { detail: state, bubbles: true }));
    }
    _publishVoices() {
        const voices = this.soundingVoices;
        if (this._voices === voices)
            return;
        this._voices = voices;
        this._target.dispatchEvent(new CustomEvent("wcs-audio:voices", { detail: voices, bubbles: true }));
    }
    // errorInfo transitions with error (no same-value guard on a failure: a fresh object
    // is built per failure). Both are written before either is told.
    _setError(error, name) {
        const changed = this._error !== error;
        const info = error === null ? null : deriveAudioErrorInfo(name, error);
        if (this._errorInfo === null && info === null)
            return;
        this._error = error;
        this._errorInfo = info;
        if (changed)
            this._target.dispatchEvent(new CustomEvent("wcs-audio:error", { detail: error, bubbles: true }));
        // A listener of that event may have issued the next command: errorInfo is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._errorInfo !== info)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-audio:error-info-changed", { detail: info, bubbles: true }));
    }
}

const isPatchSource = (el) => typeof el.patchKind === "string";
const isVoice = (el) => el.isAudioVoice === true;
const isRoot = (el) => el.isAudioRoot === true;
/**
 * Direct graph children of `host`: descend through ordinary HTML (a `<div>`, a
 * `<label>`, whatever the page's layout needs) but stop at audio elements so
 * they can nest their own chains, and at a nested root so its patch stays its
 * own.
 *
 * This is what lets a patch be written inline among the controls that drive it
 * rather than in a separate, markup-shaped island.
 */
function graphChildren(host) {
    const found = [];
    const scan = (node) => {
        for (const child of Array.from(node.children)) {
            if (isPatchSource(child) || isVoice(child))
                found.push(child);
            else if (!isRoot(child))
                scan(child);
        }
    };
    scan(host);
    return found;
}
const splitRefs = (value) => {
    if (value === null)
        return undefined;
    const refs = value.trim().split(/\s+/).filter((r) => r !== "");
    return refs.length > 0 ? refs : undefined;
};
function describe(el) {
    const node = {
        kind: el.patchKind,
        key: el.patchKey,
    };
    const id = el.getAttribute("id");
    if (id !== null && id !== "")
        node.id = id;
    const params = el.patchParams();
    if (Object.keys(params).length > 0)
        node.params = params;
    const props = el.patchProps();
    if (Object.keys(props).length > 0)
        node.props = props;
    const out = splitRefs(el.getAttribute("out"));
    if (out)
        node.out = out;
    const param = el.getAttribute("param");
    if (param !== null && param !== "")
        node.param = param;
    if (el.hasAttribute("note"))
        node.note = true;
    if (el.hasAttribute("master"))
        node.master = true;
    const children = [];
    for (const child of graphChildren(el)) {
        // graphChildren only yields voices and patch sources, so anything that is
        // not a voice is describable. A voice can only be a template at the top
        // level of a patch: nesting one inside a chain has no meaning (which graph
        // would it instantiate into?).
        if (!isVoice(child))
            children.push(describe(child));
    }
    if (children.length > 0)
        node.children = children;
    return node;
}
/**
 * Walk the DOM below `root` and produce the patch describing it.
 *
 * The DOM is one authoring surface for a patch, not the patch itself: the
 * descriptor this returns is the thing the Core consumes, and it can equally be
 * written by hand (ADR-14 G1).
 */
function compilePatch(root) {
    const nodes = [];
    const voices = [];
    for (const child of graphChildren(root)) {
        if (isVoice(child)) {
            const el = child;
            voices.push({
                key: el.patchKey,
                poly: el.poly,
                nodes: graphChildren(child).filter(isPatchSource).map(describe),
            });
        }
        else {
            nodes.push(describe(child));
        }
    }
    return { nodes, voices };
}
/**
 * Attributes whose change alters topology rather than a value. Everything else
 * is a live update — see docs/audio-tag-design.md §5.
 */
const STRUCTURAL_ATTRIBUTES = ["id", "out", "param", "note", "master", "poly"];

// Chain tags render nothing themselves, but they must not swallow the layout of
// any UI nested inside them, so they take `display: contents`.
//
// The stylesheet is adopted into the element's own root node — not injected into
// `document.head`. Only `<wcs-head>` writes to the document head, and doing it
// here would both break inside a shadow root and leave residue a page never
// asked for.
const CSS = "wcs-audio{display:block}" +
    "wcs-voice,wcs-osc,wcs-noise,wcs-biquad,wcs-gain,wcs-delay," +
    "wcs-shaper,wcs-env,wcs-lfo,wcs-analyser{display:contents}";
const applied = new WeakSet();
/** Idempotent: repeated roots and repeated calls adopt the sheet exactly once. */
function applyNodeStyles(node) {
    const root = node;
    if (applied.has(root))
        return;
    const target = root;
    if (!Array.isArray(target.adoptedStyleSheets) || typeof CSSStyleSheet !== "function")
        return;
    try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(CSS);
        target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
        applied.add(root);
    }
    catch {
        // never-throw: an environment without constructable stylesheets simply gets
        // no default display rules; the graph still works.
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/upgrade-properties.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
function hasAccessorOnPrototype(target, name) {
    let proto = Object.getPrototypeOf(target);
    while (proto !== null) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (descriptor !== undefined) {
            return typeof descriptor.get === "function" || typeof descriptor.set === "function";
        }
        proto = Object.getPrototypeOf(proto);
    }
    return false;
}
// 属性になってしまったオブジェクトの入力（`files="[object File]"`）を、要素ごとに 1 回だけ言う。
// React 19 は定義前の要素にプロパティが無いのでオブジェクトを属性に書き、Vue の `.attr` も
// 書く。要素はその入力をプロパティでしか読まないので、何も受け取らず、何も言わなかった
// （docs/seam-apps.md、fw-inventory）。
const toldObjectAttribute = new WeakSet();
function warnObjectAttribute(element, name, value) {
    if (toldObjectAttribute.has(element))
        return;
    toldObjectAttribute.add(element);
    const tag = element.localName ?? "element";
    console.warn(`[wcs/input-as-attribute] <${tag}> has the attribute ${name}="${value}": an object was written as an ` +
        `attribute, so the element did not receive it. A framework does that when the property is set before the ` +
        `element's definition loads (React 19), or when told to (Vue's .attr). Load the definition before rendering, ` +
        `or assign the property through a ref (Vue: .prop). (Said once per element.)`, element);
}
/**
 * `connectedCallback` の先頭で呼ぶ。宣言済み input のうち upgrade 前の代入で
 * accessor をシャドウしている own プロパティを、delete → 再代入で setter に通し直す。
 *
 * - 冪等: 再代入は accessor を通るので own プロパティは残らず、2 回目以降は no-op。
 * - 宣言に `inputs` が無い要素、`wcBindable` を持たない要素では何もしない。
 * - 値の意味は変えない。今まで捨てられていた代入が届くようになる一方向の変化。
 * - 値が `[object …]` の属性（属性に書かれてしまったオブジェクトの入力）は、要素ごとに 1 回警告する。
 */
function upgradeProperties(element) {
    const declaration = element.constructor?.wcBindable;
    const inputs = declaration?.inputs;
    if (inputs === undefined)
        return;
    const getAttribute = element.getAttribute;
    for (const input of inputs) {
        const name = input.name;
        const attribute = typeof getAttribute === "function" ? getAttribute.call(element, name.toLowerCase()) : null;
        if (attribute !== null && attribute.startsWith("[object "))
            warnObjectAttribute(element, name, attribute);
        if (!Object.prototype.hasOwnProperty.call(element, name))
            continue;
        if (!hasAccessorOnPrototype(element, name))
            continue;
        const record = element;
        const value = record[name];
        delete record[name];
        record[name] = value;
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/css-states.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// CSS CustomStateSet (`:state()`) reflection helpers for wcstack I/O node Shells.
//
// Probed once in the constructor with never-throw semantics: `attachInternals`
// is absent in happy-dom / older environments, and pre-125 Chromium rejects
// non-dashed state names from `states.add()`. Either case disables reflection
// silently while keeping the component functional.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/css-states.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/cssStates.ts). Those copies are generated — do not edit them.
/**
 * Attach `ElementInternals` and verify `CustomStateSet` write support.
 * Returns `null` when unavailable or rejected (never throws).
 */
function attachCssStates(element) {
    try {
        if (typeof element.attachInternals !== "function")
            return null;
        const internals = element.attachInternals();
        internals.states.add("wcs-probe");
        internals.states.delete("wcs-probe");
        return internals;
    }
    catch {
        return null;
    }
}
/**
 * Reflect wc-bindable custom events into `ElementInternals.states` (`:state()`)
 * and, when `debug-states` is present, mirror them to `data-wcs-state-*` attributes.
 */
function wireCssStates(element, internals, map) {
    if (internals === null)
        return;
    const states = internals.states;
    for (const [event, toStates] of Object.entries(map)) {
        element.addEventListener(event, (e) => {
            const debug = element.hasAttribute("debug-states");
            for (const [name, on] of Object.entries(toStates(e.detail))) {
                try {
                    if (on) {
                        states.add(name);
                    }
                    else {
                        states.delete(name);
                    }
                }
                catch { /* never-throw */ }
                if (debug)
                    element.toggleAttribute(`data-wcs-state-${name}`, on);
            }
        });
    }
}
/**
 * Return a snapshot array of active CSS custom states (debug-only; never exposes
 * the live `CustomStateSet`).
 */
function readDebugStates(internals) {
    return internals ? [...internals.states] : [];
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/input-attribute.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// 属性へ反映する wc-bindable 入力の producer 側（SPEC-extensions § Producer guidance for inputs の P1〜P3）。
// 入力の setter は属性をこの 2 関数で書く。それで次が揃う:
//   - `undefined` は「値が無い」（P1）: 属性を、この関数で最初に書く前の状態 — マークアップに書かれた値、
//     無ければ属性なし（= その入力の文書化した既定値）— へ戻す。applier プロファイルを宣言する binder は
//     値の後の `undefined` を書き（A2）、React 19 も書き、直接の代入でも届く。
//   - `null` はクリア（P2）: 属性なし、つまり文書化した既定値。
//   - どちらも文字列 "undefined" / "null" として属性に入らない。
//
// 「最初に書く前」は、その最初の書き込みのときに読む（遅延）。upgrade 前に代入されたプロパティは
// connectedCallback の upgradeProperties() が通し直すので、そのときにはパーサが書いた属性が揃っている。
// 要素自身が setter を通さずに書いた属性は、最初の書き込みより前なら「最初の状態」に含まれる。
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/input-attribute.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/inputAttribute.ts). Those copies are generated — do not edit them.
const initialAttributes = new WeakMap();
/** The attribute as it stood before the first write through these helpers. */
function initialAttribute(el, name) {
    let byName = initialAttributes.get(el);
    if (byName === undefined) {
        byName = new Map();
        initialAttributes.set(el, byName);
    }
    if (!byName.has(name))
        byName.set(name, el.getAttribute(name));
    return byName.get(name);
}
function writeAttribute(el, name, value) {
    if (value === null)
        el.removeAttribute(name);
    else
        el.setAttribute(name, value);
}
/**
 * A value attribute. `value` is written as `String(value)`; `null` removes the attribute;
 * `undefined` restores the attribute the element started with.
 */
function reflectAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value === null ? null : String(value));
}

/** Tag names of every element whose presence changes the graph's topology. */
const AUDIO_TAG_RE = /^(WCS-OSC|WCS-NOISE|WCS-BIQUAD|WCS-GAIN|WCS-DELAY|WCS-SHAPER|WCS-ENV|WCS-LFO|WCS-ANALYSER|WCS-VOICE)$/;
const isAudioElement = (node) => {
    const el = node;
    if (el.patchKind !== undefined || el.isAudioVoice === true)
        return true;
    // Not upgraded yet (autoloader, code-split, or a not-yet-registered tag):
    // fall back to the tag name so a patch pasted in as HTML still rebuilds.
    return typeof el.tagName === "string" && AUDIO_TAG_RE.test(el.tagName);
};
/**
 * `[wcs/audio-voices-cut]`: what changed, how many voices it cut, and the fix.
 * The fix differs with the cause: a structural attribute is written in the
 * markup, not bound; an audio tag stays in place rather than under `if:` / `for:`.
 */
const voicesCutWarning = (root, cause, voices) => {
    const tag = cause ? `<${cause.element.localName}>` : "";
    const what = cause === null ? "A change to the patch's structure"
        : cause.attribute !== undefined ? `Changing "${cause.attribute}" on ${tag}`
            : `${cause.removed ? "Removing" : "Adding"} ${tag}`;
    const fix = cause === null
        ? "Structure is declared, not bound: the audio tags and their id, out, param, note, master and poly attributes describe the graph. " +
            "Bind the live values instead (frequency, gain, type, mix, attack, …), which change without a rebuild, and keep audio tags out of if: / for:."
        : cause.attribute !== undefined
            ? `"${cause.attribute}" is structural, like id, out, param, note, master and poly: write it in the markup, do not bind it. ` +
                "Bind the live values instead (frequency, gain, type, mix, attack, …): they change without a rebuild, sounding voices included."
            : "The audio tags are the patch's structure: keep them in place (not under if: or for:) and switch or silence a chain " +
                "with live values instead (a gain's gain, an oscillator's type).";
    return `[@wcstack/audio] [wcs/audio-voices-cut] ${what} rebuilt the graph of <${root}> and cut ${voices} sounding ` +
        `voice${voices === 1 ? "" : "s"}. ${fix} To change the structure on purpose, call allNotesOff first. (Said once per <${root}>.)`;
};
/**
 * `<wcs-audio>` — the root of a patch.
 *
 * Owns the graph's lifecycle: it walks its own markup into a patch descriptor,
 * hands that to the Core, and publishes the graph's observable state back out.
 * Everything below it is a descriptor; every `AudioNode` lives in the Core.
 *
 * Rebuild policy (ADR-14 G5): a change to a numeric attribute is applied live,
 * a change to the shape of the patch rebuilds it, and **a rebuild cuts sounding
 * voices**. So the mutation observer is filtered to audio elements — adding a
 * `<div>` among the controls must not silence the instrument — and a rebuild
 * that does cut voices is reported once (`_applyPatch`).
 *
 * With the default context provider the graph is not built before the page's
 * first user gesture (or `resume()` / `noteOn()`): building it creates the
 * shared `AudioContext`, which a browser refuses to start earlier and warns
 * about (`_mustWait`).
 */
class WcsAudio extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static observedAttributes = ["volume", "limiter", "resume-on-gesture"];
    static wcBindable = {
        ...AudioGraphCore.wcBindable,
        inputs: [
            { name: "volume", attribute: "volume" },
            { name: "limiter", attribute: "limiter" },
            { name: "resumeOnGesture", attribute: "resume-on-gesture" },
        ],
    };
    /** Marks this element for `findAudioRoot()` (tag names are configurable). */
    isAudioRoot = true;
    _core;
    _observer = null;
    _rebuildQueued = false;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    /** The root the gesture listeners are on (`getRootNode()` is the element itself once it has left the document). */
    _gestureRoot = null;
    /** The graph waits for the first gesture, `resume()` or `noteOn()` (`_mustWait`). */
    _waiting = false;
    /** A gesture, `resume()` or `noteOn()` has come: the context may be created at any time now. */
    _armed = false;
    /** The first gesture came while the graph waited: it is built once that gesture ends (`_onGestureEnd`). */
    _gestureEnding = false;
    /** What asked for the queued rebuild first, for `[wcs/audio-voices-cut]`. */
    _rebuildCause = null;
    /** `[wcs/audio-voices-cut]` is said once per root. */
    _cutWarned = false;
    constructor() {
        super();
        // Read through getConfig() at call time rather than capturing the provider,
        // so a setConfig() after construction still takes effect.
        const createContext = () => getConfig().createContext();
        this._core = new AudioGraphCore({ createContext }, this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-audio:statechange": (d) => ({
                running: d === "running",
                suspended: d === "suspended",
                unsupported: d === "unsupported",
            }),
            "wcs-audio:error": (d) => ({ error: d !== null }),
        });
    }
    // --- CSS state reflection ---
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Attributes ---
    //
    // The setters write the attribute only; attributeChangedCallback carries the
    // change to the Core. `null` removes the attribute (the default: volume 0.8,
    // limiter and resume-on-gesture on), `undefined` restores the attribute the
    // element started with (wc-bindable producer guidance P1; @wcstack/state,
    // React 19 and a direct assignment deliver it). Neither is ever written as
    // "null" / "undefined", and neither turns the ear-protection limiter off.
    /**
     * The master level, in [0, 1] (4.17): a value outside reads — and sounds — as
     * the nearer end; the attribute keeps what was written, as `<input type=range>`
     * keeps its `value` attribute.
     */
    get volume() { return clampVolume(this.getAttribute("volume")); }
    set volume(value) { reflectAttribute(this, "volume", value); }
    /** Ear-protection limiter, on unless explicitly turned off. */
    get limiter() { return this.getAttribute("limiter") !== "off"; }
    set limiter(value) {
        reflectAttribute(this, "limiter", value == null ? value : value ? "on" : "off");
    }
    /** Resume the context on the first user gesture. On unless turned off. */
    get resumeOnGesture() { return this.getAttribute("resume-on-gesture") !== "off"; }
    set resumeOnGesture(value) {
        reflectAttribute(this, "resume-on-gesture", value == null ? value : value ? "on" : "off");
    }
    // --- Core delegated getters ---
    get state() { return this._core.state; }
    get running() { return this._core.running; }
    get suspended() { return this._core.suspended; }
    get unsupported() { return this._core.unsupported; }
    get voices() { return this._core.voices; }
    get warnings() { return this._core.warnings; }
    get error() { return this._core.error; }
    get errorInfo() { return this._core.errorInfo; }
    /** Headless escape hatch, and the surface node tags talk to. */
    get audioCore() { return this._core; }
    get connectedCallbackPromise() { return this._connectedCallbackPromise; }
    /** The patch this element's markup currently describes. */
    get patch() { return compilePatch(this); }
    // --- Commands ---
    // resume() and noteOn() are requests for sound: a graph that waited for a
    // gesture is built here, so the context is created inside the gesture (or
    // command) that called them. noteOn() too: a note dropped because no gesture
    // had come yet would go unheard *and* unreported (no voices, no noteon event).
    resume() { this._arm(); return this._core.resume(); }
    suspend() { return this._core.suspend(); }
    noteOn(note, velocity) { this._arm(); this._core.noteOn(note, velocity); }
    noteOff(note) { this._core.noteOff(note); }
    allNotesOff() { this._core.allNotesOff(); }
    /**
     * Recompile the markup and hand the result to the Core, coalesced onto a
     * microtask so a burst of DOM edits rebuilds once.
     *
     * A microtask, not a task: the cross-cutting contract puts microtasks ahead of
     * tasks precisely so a graph is in place before the first frame that could
     * observe it (timing-and-firing-contract.md §3).
     *
     * `cause` names the element (and the structural attribute) that asked, so the
     * warning for a rebuild that cuts sounding voices can say what changed.
     */
    requestRebuild(cause) {
        this._rebuildCause ??= cause ?? null;
        if (this._rebuildQueued)
            return;
        this._rebuildQueued = true;
        queueMicrotask(() => {
            this._rebuildQueued = false;
            const first = this._rebuildCause;
            this._rebuildCause = null;
            if (this.isConnected && !this._waiting)
                this._applyPatch(first);
        });
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        applyNodeStyles(this.getRootNode());
        this._core.setVolume(this.volume);
        this._core.setLimiter(this.limiter);
        if (!this._observer) {
            this._observer = new MutationObserver(this._onMutations);
            // childList only: attribute changes come through each node's own
            // attributeChangedCallback, which already knows value from structure.
            this._observer.observe(this, { childList: true, subtree: true });
        }
        this._bindGesture();
        this._waiting = this._mustWait();
        this._connectedCallbackPromise = this._waiting ? Promise.resolve() : this._core.observe(compilePatch(this));
    }
    disconnectedCallback() {
        this._observer?.disconnect();
        this._observer = null;
        this._unbindGesture();
        this._core.dispose();
    }
    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        if (name === "volume") {
            this._core.setVolume(this.volume);
            return;
        }
        if (name === "limiter") {
            this._core.setLimiter(this.limiter);
            return;
        }
        if (this.isConnected)
            this._bindGesture();
    }
    // --- Internal ---
    _onMutations = (records) => {
        for (const record of records) {
            const added = [...record.addedNodes].find(isAudioElement);
            const element = added ?? [...record.removedNodes].find(isAudioElement);
            if (element) {
                this.requestRebuild({ element: element, removed: added === undefined });
                return;
            }
        }
    };
    /**
     * Hand the markup's patch to the Core. A rebuild cuts every sounding voice
     * (timing-and-firing-contract.md §19.3), and when that happens it is said once
     * per root: a structural attribute bound to state, or an audio tag under
     * `if:`, cuts the notes on every change, and nothing else tells the author why.
     * Nothing is said when nothing sounds — declaring the structure is not a mistake.
     */
    _applyPatch(cause) {
        const core = this._core;
        // The live (monophonic) graph's held note is one voice, however many keys are down.
        const sounding = core.soundingVoices + (core.liveNoteHeld ? 1 : 0);
        if (!core.setPatch(compilePatch(this)) || sounding === 0 || this._cutWarned)
            return;
        this._cutWarned = true;
        console.warn(voicesCutWarning(this.localName, cause, sounding), this);
    }
    /**
     * Whether building now would create the page's `AudioContext` before a user
     * gesture, which the browser does not let start, and warns about (Chromium:
     * "The AudioContext was not allowed to start", Firefox: "An AudioContext was
     * prevented from starting automatically"). Then the graph waits for the first
     * gesture (`resume-on-gesture`), `resume()` or `noteOn()`, and `state` reads
     * `"suspended"` meanwhile, as it did before a gesture. Only the default
     * provider waits: a `createContext` you supply (an `OfflineAudioContext`, which
     * needs no gesture) is called at connect, as before.
     */
    _mustWait() {
        return !this._armed && getConfig().createContext === defaultCreateContext && contextAwaitsGesture();
    }
    /** The first gesture, `resume()` or `noteOn()`: build the graph that waited, creating the context now. */
    _arm() {
        this._armed = true;
        if (!this._waiting)
            return;
        this._waiting = false;
        if (this.isConnected)
            this._core.setPatch(compilePatch(this));
    }
    // An AudioContext only leaves "suspended" inside a user gesture. Listeners are
    // attached to this element's root (not document) and removed on disconnect, so
    // the package leaves no global residue behind.
    _bindGesture() {
        if (this.resumeOnGesture) {
            if (this._gestureRoot)
                return;
            const root = this.getRootNode();
            root.addEventListener("pointerdown", this._onGesture, { capture: true });
            root.addEventListener("keydown", this._onGesture, { capture: true });
            this._gestureRoot = root;
            return;
        }
        this._unbindGesture();
    }
    _unbindGesture() {
        const root = this._gestureRoot;
        if (!root)
            return;
        root.removeEventListener("pointerdown", this._onGesture, { capture: true });
        root.removeEventListener("keydown", this._onGesture, { capture: true });
        this._unbindGestureEnd();
        this._gestureRoot = null;
    }
    _unbindGestureEnd() {
        const root = this._gestureRoot;
        if (!root || !this._gestureEnding)
            return;
        root.removeEventListener("pointerup", this._onGestureEnd, { capture: true });
        root.removeEventListener("pointercancel", this._onGestureEnd, { capture: true });
        this._gestureEnding = false;
    }
    // A gesture resumes the context. The first one, while the graph still waits, builds it — after the gesture,
    // not inside its pointerdown (4.18): building creates the AudioContext and every node (a few hundred ms in
    // Chromium), and the outputs it publishes re-render the page before the button goes up. A "press to start the
    // sound" banner bound to `running` hid there, the content moved, and the click landed on another element —
    // the page's first click was lost (docs/seam-apps.md, music-room). Once the gesture has happened the page has
    // its sticky activation, so a context created after it may start. noteOn() and resume() still build at once.
    _onGesture = (event) => {
        if (!this._waiting) {
            void this._core.resume();
            return;
        }
        if (this._gestureEnding)
            return;
        this._gestureEnding = true;
        if (event.type !== "pointerdown") {
            this._onGestureEnd();
            return;
        }
        this._gestureRoot.addEventListener("pointerup", this._onGestureEnd, { capture: true });
        this._gestureRoot.addEventListener("pointercancel", this._onGestureEnd, { capture: true });
    };
    // pointerup, mouseup and click are dispatched in one task: the next task comes after the click.
    _onGestureEnd = () => {
        this._unbindGestureEnd();
        setTimeout(() => { if (this.isConnected) {
            this._arm();
            void this._core.resume();
        } }, 0);
    };
}

let nextKey = 0;
/**
 * The cause a structural attribute change reports. Before the element's first
 * `connectedCallback` the change is part of its arrival — an upgrade replays
 * every attribute the markup carries before connecting it — so it reports the
 * element as added.
 */
const attributeCause = (element, attribute, connectedOnce) => connectedOnce ? { element, attribute } : { element };
/**
 * Nearest enclosing `<wcs-audio>`, hopping shadow hosts on the way up so a patch
 * split across component boundaries still finds its root. Identified by a
 * property rather than a tag name, since the tag name is configurable.
 */
function findAudioRoot(start) {
    let node = start.parentNode;
    while (node) {
        if (node.isAudioRoot === true)
            return node;
        node = node.parentNode ?? node.host ?? null;
    }
    return null;
}
/**
 * Base for every audio node tag.
 *
 * These elements are **descriptors and nothing else**. They hold a key, expose
 * their attributes as patch values, and forward live attribute changes to the
 * root's Core. They never hold an `AudioNode` — which is what makes ADR-14 G2
 * ("handles do not cross the protocol boundary") a structural property of the
 * package rather than a rule someone has to remember.
 *
 * It deliberately declares no `static wcBindable`: each concrete tag declares
 * its own inputs, and the base has no surface of its own.
 */
class AudioNodeShell extends HTMLElement {
    /** Which builder the Core should use. Each concrete tag overrides it. */
    static kind = "gain";
    /** Instance view of `static kind` — this is what the patch compiler reads. */
    get patchKind() {
        return this.constructor.kind;
    }
    /** AudioParam-backed attributes: name → default. */
    static params = {};
    /** Non-AudioParam attributes (`type`, `mix`, ADSR times, …). */
    static props = [];
    static get observedAttributes() {
        return [...Object.keys(this.params), ...this.props, ...STRUCTURAL_ATTRIBUTES];
    }
    /** Stable identity for this element across rebuilds. */
    patchKey = `n${++nextKey}`;
    /** Set by the first `connectedCallback` (`attributeCause`). */
    _connectedOnce = false;
    patchParams() {
        const ctor = this.constructor;
        const params = {};
        for (const [name, dflt] of Object.entries(ctor.params))
            params[name] = this._num(name, dflt);
        return params;
    }
    patchProps() {
        const ctor = this.constructor;
        const props = {};
        for (const name of ctor.props) {
            const value = this.getAttribute(name);
            if (value !== null)
                props[name] = value;
        }
        return props;
    }
    /** The attribute as a number, or the default when it is absent or not one.
     *  The property setters reflect to the attribute, so it is never stale. */
    _num(name, dflt) {
        const raw = this.getAttribute(name);
        const n = raw === null ? NaN : parseFloat(raw);
        return Number.isFinite(n) ? n : dflt;
    }
    get root() {
        return findAudioRoot(this);
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._connectedOnce = true;
        this.root?.requestRebuild({ element: this });
    }
    // No disconnectedCallback: by the time it runs `closest()` no longer reaches
    // the root. Removals are picked up by the root's MutationObserver, which sees
    // the childList mutation on its own subtree.
    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        const ctor = this.constructor;
        // A numeric or setting change is applied live: straight to the Core, no rebuild.
        if (name in ctor.params) {
            const value = newValue === null ? ctor.params[name] : parseFloat(newValue);
            if (Number.isFinite(value))
                this.root?.audioCore?.setParam(this.patchKey, name, value);
            return;
        }
        if (ctor.props.includes(name)) {
            // A removed attribute clears the setting: the Core puts its default back.
            this.root?.audioCore?.setProp(this.patchKey, name, newValue);
            return;
        }
        // Structural: the topology changed, so the graph has to be rebuilt.
        this.root?.requestRebuild(attributeCause(this, name, this._connectedOnce));
    }
}
/**
 * Define accessors mirroring the node's attributes, so both `el.frequency = 900`
 * and `frequency="900"` reach the Core.
 *
 * A setter only reflects to its attribute (wc-bindable P3); attributeChangedCallback
 * carries the change to the Core. For an AudioParam that is a live `setParam`,
 * never a rebuild (the root observes childList only), so a parameter bound to a
 * slider at 60 fps costs one attribute write per frame on top of the same Core
 * call. `null` removes the attribute (the default), `undefined` restores the one
 * the element started with (P1); either way the sound follows.
 */
function defineParamAccessors(ctor) {
    for (const [name, dflt] of Object.entries(ctor.params)) {
        Object.defineProperty(ctor.prototype, name, {
            configurable: true,
            enumerable: true,
            get() { return this._num(name, dflt); },
            // a string is written as it is and read as the attribute is (a binding hands over a range input's value as it is)
            set(value) { reflectAttribute(this, name, value); },
        });
    }
    for (const name of ctor.props) {
        Object.defineProperty(ctor.prototype, name, {
            configurable: true,
            enumerable: true,
            get() { return this.getAttribute(name) ?? ""; },
            set(value) { reflectAttribute(this, name, value); },
        });
    }
}
/** wc-bindable `inputs` for a node tag, derived from its declared attributes. */
function nodeInputs(ctor) {
    return [
        ...Object.keys(ctor.params).map((name) => ({ name, attribute: name })),
        ...ctor.props.map((name) => ({ name, attribute: name })),
    ];
}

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
class WcsVoice extends HTMLElement {
    static observedAttributes = ["poly"];
    /** Marks this element for the patch compiler (tag names are configurable). */
    isAudioVoice = true;
    patchKey;
    static _next = 0;
    /** Set by the first `connectedCallback` (`attributeCause`). */
    _connectedOnce = false;
    constructor() {
        super();
        this.patchKey = `v${++WcsVoice._next}`;
    }
    get poly() {
        const raw = this.getAttribute("poly");
        const n = raw === null ? NaN : parseInt(raw, 10);
        return Number.isFinite(n) && n > 0 ? n : 8;
    }
    // Not a wc-bindable input, but a property all the same: `null` removes the
    // attribute (8), `undefined` restores the one in the markup, and neither is
    // written as a string (a stray "undefined" cost a rebuild for nothing).
    set poly(value) {
        reflectAttribute(this, "poly", value);
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._connectedOnce = true;
        findAudioRoot(this)?.requestRebuild({ element: this });
    }
    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        findAudioRoot(this)?.requestRebuild(attributeCause(this, name, this._connectedOnce));
    }
}

/**
 * The nine audio node tags.
 *
 * Every one is the same shape — a kind, its AudioParam attributes and its
 * non-param settings — so they are declared from one table rather than as nine
 * near-identical files. What differs between an oscillator and a filter lives in
 * the Core's builders, not here; these classes only describe.
 *
 * Each declares its own `static wcBindable` with `properties: []`: a node tag is
 * a pure input surface. It observes nothing, because everything worth observing
 * (context state, voice count, warnings) belongs to the graph as a whole and is
 * published by `<wcs-audio>`.
 */
function defineNode(kind, params, props) {
    class Node extends AudioNodeShell {
        static kind = kind;
        static params = params;
        static props = props;
        static wcBindable = {
            protocol: "wc-bindable",
            version: 1,
            // A node tag produces nothing observable — see the class doc above.
            properties: [],
            inputs: [],
            commands: [],
        };
    }
    Node.wcBindable = { ...Node.wcBindable, inputs: nodeInputs(Node) };
    defineParamAccessors(Node);
    return Node;
}
/** `OscillatorNode`. `note` makes it follow played notes; `transpose` is in semitones. */
class WcsOsc extends defineNode("osc", { frequency: 440, detune: 0 }, ["type", "glide", "transpose"]) {
}
/** Looped white noise (`AudioBufferSourceNode`), shared per context. */
class WcsNoise extends defineNode("noise", {}, []) {
}
/** `BiquadFilterNode`. Named for the node, not for "filter" — which means
 *  something else entirely in `@wcstack/state`. */
class WcsBiquad extends defineNode("biquad", { frequency: 1000, q: 1, gain: 0, detune: 0 }, ["type"]) {
}
/** `GainNode`. Also the named bus other chains route into with `out="…"`. */
class WcsGain extends defineNode("gain", { gain: 1 }, []) {
}
/** `DelayNode` with feedback and a dry/wet mix. */
class WcsDelay extends defineNode("delay", { time: 0.3, feedback: 0.3 }, ["mix"]) {
}
/** `WaveShaperNode` with a soft-clipping curve; `amount` is the drive. */
class WcsShaper extends defineNode("shaper", {}, ["amount"]) {
}
/** ADSR envelope. In the chain it is a VCA; with `param` it shapes a parameter. */
class WcsEnv extends defineNode("env", {}, ["attack", "decay", "sustain", "release", "depth"]) {
}
/** Low-frequency oscillator — always a modulator, never in the signal chain. */
class WcsLfo extends defineNode("lfo", { rate: 5, depth: 10 }, ["type"]) {
}
/**
 * `AnalyserNode`. Produces data only — drawing is the page's job (ADR-14 G6:
 * I/O nodes carry no rendering).
 *
 * The read is a command rather than a stream, so the frame loop closes through
 * the protocols already in place: `<wcs-raf>` ticks → the state fires
 * `command.sample` → this element dispatches `frame`. Nothing here owns a
 * rAF loop, which would duplicate `@wcstack/raf`.
 */
class WcsAnalyser extends defineNode("analyser", {}, ["fft", "smoothing"]) {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        // An occurrence, not a value: every frame is a distinct reading.
        properties: [
            { name: "frame", event: "wcs-analyser:frame", semantics: "event", getter: (e) => e.detail },
        ],
        inputs: [
            { name: "fft", attribute: "fft" },
            { name: "smoothing", attribute: "smoothing" },
        ],
        commands: [{ name: "sample" }],
    };
    /**
     * Read the analyser and publish the frame. Returns a **freshly allocated**
     * array each call — the platform buffer is never handed out, so a consumer
     * that retains a frame is safe (producer snapshot contract).
     */
    sample(mode = "wave") {
        const data = this.root?.audioCore?.sample(this.patchKey, mode) ?? null;
        if (data) {
            this.dispatchEvent(new CustomEvent("wcs-analyser:frame", { detail: data, bubbles: true }));
        }
        return data;
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/define-element.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * One copy of each package on a page (docs/timing-and-firing-contract.md §24). The first copy the
 * page evaluates defines the tags and a second one does nothing, so a copy that finds its tag defined
 * by another copy of the package — not its class, not a subclass of it, not the same version — warns
 * `[wcs/package-twice]` once per registry, naming both versions. The classes it defines carry
 * `"<package>@<version>"` under `Symbol.for("wcstack.package")`; a class without it is named
 * "another copy of <package> that does not name its version" (an older copy, or one loaded through
 * an entry that does not stamp).
 */
/** The static a class defined through this helper carries: `"@wcstack/fetch@<version>"`. */
const PACKAGE_STAMP = Symbol.for("wcstack.package");
/** The registries this copy warned about: one warning per package per registry. */
const warned = new WeakSet();
/**
 * Marks `cls` as defined by `pkg` (`"@wcstack/fetch@<version>"`). A subclass inherits the mark, and
 * `defineProperty` writes it even where a parent's mark is read-only.
 */
function stampPackage(cls, pkg) {
    Object.defineProperty(cls, PACKAGE_STAMP, { value: pkg, configurable: true });
}
/**
 * Warns when `tag` is defined as `existing` by another copy of the package `pkg` names: `existing`
 * is neither `own` nor a subclass of it (omit `own` when the copy has no class to compare with), and
 * carries another version or none. Once per registry.
 */
function warnIfAnotherCopy(registry, tag, existing, own, pkg) {
    if (own !== undefined && (existing === own || existing.prototype instanceof own))
        return;
    const theirs = existing[PACKAGE_STAMP];
    if (theirs === pkg || warned.has(registry))
        return;
    warned.add(registry);
    const name = pkg.slice(0, pkg.lastIndexOf("@"));
    console.warn(`[${name}] [wcs/package-twice] <${tag}> is already defined by ` +
        `${theirs ?? `another copy of ${name} that does not name its version`}; ` +
        `this copy, ${pkg}, does nothing. Load each package once.`);
}
/**
 * Defines each `[tag, class]` in `registry` unless the tag is already defined, stamping the class
 * with `pkg` (`"@wcstack/fetch@<version>"`). A tag another copy of the package defined first is left
 * as it is, with the warning above.
 */
function defineElements(registry, pkg, definitions) {
    for (const [tag, cls] of definitions) {
        const existing = registry.get(tag);
        if (existing === undefined) {
            stampPackage(cls, pkg);
            registry.define(tag, cls);
        }
        else {
            warnIfAnotherCopy(registry, tag, existing, cls, pkg);
        }
    }
}

/**
 * Register this package's tags. Pass a scoped `CustomElementRegistry` to define
 * them for a single shadow tree -- scoped registries do not inherit the global
 * one, so a tree using one needs its own definitions.
 */
function registerComponents(registry = customElements) {
    defineElements(registry, `${pkg.name}@${pkg.version}`, [
        [config.tagNames.audio, WcsAudio],
        [config.tagNames.voice, WcsVoice],
        [config.tagNames.osc, WcsOsc],
        [config.tagNames.noise, WcsNoise],
        [config.tagNames.biquad, WcsBiquad],
        [config.tagNames.gain, WcsGain],
        [config.tagNames.delay, WcsDelay],
        [config.tagNames.shaper, WcsShaper],
        [config.tagNames.env, WcsEnv],
        [config.tagNames.lfo, WcsLfo],
        [config.tagNames.analyser, WcsAnalyser],
    ]);
}

function bootstrapAudio(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { AudioGraphCore, AudioNodeShell, STRUCTURAL_ATTRIBUTES, VoiceAllocator, WCS_AUDIO_ERROR_CODE, WcsAnalyser, WcsAudio, WcsBiquad, WcsDelay, WcsEnv, WcsGain, WcsLfo, WcsNoise, WcsOsc, WcsShaper, WcsVoice, bootstrapAudio, compilePatch, defaultCreateContext, deriveAudioErrorInfo, findAudioRoot, getConfig, graphChildren, releaseSharedContext, structureKey };
//# sourceMappingURL=index.esm.js.map
