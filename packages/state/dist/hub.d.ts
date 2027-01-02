type FilterFn = (value: unknown) => unknown;

interface BranchSpec {
    /** Index into the plan's node paths: the anchor this branch renders before. */
    node: number;
    plan: RowPlan;
    /** null for `else:`. */
    pattern: Pattern | null;
    filters: FilterFn[] | null;
}
interface Spec {
    /** Index into the plan's node paths (unused at the root). */
    node: number;
    kind: number;
    /** Property / class / attribute / style name, or the event type. */
    name: string;
    pattern: Pattern | null;
    filters: FilterFn[] | null;
    /** What the DOM already shows, so the first apply can skip a no-op write. */
    initial: unknown;
    /** Event handler, run for the row of the block the element is in (null outside rows). */
    listener: ((e: Event, row: StateRow | null) => void) | null;
    /** `on*#delegate:` of a type that bubbles: run by the root's listener (the delegation add-on — see attachEvent). */
    delegated: boolean;
    /** The row plan of a nested `for`. */
    plan: RowPlan | null;
    /** The branches of an `if` / `elseif` / `else` chain. */
    branches: BranchSpec[] | null;
    /** Input filters (left side), applied to what the element writes back. */
    inFilters: FilterFn[] | null;
    /** The event that writes the element's value back to state (two-way, radio, checkbox), or null. */
    twoWay: string | null;
    /** On a custom element: the binding is resolved when the element's class is defined. */
    custom: boolean;
    /** `#init=` (binding authority on wc-bindable members; 5.0 removed `#sync=`). */
    init: string | null;
    /** `#ro`: the element never writes back. */
    ro: boolean;
    prevent: boolean;
    stop: boolean;
    /** The path a command / event token binding names: `$command.<token>` / the event token's name. */
    token: string | null;
    /** Spread: members bound explicitly after it on the same element (last wins). */
    exclude: string[] | null;
    /**
     * In a row plan: the index of this binding among the row's slots (-1 = a Binding object is
     * built with the row). A slot binding reads its own row and needs nothing from the element,
     * so the row keeps only its node and value until a change reaches it.
     */
    slot: number;
}
interface RowPlan {
    fragment: DocumentFragment;
    /** The single top-level node (when `single`), cloned directly instead of the fragment. */
    root: Node | null;
    /** Reused per block creation (nodes are handed to bindings before the next block). */
    scratch: Node[];
    /** The child-index path of every bound node (from the fragment). */
    nodePaths: number[][];
    /** The node paths a block resolves when it is built. */
    build: number[];
    /** The specs bound as a block is built. */
    specs: Spec[];
    /** The block renders exactly one top-level node. */
    single: boolean;
    /** Some spec builds a nested view (for / if): the scratch nodes must be copied first. */
    nested: boolean;
    /** The slot specs of a row plan, by slot index (empty for a branch plan). */
    lazy: Spec[];
}
declare class Binding {
    queued: boolean;
    readonly engine: Engine;
    readonly kind: number;
    readonly node: Node;
    readonly name: string;
    readonly pattern: Pattern;
    /** Row at pattern.depth (null for a root-level pattern). */
    readonly row: StateRow | null;
    /** The block that renders this binding (null at the root). */
    readonly owner: Block | null;
    readonly filters: FilterFn[] | null;
    /** Input filters for the value the element writes back. */
    inFilters: FilterFn[] | null;
    /** The `if` chain an `if`/`elseif` condition drives. */
    readonly chain: IfView | null;
    value: unknown;
    /** Set while state writes the element (an event it fires synchronously is our own echo). */
    applying: boolean;
    constructor(engine: Engine, kind: number, node: Node, name: string, pattern: Pattern, row: StateRow | null, owner: Block | null, filters: FilterFn[] | null, initial: unknown, chain?: IfView | null);
    typeName(): string;
    apply(): void;
    /** The element's own value (radio / checkbox), through the input filters. */
    elementValue(): unknown;
    /** Writes the element's value back to state (two-way, radio, checkbox). */
    writeBack(): void;
}
/**
 * One rendering of a plan: a list row (RowView) or the content of an `if` branch.
 * It owns its nodes, its bindings and the structural views nested in it.
 */
declare class Block {
    alive: boolean;
    /** The row this block renders in (its own row for a RowView; the enclosing row, or null, for an if branch). */
    readonly row: StateRow | null;
    readonly first: ChildNode;
    /** All top-level nodes when the plan renders more than one. */
    readonly nodes: ChildNode[] | null;
    /** The Binding objects built with this block, unregistered when it goes (allocated on first use). */
    bindings: Binding[] | null;
    children: (ForView | IfView)[] | null;
    /** Run when the block goes away (token unsubscriptions); allocated on first use. */
    cleanups: (() => void)[] | null;
    /** The view anchored at the block's first top-level node: it renders before the block's first node. */
    lead: ForView | IfView | null;
    readonly plan: RowPlan;
    constructor(row: StateRow | null, first: ChildNode, nodes: ChildNode[] | null, plan: RowPlan);
    get last(): ChildNode;
    /**
     * The block's first node. A view nested at the block's top level renders before its anchor, so
     * the block spans from here to its last top-level node, the rows and branches of those views
     * included.
     */
    head(): ChildNode;
    /**
     * Moves the block's nodes, which are in `parent`, before `ref`. With moveBefore (where the browser
     * has it) the move keeps what a removal resets: focus, an iframe's page, a running CSS animation
     * (docs/a11y-design.md §4). A disconnected tree has none of that to keep.
     */
    insertBefore(parent: Node, ref: Node | null): void;
    removeNodes(): void;
    /** Stops the block: runs its cleanups, unregisters its bindings, disposes the views nested in it. */
    dispose(engine: Engine): void;
}
/**
 * The rendering of one row by one for view. Its slot bindings (plan.lazy) are kept as
 * node / value pairs and become Binding objects only when a change first reaches them:
 * creating a row allocates no Binding for them and registers nothing — a change of the
 * row finds them through the row's views (Engine.enqueueBound).
 */
declare class RowView extends Block {
    /** Position in the view's previous order (set during an update). */
    pos: number;
    /** [node0, value0, node1, value1, …] by slot; the value is the last one applied. */
    readonly slots: unknown[] | null;
    /** The Binding objects the slots became (sparse, allocated on first use). */
    bound: (Binding | undefined)[] | null;
    constructor(row: StateRow, first: ChildNode, nodes: ChildNode[] | null, plan: RowPlan);
    /** The Binding object of slot k (built on first use; from then on it holds the value). */
    slotBinding(engine: Engine, k: number): Binding;
    /** Queues the slot bindings on `p` or under it. */
    enqueueSlots(engine: Engine, p: Pattern): void;
    dispose(engine: Engine): void;
}
interface Branch {
    plan: RowPlan;
    pattern: Pattern | null;
    filters: FilterFn[] | null;
    anchor: Node;
}
declare class IfView {
    alive: boolean;
    current: Block | null;
    index: number;
    /** Condition bindings of a root-level chain (a nested chain's belong to its block). */
    readonly rootBindings: Binding[];
    readonly engine: Engine;
    readonly branches: Branch[];
    readonly row: StateRow | null;
    constructor(engine: Engine, branches: Branch[], row: StateRow | null);
    /** The first node this chain renders before anchor `n` (the shown branch's, if `n` is its anchor). */
    headAt(n: Node): ChildNode | null;
    /** Renders the first branch whose condition holds (JavaScript truthiness), or nothing. */
    update(): void;
    dispose(): void;
}
declare class ForView {
    alive: boolean;
    rowViews: RowView[];
    readonly engine: Engine;
    readonly plan: RowPlan;
    readonly list: StateList;
    readonly anchor: Comment;
    /**
     * The row views by row when another for view already renders this list (the list's first
     * view keeps them on row.view instead).
     */
    readonly map: Map<StateRow, RowView> | null;
    constructor(engine: Engine, plan: RowPlan, list: StateList, anchor: Comment);
    /** The first node this view renders (before its anchor), or null with no rows. */
    headAt(_n: Node): ChildNode | null;
    /** This view's rendering of `row`, or null. */
    viewOf(row: StateRow): RowView | null;
    private drop;
    /** Brings the DOM in line with list.rows, moving kept rows as little as possible. */
    update(): void;
    dispose(): void;
}

/**
 * One element of a list, owned by its StateList. The row is the whole address of
 * everything under `list.*`: the value (`item`), the position (`index`), the getter
 * cache and the bindings that render it hang off this object — no ledger keyed by an
 * address. Dropping the row drops all of it.
 */
declare class StateRow {
    readonly list: StateList;
    index: number;
    item: unknown;
    /** Getter cache by slot (row-level getters of this engine). */
    cache: unknown[] | null;
    /** The rendering of this row by its list's first for view (see StateList.extra for the others). */
    view: RowView | null;
    /**
     * Binding objects whose location is in this row (pattern depth = this row's depth), wherever
     * they render. Row views' slot bindings are not here: they are reached through the views.
     */
    bindings: Binding[] | null;
    /** `$eq` subscriptions of getters evaluated at this row (dropped with the row). */
    eqSubs: EqEntry[] | null;
    /** Nested lists under this row, by list pattern. */
    children: Map<Pattern, StateList> | null;
    alive: boolean;
    constructor(list: StateList, index: number, item: unknown);
}
declare class StateList {
    readonly pattern: Pattern;
    readonly parentRow: StateRow | null;
    /** Depth of this list's rows (1 for a root list). */
    readonly depth: number;
    /** The array the rows were last reconciled against. */
    arr: unknown[] | null;
    rows: StateRow[];
    /** The first for view that renders this list, if any (its row views are on row.view). */
    view: ForView | null;
    /** Further for views rendering the same list (each keeps its row views by row). */
    extra: ForView[] | null;
    /** Queued for a view update in the current drain. */
    queued: boolean;
    /** Its pattern reads through a getter that changed: re-synced at the next drain pass. */
    stale: boolean;
    /** Another list has the same array (a getter returning it, an index path): writes reach both. */
    shared: boolean;
    constructor(pattern: Pattern, parentRow: StateRow | null);
}
interface ReconcileHooks {
    /** A kept row changed position. */
    indexChanged(row: StateRow): void;
    /** A kept row takes another item, `item` (one with the `id` of its own — see reconcile): it sets `row.item`. */
    itemChanged(row: StateRow, item: unknown): void;
    /** A row left the list (it marks it dead). */
    rowRemoved(row: StateRow): void;
}

declare class Pattern {
    readonly path: string;
    readonly parent: Pattern | null;
    readonly last: string;
    /** Number of `*` segments. 0 = a location on the root, n = a location inside a depth-n row. */
    readonly depth: number;
    /** Segments after the last `*` (all segments when depth is 0). Read from the row item / the root. */
    readonly tail: readonly string[];
    /** `lists[k]` is the list pattern whose rows the k-th wildcard (1-based) ranges over. */
    readonly lists: readonly (Pattern | null)[];
    children: Pattern[];
    getter: (() => unknown) | null;
    setter: ((value: unknown) => void) | null;
    /** true when some proper ancestor is an accessor (read through it instead of walking data). */
    underGetter: boolean;
    /** Getter patterns whose evaluation read this pattern. */
    readonly dependents: Pattern[];
    /** Patterns this getter read (union over its evaluations). */
    sources: Pattern[];
    /** Sources read from a row other than the evaluating row's own chain (fan out on change). */
    crossSources: Set<Pattern> | null;
    /** Cache slot of a row-level getter on its rows. -1 when not a row-level getter. */
    slot: number;
    /** Root-level getter cache (depth 0). */
    rootValue: unknown;
    /** `$eqIndex(this path)` watchers: getters keyed on the index of their row at `level`. */
    eqIndexWatchers: {
        getter: Pattern;
        level: number;
    }[] | null;
    /** On a list pattern: the `$eqIndex` registrations over its rows (re-keyed on reorder). */
    eqIndexKeys: {
        source: Pattern;
        getter: Pattern;
    }[] | null;
    /** On a list pattern: getters that read the index (`$k`) of this list's rows. */
    indexWatchers: Pattern[] | null;
    /** `$eq(this path, key)` subscriptions: getter occurrences keyed by the value they wait for. */
    eqSubs: Map<unknown, Set<EqSub>> | null;
    /**
     * Something outside a path's read or write holds it (a binding, a list, an add-on: Engine.pattern):
     * never swept. A pattern only a path made (`this["users." + id]`) goes when it holds nothing (Engine.sweep).
     */
    pinned: boolean;
    /** Swept: out of the table (a later use of its path makes a new one). */
    dead: boolean;
    /** Its accessor is the engine's own for an index path (Engine.markupAccessor), not the author's or an add-on's. */
    markup: boolean;
    /** On a list pattern: the relative paths read or written at its rows (`.name`, `.`), expanded (engine.ts, expandPath). */
    relative?: Map<string, string>;
    /** Scratch of Engine.prune: the evaluation that read it. */
    mark: number;
    private readonly dependentSet;
    constructor(path: string, last: string, parent: Pattern | null);
    addDependent(getter: Pattern): void;
    /** `getter` reads this no more (its side, `sources`, is the caller's). */
    dropDependent(getter: Pattern): void;
    /** A re-set replaced the state: forget its accessors and everything learned from them. */
    forget(): void;
    /** true when `this` is `ancestor` or lies under it. */
    isUnder(ancestor: Pattern): boolean;
}
/** One getter occurrence subscribed under a key of a `$eq` source. */
interface EqSub {
    getter: Pattern;
    row: StateRow | null;
}
declare class PatternTable {
    private readonly byPath;
    private readonly onCreate;
    constructor(onCreate?: ((p: Pattern) => void) | null);
    peek(path: string): Pattern | undefined;
    get(path: string): Pattern;
    all(): IterableIterator<Pattern>;
    drop(p: Pattern): void;
}

/**
 * How getter caches stay consistent with writes ("read after write"). The one strategy is
 * dirty (spike-results.ja.md): a write walks its dependents at once, marks their caches
 * stale and queues their bindings; a read of a stale cache recomputes.
 */
interface Strategy {
    readonly name: string;
    /** A write to pattern `p` at `row` (null at the root) has been applied to the data. */
    onWrite(engine: Engine, p: Pattern, row: StateRow | null): void;
    /** A kept row changed position. */
    onIndexChange(engine: Engine, row: StateRow): void;
    /** Invalidate one getter occurrence regardless of its sources ($eqIndex re-keying). */
    invalidate(engine: Engine, getter: Pattern, row: StateRow | null): void;
    /** Cached read of a getter occurrence. */
    readGetter(engine: Engine, getter: Pattern, row: StateRow | null): unknown;
    /** The element under a row was replaced: forget the row's cached values. */
    resetRow(row: StateRow): void;
    /** A drain was cut short and its queued work dropped: a change must reach every stale cache again. */
    dropped(engine: Engine): void;
}

type TokenSubscriber = (...args: unknown[]) => unknown;
declare class Token {
    readonly name: string;
    private readonly subscribers;
    constructor(name: string);
    get size(): number;
    subscribe(fn: TokenSubscriber): () => void;
    unsubscribe(fn: TokenSubscriber): boolean;
    emit(...args: unknown[]): unknown[];
}

/** A `$eq` subscription of a getter occurrence, kept on its row (or the engine, at the root). */
interface EqEntry {
    source: Pattern;
    key: unknown;
    sub: EqSub;
    epoch: number;
}
type Visit = (getter: Pattern, row: StateRow | null) => boolean;
/**
 * One engine per <wcs-state>. It owns everything reachable from its state: the
 * patterns, the lists and their rows, the bindings, the update queue. Nothing is keyed
 * by the state element, because nothing is shared between engines.
 */
declare class Engine implements ReconcileHooks {
    target: Record<string, any>;
    /** `$behavior.enableMustache` (fixed at construction): `{{ }}` in text is a binding. */
    mustache: boolean;
    readonly patterns: PatternTable;
    readonly strategy: Strategy;
    readonly proxy: Record<string, any>;
    /** Number of row-level getter slots. */
    slotCount: number;
    /** Evaluation context: the row a getter / method / setter runs for. */
    ctx: StateRow | null;
    /** Writes throw while > 0: a readonly createState callback, or a getter being evaluated. */
    readonlyDepth: number;
    /**
     * Top-level keys a re-set dropped (the old state had them, the new one lacks them): they read as
     * undefined, not as keys never declared (read; the diagnostics add-on reads it too). Kept here — the
     * author's state object is not written to (it may be frozen, or a Proxy that refuses).
     */
    readonly dropped: Set<string>;
    /** The node the bindings were mounted on (the delegation add-on listens here); none before the mount. */
    root?: Node;
    /** The <wcs-state> element (`this.$stateElement`). */
    element: unknown;
    /**
     * A mounted component's (scopes add-on): a function read off the proxy itself, made to run on it
     * when called detached — the proxy is `element.state`, and `const { toggle } = element.state`
     * works (3.x #331). Undefined (or no answer): as it is.
     */
    bound?: (fn: (...args: any[]) => unknown) => unknown;
    /** `$command`: the command tokens declared in `$commandTokens`. */
    commands: Readonly<Record<string, Token>>;
    /** The event tokens declared in `$eventTokens`, with the `$on` handlers subscribed. */
    events: Map<string, Token>;
    /** Binding failures of the current drain, reported after it (`$errorCallback` or console). */
    errors: [unknown, Binding][];
    /** Paths applied in the current drain, for `$renderedCallback` (collected only when declared). */
    rendered: Map<string, number[][]> | null;
    private frames;
    private depthNow;
    private top;
    readonly rootLists: Map<Pattern, StateList>;
    readonly rootBindings: Map<Pattern, Set<Binding>>;
    private queue;
    /**
     * 5.0: the custom elements' inputs of the rows and branches built since the last `connect()`, attached once the blocks
     * are in the page (dom/view.ts attachSpec).
     */
    later: (() => void)[];
    private dirtyLists;
    /** Lists over a changed getter, re-synced at the start of the next drain pass. */
    private staleLists;
    scheduled: boolean;
    private draining;
    /** The lists over each array (only while more than one list has it do writes mirror). */
    private readonly listsByArray;
    /** Drains in a row that rendering started (MAX_RENDER_CHAIN); a pause between tasks ends it. */
    private chain;
    /**
     * For the drain the write-backs of an apply an arbiter deferred start: its place in that apply's
     * chain (0: none). The pause before the apply ends the task's chain, not this one. Only what the
     * apply writes synchronously is carried: an async `$renderedCallback` writing after an `await`
     * starts a task chain again, so such a loop runs one lap per arbiter task and is never cut.
     */
    private carried;
    /**
     * Applies an arbiter is holding for its transition: until the last has run, what follows a drain
     * (`$watch`, the diagnostics) waits, so it sees the page the update produced, as without one — a
     * `$watch` that navigated ran before `<wcs-storage>` saved (docs/seam-apps.md, city-library).
     */
    private held;
    /** Draining inside such an apply: its passes are applied at once, in the arbiter's transition. */
    private inApply;
    /** This chain was reported as not settling within a drain (#11): reported once a chain. */
    private unsettled;
    /** Since the last drain started: a write rendering fed back / a write from code (which ends a chain). */
    fedBack: boolean;
    private codeWrote;
    /**
     * 5.0: the patterns code has written since the state was loaded — not its seed any more. A two-way member the element holds
     * at the first sync (`initial: "target"`, dom/wc.ts) takes the state's value on such a path: the page asked for it (a
     * trigger written true in `$connectedCallback` before the element's package arrived) and must not lose it to the
     * element's `false`.
     */
    wrote: Set<Pattern>;
    /**
     * Inside `$renderedCallback` (until an async one settles) or a `$watch` handler: its writes are
     * reactions, fed back like an element's (MAX_RENDER_CHAIN).
     */
    feeding: number;
    private readonly unchainFn;
    private readonly renderedFn;
    private rp;
    private rr;
    private readonly drainFn;
    private readonly deliverFn;
    /** `$eq` subscriptions of root-level getters. */
    private readonly rootEqSubs;
    /** Patterns made, or no longer read by a root getter, since the last sweep: what it looks at. */
    private loose;
    /** The `$` functions of the state (`this.$eq`, …), by name. */
    private readonly api;
    constructor(target: Record<string, any>, strategy: Strategy);
    /**
     * The pattern of `path`, pinned: whoever asks keeps it (a binding, a list, an add-on). `loose`: a
     * path read or written (the proxy, `$resolve`, `$getAll`), swept once it holds nothing.
     */
    pattern(path: string, loose?: boolean): Pattern;
    private registerAccessors;
    private onPatternCreated;
    /**
     * Markup names two things the tree does not hold, as `this[...]` reads them: an explicit index
     * (`items.0.v`, the row at that index now) and a loop index (`items.*.$1`, `$1` in a row).
     * Their patterns (only markup makes them: the proxy parses an index into a row) read — and an
     * index path writes — as the proxy resolves them, so the reads are tracked like a getter's.
     * Where a number is a key of an object (`sales.2024.total`), the path resolves to the pattern
     * itself (rowOf): it is read and written through its parent.
     */
    private markupAccessor;
    /** The list of list pattern `p` in `row` (null: a root list), made on first use, synced. */
    childList(row: StateRow | null, p: Pattern): StateList;
    /** Syncs `l`; a failure (a missing key, a getter that throws) is its for binding's, and it keeps its rows. */
    private trySync;
    /** Reconciles a list's rows with the current value of its pattern. */
    sync(l: StateList): void;
    indexChanged(row: StateRow): void;
    /**
     * A kept row takes another item (5.0: the new item with its `id` — list.ts reconcile). It lands as a write of the
     * element does: its getters forget, its lists sync, its bindings and dependents run again, and the add-ons hear of it
     * (a row `$watch` fires for it, as for a row that came in).
     */
    itemChanged(row: StateRow, item: unknown): void;
    rowRemoved(row: StateRow): void;
    /** Takes `l` out of the lists over its array; one left alone with it no longer mirrors. */
    private unfile;
    /**
     * Splits a concrete path into (pattern, row) — written to this.rp / this.rr. A path relative to the row
     * (`.name`, 4.22) is the one under the element of the list `ctx` is a row of, as in a `for:` template.
     */
    resolve(path: string, ctx: StateRow | null): void;
    /**
     * The row at p.depth addressed by `idx` (one index per `*`; -1 takes the one of `ctx`). The pattern
     * it is at goes to this.rp — set last: finding the row can sync a list over a getter, whose
     * evaluation resolves paths too. An index of `path` (the proxy's) into an object that is not an
     * array (`sales.2024.total`) is a key: the pattern keeps it as written (into null or a string, it
     * has no row).
     */
    private rowOf;
    /** Raw data read (no getter, no tracking). `row` is the row at p.depth. */
    readData(p: Pattern, row: StateRow | null): unknown;
    /** Tracked read. `row` is the row at p.depth (null at the root). */
    read(p: Pattern, row: StateRow | null): unknown;
    readUntracked(p: Pattern, row: StateRow | null): unknown;
    private track;
    /** Evaluates a getter occurrence with dependency tracking. Caching is the strategy's. */
    evalGetter(g: Pattern, row: StateRow | null): unknown;
    /**
     * A root getter evaluated (without throwing): the top-level sources it did not read this time are no
     * longer its sources. Its one occurrence is the whole getter, so what it reads is what it depends on
     * (a row getter's sources stay the union over its rows). A key built from data it read before
     * (`this["users." + this.selectedId]`) then holds nothing, and is swept. One holding an array stays:
     * a write into an object that array shares with the one the getter returns reaches the rows of the
     * list over the getter through it (mirror — F26, 3.x #362).
     */
    private prune;
    /** `getter` reads `s` no more (its side is the caller's): `s` may hold nothing now. False (filtered out). */
    private unlink;
    /**
     * After a drain: the patterns only a path made that hold nothing now leave the table, so it grows
     * with the state's shape, not with every key a path was ever built with. A pattern stays while it
     * is pinned (Engine.pattern: `$eqIndex`'s source among them), at the top level (the state's own
     * keys), has children, is read by a getter, is `$eq`'s source, or has an accessor that is not the
     * engine's own for an index path at the top level (one in a row has a cache slot).
     */
    private sweep;
    /** The getter evaluating now reads the index of its row at level `n`: a move of that row re-evaluates it. */
    private watchIndex;
    private dollar;
    /**
     * `$eq(path, key)`: is the value of `path` equal to `key`? Inside a getter the occurrence
     * subscribes under `key` instead of depending on `path`: a write to `path` re-evaluates
     * only the occurrences keyed under its old and its new value. A `path` that is a getter
     * (or under one) changes without a write, so it falls back to an ordinary tracked read.
     */
    private eq;
    /**
     * Subscribes the occurrence evaluating in `f` under `key`. A key it subscribed in an earlier
     * evaluation and not in this one moved; one of this evaluation stays (`$eq(p, a) || $eq(p, b)`).
     */
    private subscribeEq;
    /**
     * A root write to `p` (or an object above a `$eq` / `$eqIndex` source): re-key every source at or
     * under it. `all` (`$postUpdate`, which knows no value before): every key.
     */
    private rekeyEqUnder;
    /**
     * Refuses a write in a readonly callback or while a getter is evaluated: the message names the path and the
     * getter (`[wcs/getter-write]` with the diagnostics add-on).
     */
    refuseWrite(path: string): void;
    /**
     * `occurrence`: an event-semantics write, applied even when equal to the current value.
     * `element`: an element wrote it back (a two-way input, a wc-bindable event), not code.
     */
    write(p: Pattern, row: StateRow | null, value: unknown, occurrence?: boolean, element?: boolean): void;
    /** The lists over `l`'s array now (`l` among them), none of a removed row. */
    private sharing;
    /**
     * A write into row `row` of a list whose array another list has too (`for: shown` over a getter
     * returning `todos`, `for: groups.0.items`): the other list's row at the same position shows it.
     *
     * A write into the row's object (not the element) reaches it wherever else it is (F26, `get
     * shown()` filtering `todos`). From the array holding it (the list's own, or one its getter read
     * at a data path), the write goes to the getters that read that array and returned one holding the
     * object (a filter, a sort, a slice: evaluated again), on down their dependents, and to the rows
     * holding the object in the lists over those arrays. A getter whose array does not hold the object
     * is not reached: it read the array, not the object (the dependency boundary).
     */
    private mirror;
    /** `$postUpdate` at (p, row): what is there changed in place, and it lands as a write without its values. */
    private posted;
    /**
     * `$postUpdate`: what is at `p` changed in place. Its lists are synced as a write syncs them, and
     * their rows (and the rows of the lists over the same arrays) show it again: a write reaches a
     * row's bindings through the row it replaced, an in-place change through none.
     */
    private touched;
    private syncListsUnder;
    /** The lists of `row` (the root lists at null) whose pattern is `p` or under it. */
    private forListsUnder;
    /**
     * `$eqIndex(source, level)` compares the index of the row at `level`: when `source` changes, the
     * getter's occurrences under the rows at that level with the old or the new index change (`all`:
     * under every row).
     */
    private rekeyEqIndex;
    /** Invalidates getter `g`'s occurrences at or under `row` (row.depth <= g.depth). */
    private invalidateUnder;
    /** A write landed at (p, row): the add-ons hear of it, then its dependents. */
    private landed;
    changed(p: Pattern, row: StateRow | null): void;
    /**
     * `setInitialState` on an initialized element: the state is replaced whole and every
     * binding is re-applied to it before this returns. Not a write: no `$renderedCallback`.
     * Everything learned from the old state goes (accessors, dependencies, caches, `$eq`
     * keys); rows are kept where their list's array is the same instance.
     */
    reset(target: Record<string, any>): void;
    /** Takes in a state object: at construction, and on a re-set (everything learned from the old one goes). */
    private loadTarget;
    private resetList;
    /** The loop indexes of `row`, outermost first (`$1`, `$2`, …). */
    indexesOf(row: StateRow | null): number[];
    /** An element event wired with `eventToken.<prop>: <name>` — the token is resolved at fire time. */
    fireEventToken(name: string, event: Event, row: StateRow | null): void;
    /** The `$command.<name>` token (declared in `$commandTokens`). */
    command(name: string): Token;
    invoke(name: string, event: Event, row: StateRow | null): unknown;
    /** Calls `fn` on the proxy with the evaluation context at `row`. */
    private callAt;
    /** Queues the bindings on `p` (and patterns under it) in the scope of `row`. */
    enqueueBound(p: Pattern, row: StateRow | null): void;
    /** Reaches every getter occurrence that read `p` (or a pattern under it) at `row`. */
    walkDependents(p: Pattern, row: StateRow | null, visit: Visit): void;
    visitGetter(g: Pattern, row: StateRow | null, visit: Visit): void;
    forSubtree(p: Pattern, fn: (q: Pattern) => void): void;
    /** Every row of every list instance of list pattern `listP`. */
    forAllRows(listP: Pattern, fn: (row: StateRow) => void): void;
    /** Every list instance of list pattern `listP`. */
    private forAllLists;
    /** Rows at g.depth at or under `row` (row.depth <= g.depth). */
    forRowsUnder(row: StateRow, g: Pattern, fn: (row: StateRow) => void): void;
    /** Registers a binding where a change of its location finds it: its row, or the root table. */
    register(b: Binding): void;
    unregister(b: Binding): void;
    enqueue(b: Binding): void;
    /**
     * 5.0: what the update has for `el`, applied before a command calls it: the queued bindings of the element, of what is in it
     * and of what it is in, in a pass's order (inputs before `radio:` / `checkbox:` / `trigger`). Up to 4.x the command ran before
     * them all: `this.payload = entry; this.$command.post.emit()` sent the payload before. Not the `if` conditions and the lists:
     * what they render is the drain's, and a page's view transition's. The bindings stay queued — the drain finds them applied, and
     * applies again, and reports, one that failed here: an update may close the branch it is in, and not need it.
     */
    applyFor(el: Node): void;
    /** Attaches what `later` holds: the end of a mount and of a drain's pass, when what they built is in the page. */
    connect(): void;
    schedule(): void;
    /** Drops the queued work of a cut update loop: what it would have shown waits for the next change. */
    private dropWork;
    /**
     * Cuts an update loop past `max` (`id`: its message): reported with the paths its queued work
     * would have rendered (the console, and DevTools as `state:render-chain-limit`), then dropped.
     */
    private cutLoop;
    drain(): void;
    /** What follows a drain once its page is applied (`held`): `$watch`, the diagnostics, the sweep. */
    private settled;
    /** A binding that failed to apply: reported after the drain. */
    fail(error: unknown, b: Binding): void;
    /**
     * A failure of what has no Binding object, reported like a binding's: a list that failed to sync
     * or render (its `for`), a binding refused as it was attached in a row.
     */
    failAt(error: unknown, path: string, node: Node | null, type: string): void;
    applyBinding(b: Binding): void;
    /** Records an applied binding for `$renderedCallback`. */
    noteRendered(p: Pattern, row: StateRow | null): void;
    /** Starts collecting applied paths when the state declares `$renderedCallback`. */
    watchRendered(): void;
    /** `$renderedCallback` for the paths applied since the last report, then binding failures. */
    report(): void;
    /** Runs a lifecycle hook with the writable proxy; returns its result (awaited by the caller or not). */
    callHook(name: string, args?: unknown[]): unknown;
    /** Calls fn for every row at p.depth that matches `indexes` (a prefix over p's wildcards). */
    private forMatches;
    private getAll;
    private setAll;
    /** `$resolve` takes exactly one index per `*`; `$getAll` / `$setAll` at most one (fewer expands the rest). */
    private checkArity;
}

/**
 * The operations two copies of a state exchange, on plain JSON data (no engine, no DOM).
 * An address is a path whose `*` is a row: its index, or `[field, key]` where `$listKeys` names a key — a row another
 * client moved is still the same row.
 */
type Step$1 = string | number | [field: string, key: unknown];
/** Set a value: `["=", at, value]` (no value: undefined). */
type SetOp = ["=", Step$1[], unknown?];
/** Change a keyed list: rows removed, rows added (each after a key, null: first), and the order when kept rows moved. */
type ListOp = ["~", Step$1[], string, unknown[], [after: unknown, row: any][], unknown[]?];
type Op = SetOp | ListOp;

interface Partial {
    list: string;
    field: string;
    path: string;
    key: string;
}
declare class Paths {
    readonly keyed: Map<string, string>;
    readonly fixed: string[];
    readonly partial: Partial[];
    private readonly out;
    /** The server's: only what the declared shape has goes out, and what it lacks is not lost when a page writes. */
    gate: {
        has(path: string): boolean;
        give(path: string, v: any): any;
        keep(path: string, v: any, mine: any): any;
    } | null;
    constructor(decl: readonly string[], keyed: Map<string, string>);
    /** Whether a write at `path` is shared: whole ("in"), only something under it ("above"), or not. */
    cover(path: string): "in" | "above" | "no";
    /** A copy of the value at `path` without what is left out. */
    strip(v: any, path: string): any;
    /** Whether `v`, for `path`, has something that is left out. */
    mixed(v: any, path: string): boolean;
    /** `v` for `path`, with what is left out taken from what this side has there. */
    graft(v: any, local: any, path: string): any;
    private walk;
}

/** One engine kept equal, at the named paths, to a document others change too (client and server). */

/** What a replica needs of an engine: the engine, or the part of it a volume's state is (`features/remote.ts`). */
type Side = Pick<Engine, "target" | "proxy" | "pattern" | "readData" | "drain">;
declare class Replica {
    readonly engine: Side;
    private readonly server;
    /** Where the engine's patterns have this state: `"board."`, a volume's mount path; the paths here are the state's own. */
    private readonly at;
    /** The shared part of the state, as last agreed. */
    agreed: Record<string, any>;
    readonly paths: Paths;
    private readonly keyed;
    private readonly touchedAt;
    /** Writing what the other side sent: not to be sent back. */
    private quiet;
    constructor(engine: Side, target: any, paths: readonly string[], server: boolean, gate?: Paths["gate"], 
    /** Where the engine's patterns have this state: `"board."`, a volume's mount path; the paths here are the state's own. */
    at?: string);
    /** The shared part of the engine's state now. */
    project(): Record<string, any>;
    /** The rows of a list that is shared only by its fields: the key and those. */
    private rowsOf;
    /** The state's own path of a pattern ("": the mount path itself, which is above all of them). */
    private own;
    written(p: Pattern, row: StateRow | null): void;
    private touch;
    private address;
    /** What the engine's writes since the last call come to. `view`: the shared part as this side last had it. */
    collect(view: () => any, beside?: string[]): Op[];
    /** The server wrote a list shared by its fields: its rows and their fields are the clients' to know. */
    private fields;
    /** The rows this page has take the shared fields' values (it loads the list itself). */
    overlay(list: string, shared: any): void;
    private field;
    silently(fn: () => void): void;
    /**
     * Where `at` is in the engine, and what is there; undefined: its row, or the shared object it is in, is gone. An object that is
     * not shared itself, and not there yet (`user` of `user.name`), is made.
     */
    private find;
    private write;
    /** An agreed operation, written to the engine as the page's code would write it. */
    play(op: Op): void;
    /** Puts what `ops` name back to `doc`, whole. */
    show(doc: any, ops?: readonly Op[]): void;
    agree(ops: readonly Op[]): void;
}

/** What a person may be told. Every other error is the server's own business. */
declare class Refusal extends Error {
}
declare const IS: unique symbol;
type Flat<T> = {
    [K in keyof T]: T[K];
};
/** What a type of `t`, or an object of them, says of a value. What is `t.maybe` may be missing. */
type Of<X> = X extends Type<infer V> ? V : X extends object ? Flat<{
    -readonly [K in keyof X as null extends Of<X[K]> ? never : K]: Of<X[K]>;
} & {
    -readonly [K in keyof X as null extends Of<X[K]> ? K : never]?: Of<X[K]>;
}> : never;
type Joined<U> = (U extends unknown ? (u: U) => void : never) extends (all: infer I) => void ? I : never;
/** `"user.name": X` is `{ user: { name: X } }`. */
type At<P, V> = P extends `${infer K}.${infer Rest}` ? {
    [_ in K]: At<Rest, V>;
} : {
    [_ in P & string]: V;
};
/** The types of the shared paths, read from `access.shape`: `Data<typeof access.shape>`. Nothing of it exists when the program runs. */
type Data<S extends (types: any) => object> = Flat<Joined<{
    [P in keyof ReturnType<S>]: At<P, Of<ReturnType<S>[P]>>;
}[keyof ReturnType<S>]>>;
/** One kind of value. `take`: what came in, built anew, or a Refusal. `give`: what may go out of the server's own value. */
declare abstract class Type<V = unknown> {
    /** For the compiler only: what a value of this type is (`Data`). */
    readonly [IS]?: V;
    readonly nullable: boolean;
    abstract take(v: unknown, path: string): unknown;
    abstract give(v: unknown, path: string, lost: (path: string) => void): unknown;
    /** `v` (built) with what the server's value has beside the shape. */
    keep(v: unknown, _mine: unknown): unknown;
    get inner(): Type;
}
/** What a page asks of a table, in the server's own words: every name here is one the shape has. */
interface Query {
    where: [field: string, how: How, value: any][];
    order: [field: string, down: boolean][];
    offset: number;
    limit: number;
}
declare const HOWS: readonly ["is", "contains", "from", "to"];
type How = (typeof HOWS)[number];
interface TableOptions {
    where?: Record<string, How | How[]>;
    order?: string[];
    limit?: number;
}
/** The whole language of shapes. A limit is part of a type: there is no text or list without one. */
declare const t: Readonly<{
    text: (max?: number) => Type<string>;
    number: (min?: number, max?: number) => Type<number>;
    integer: (min?: number, max?: number) => Type<number>;
    /** A row's key: a text or a whole number. */
    id: (max?: number) => Type<string | number>;
    flag: () => Type<boolean>;
    oneOf: <V extends (string | number)[]>(...values: V) => Type<V[number]>;
    /** null, or no such field. */
    maybe: <X>(of: X) => Type<Of<X> | null>;
    list: <X>(of: X, max?: number) => Type<Of<X>[]>;
    fields: <X extends Record<string, unknown>>(of: X) => Type<Of<X>>;
    /** The rows of a `$remote.windows` list, and what a page may ask of them: nothing is found or sorted by what is not named here. */
    table: <X extends Record<string, unknown>>(of: X, options?: TableOptions) => Type<Of<X>[]>;
}>;
/** For another way in than a page (a webhook's body): what `of` declares, built from a JSON text. Throws at anything else. */
declare function receiver(of: (types: typeof t) => unknown): (body: string) => unknown;
type Shape = (types: typeof t) => Record<string, unknown>;
type Step = string | number | [field: string, key: unknown];
type Built = ["=", Step[], unknown?] | ["~", Step[], string, unknown[], [after: unknown, row: any][], unknown[]?];
interface CommandShape {
    args?: (types: typeof t) => unknown[];
    returns?: (types: typeof t) => unknown;
}
/** What a client asked for, in the server's own words. */
declare class Received {
    #private;
    private constructor();
    static is(v: unknown): v is Received;
}
type Open = Received & {
    readonly page: string;
    readonly at: [string, number] | null;
};
type Push = Received & {
    readonly page: string;
    readonly seq: number;
    readonly ops: Built[];
    readonly was: string[] | null;
    readonly again: boolean;
};
type Look = Received & {
    readonly list: string;
    readonly query: Query;
};
type Call = Received & {
    readonly name: string;
    readonly args: unknown[];
};
declare class Boundary {
    private readonly root;
    private readonly commands;
    constructor(shape: Shape, keyed: ReadonlyMap<string, string>, commands: Iterable<[string, CommandShape]>);
    /** The type at a path the server wrote. */
    private find;
    has(path: string): boolean;
    /** The lists of objects whose rows have no key. */
    keyless(): string[];
    /** Whether what is at `path` may be missing (`t.maybe`), or is not for the pages at all. */
    empty(path: string): boolean;
    open(page: unknown, at: unknown): Open;
    /** `was`: with what is sent again to a server that may have it already: what it was made on (doc.ts `marks`). */
    push(page: unknown, seq: unknown, ops: unknown, was?: unknown, again?: unknown): Push;
    call(name: unknown, args: unknown): Call;
    /** `lists`: the declared windows. */
    look(list: unknown, query: unknown, lists: ReadonlySet<string>): Look;
    /** Throws when a row of the server's own code is not one the pages could be sent. */
    whole(list: string, row: unknown): void;
    /** How many rows the list at `path` may have; undefined: it is no list, or a table, which has as many as its store. */
    most(path: string): number | undefined;
    /**
     * `v` as a rule of access.js is given it: to be read only, and where the rule asks for a field that never comes here, it throws. Without
     * that `row.locked !== true` would let everybody in once `locked` is not in the shape, or not shared (`shared(path)`).
     */
    guard(path: string, v: unknown, shared: (path: string) => boolean): any;
    private guarded;
    isTable(path: string): boolean;
    query(list: string, query: unknown, free?: boolean): Query;
    private op;
    /** The server's value at a path, without what the shape does not have. `undefined`: nothing of it may go. */
    give(path: string, v: unknown, lost: (path: string) => void): any;
    keep(path: string, v: unknown, mine: unknown): any;
    returned(name: string, v: unknown, lost: (path: string) => void): unknown;
}

type Kind = "add" | "change" | "remove" | "move";
interface Asked {
    user: any;
    kind: Kind;
    path: string;
    row: any;
    next: any;
    was: unknown;
    value: unknown;
    /** The server's state before the change, getters and its own fields included: who may do it is asked of this one. */
    state: any;
    /** ... and as it would be after the whole change: for what has to hold then (a total, a number of rows). */
    after: any;
}
type Check<A> = boolean | ((a: A) => unknown);
type Rule = Check<Asked> | {
    [K in Kind]?: Check<Asked>;
};
interface Command extends CommandShape {
    allow: Check<{
        user: any;
        args: unknown[];
        state: any;
    }>;
    run?(state: any, by: {
        user: any;
        args: unknown[];
        refuse(why: string): never;
        write<R>(fn: (state: any) => R): R | Promise<R>;
    }): unknown;
}
interface Access {
    /** What the shared paths, and nothing else, can hold (boundary.ts). */
    shape: Shape;
    write?: Record<string, Rule> | readonly string[];
    commands?: Record<string, Command["allow"] | Command>;
    /** What of `user` the pages may see (it goes to the status path). */
    profile?(user: any): unknown;
}

interface HubOptions {
    /** What the shared paths can hold, and who may change what. Required: without it nothing could come in. */
    access: Access;
    /** How many changes are kept for a page that comes back, or was drawn a while ago (1,000). */
    history?: number;
}
declare class StateSession extends EventTarget {
    private readonly hub;
    user: unknown;
    static wcBindable: {
        readonly protocol: "wc-bindable";
        readonly version: 1;
        readonly properties: readonly [{
            readonly name: "patch";
            readonly event: "wcs-state:patch";
        }];
        readonly commands: readonly [{
            readonly name: "open";
            readonly async: true;
        }, {
            readonly name: "push";
            readonly async: true;
        }, {
            readonly name: "call";
            readonly async: true;
        }, {
            readonly name: "window";
            readonly async: true;
        }];
    };
    /** The rows this page has of each table, as it was last sent them. */
    readonly windows: Map<string, Window>;
    /** What it asked for last. */
    readonly asked: Map<string, Query>;
    private closed;
    revoked: boolean;
    page: string | null;
    id: string;
    constructor(hub: StateHub, user: unknown);
    get "patch"(): null;
    "open"(page: unknown, at: unknown): unknown;
    "push"(page: unknown, seq: unknown, ops: unknown, was?: unknown, again?: unknown): unknown;
    "call"(name: unknown, args: unknown): unknown;
    "window"(list: unknown, query: unknown): unknown;
    /** The same person with other claims (a role taken away, a refreshed token): the next change is judged by them, and the page has them. */
    "renew"(user: unknown): void;
    /** `revoked`: what is still waiting for its turn is not done any more. */
    "close"(revoked?: boolean): void;
    get ended(): boolean;
    /** A page's number counts for its user only. */
    scope(id: string): string;
}
/**
 * What saves the rows of several Cores as one, in a transaction of the database they share: all of it, or a throw (stale: as a
 * store's). A Core names the property that has it (`static tables = { rows: { …, together: "file" } }`); those where it is the
 * same object are saved by it when one change is about the rows of two or more of them. Once it has answered (stale, too), what
 * each Core says of its rows is what is stored.
 */
interface Joint {
    "save"(all: {
        core: any;
        name: string;
        changes: RowChanges;
    }[], undo: boolean): unknown;
}
interface Window {
    query: Query;
    id: string;
    rows: any[];
    total: number | null;
}
/** Rows to be written (`was`: as they were read, undefined for a new one) and removed. A store refuses as stale what is not as it `was`. */
interface RowChanges {
    put: {
        row: any;
        was: any;
    }[];
    del: {
        key: unknown;
        was: any;
    }[];
}
/** `code`: the store's `reason`. */
declare class NotSaved extends Refusal {
    readonly "code": string;
    constructor(code: string);
}
declare class StateHub {
    private readonly options;
    private readonly feeds;
    private readonly stores;
    /** What `$remoteRows` asked for: whole rows, or fields of rows that are there. */
    private readonly direct;
    private readonly tables;
    /** The lists of `$remote.windows`. */
    readonly windowed: ReadonlySet<string>;
    private readonly windows;
    private readonly queue;
    private busy;
    /** Jobs the engine is ahead with, in order. */
    private readonly mine;
    /** While a job runs the server's code: what it writes is that job's. */
    private capture;
    /** Jobs nobody waits for: not saved yet, or just now. */
    private readonly strays;
    private readonly flying;
    readonly sessions: Set<StateSession>;
    readonly engine: Engine;
    readonly rep: Replica;
    rev: number;
    /** This run of the server: a number of another run says nothing here. */
    readonly run: `${string}-${string}-${string}-${string}-${string}`;
    /** The "page" of `add`: nobody is told it. */
    private readonly adder;
    private added;
    private readonly log;
    /** How long they are, together: a few large changes are not kept like many small ones. */
    private logged;
    /** Whether anything was changed here since the stores were read: if not, nothing is lost with this hub. */
    "wrote": boolean;
    /** The definition with the shared part as it is now, for the page a server draws. One object, refreshed. */
    private readonly drawn;
    private readonly acked;
    /** What was refused of late, by page: one whose link was cut before it was told hears it when it is back. */
    private readonly refused;
    /** Where a change is refused that was made on what is not there any more. */
    private readonly guard;
    /** Pages are drawn one after another: `drawn` is one object, and has one person's profile in it at a time. */
    private drawing;
    /** What pages ask, and what is asked again for them after a change: neither waits for the other. */
    private readonly asks;
    private readonly checks;
    /** Tables that could not be read for a page: asked again in a moment. */
    private readonly behind;
    readonly boundary: Boundary;
    private readonly commands;
    private readonly judge;
    constructor(definition: any, options: HubOptions);
    "session"(user?: unknown): StateSession;
    /**
     * Rows the server itself made for `user` (what was uploaded): judged, saved and sent as if a page of theirs had added them.
     * `{ ok: true }`, or `{ ok: false, reason }`.
     */
    "add"(user: unknown, list: string, rows: any[]): unknown;
    /** Whether `v` is as access.shape says at `path`: what was kept before the shape was changed may not be. */
    "fits"(path: string, v: unknown): boolean;
    /** Whether a row's field at `path` (`items.*.note`) may have no value: a column that is new has none in the rows there are. */
    "empty"(path: string): boolean;
    /** Whether `path` is a table of `$remote.windows`: read by its queries only. */
    "isTable"(path: string): boolean;
    /** Whether something is still being judged or saved. */
    "saving"(): boolean;
    /** Shared paths that are not in `given` (what the Cores are bound to): they are in this process only, and gone with it. */
    "loose"(given: string[]): string[];
    "read"<R>(fn: (s: any) => R): R;
    /**
     * Changes the state as one job: all of it is saved and sent, or none of it stays. Returns what `fn` returned once it is
     * saved — at once, or a promise when a store needs time or other jobs are before it. Throws / rejects when it is not saved.
     */
    "write"<R>(fn: (s: any) => R): R | Promise<R>;
    /** The page of `user`, drawn by `render` from `current(user, more)`, which nobody else touches until it is done. */
    "draw"<R>(user: unknown, more: object | undefined, render: () => R | Promise<R>): Promise<R>;
    /**
     * What `compile(html, { states: { "/state.js": hub.current() } })` of @wcstack/server-lite draws: call it before each
     * render, and one render at a time (`draw` sees to both). The status path carries where the page is in the changes, and `more`:
     * what the page finds in its own address, and a server that draws it cannot.
     */
    "current"(user?: unknown, more?: object): any;
    private fresh;
    /**
     * Binds an I/O node's Core (its `static wcBindable`) to paths, as `data-wcs` does an element: a property writes its path
     * when its event comes, an input is written when its path changes, and `command.<name>` is called with the new value.
     */
    "bind"(core: any, map: Record<string, string>): () => void;
    profile(user: any): unknown;
    /** Ends the sessions of the users `test` names (signed out, taken off the room). */
    "disconnect"(test: (user: any) => boolean): void;
    touched(path: string): void;
    private feed;
    private readonly lost;
    /** Where everything a client asks for is done. What the boundary did not make is not looked at. */
    take(s: StateSession, receive: () => Received): unknown;
    private open;
    private look;
    /** Reads what a page asks for, and only then stands in line with it: a slow search keeps nobody's change waiting. */
    private ask;
    private wants;
    private push;
    /**
     * What is still to be done of a change that says what it was made on: a page guards the place, or another run of the server, or
     * another server, may have saved it, and its answer never came (`again`). What
     * is there already is not done twice, and what somebody else wrote since is not written over.
     */
    private left;
    /**
     * A list saved row by row has the order of its store: a new row is the last one, for everybody and from the start, and rows
     * are not moved. (Said to be done, it would be gone with the next start.)
     */
    private placed;
    /** The operations that do something, or why they may not be done. */
    private refuse;
    /** An engine of its own with the state as it is once `doc` is the shared part. (A table's rows are in none.) */
    private with;
    private call;
    private transact;
    private pump;
    /** The table rows `ops` are about, read: by list, then by key. */
    private load;
    private steps;
    /** The server's own `put`s and `change`s as what they come to on the rows that are there now. */
    private settled;
    /** Gives the stores `all`; of more than one it is their rows, saved as one. */
    private put;
    private undo;
    /** The rows of a list shared whole that `next` has otherwise than `was`, with the server's own fields. */
    private rowsOf;
    private given;
    private fill;
    /** Asks again what each page asked of the tables; what became different, by page. One question is asked once. */
    private refresh;
    /** A page has other rows than it should, and does not know: once more, until they can be read. */
    private later;
    /** What a table has may be something else by now. */
    private told;
    private sendRows;
    /** `state.$remoteRows("cards")`: a table for the server's own code (a method, `$on`, a command's `run`). */
    rows(list: string): unknown;
    /** A page, and its last change that was answered. (The one heard of last is the last one here; those that left long ago are forgotten.) */
    private remember;
    private end;
    /** What the engine should show: what is agreed, and on top what the server's own code wrote that is not saved yet. */
    private readonly view;
    /** A copy of each shared path that no store keeps. */
    private unsaved;
    /** Takes a job that is not to be out of the engine again. */
    private back;
    /** What a store has now (at the start, or since another program wrote it) is what is agreed. */
    private reload;
    drained(): void;
    private commit;
}
declare function createStateHub(definition: any, options: HubOptions): StateHub;

export { NotSaved, Refusal, StateHub, StateSession, createStateHub, receiver };
export type { Access, Asked, Command, Data, How, HubOptions, Joint, Query, RowChanges, Rule, Shape };
