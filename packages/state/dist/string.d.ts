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

/** A node of the parsed page: parse5's default tree, of which only what is read is declared. */
interface StringNode {
    nodeName: string;
    tagName?: string;
    namespaceURI?: string;
    attrs?: {
        name: string;
        value: string;
        prefix?: string;
    }[];
    childNodes?: StringNode[];
    parentNode?: StringNode | null;
    /** A `<template>`'s. */
    content?: StringNode;
    /** A text's. */
    value?: string;
    /** A comment's. */
    data?: string;
    sourceCodeLocation?: {
        startLine: number;
        startCol: number;
    } | null;
}
/** What a page is drawn for. */
interface StringPage {
    /** The request's URL, when the caller gave it. */
    url: URL | null;
    /** The page's `<base href>`, when the caller gave it. */
    baseHref: string | null;
}
/** What a package read of a page, before any of it is drawn. */
interface StringPrepared {
    /** The page is drawn the same way (from the same `reading`) for every request with this key. */
    key: string;
    /** For `draw`. It must not hold what differs between requests of one key. */
    reading: unknown;
    /** For what runs while one request is drawn (`StringRender.request`). */
    request: unknown;
}
/** One render, for what runs in it. */
interface StringRender extends StringPage {
    /** What the package's `prepare` returned for this request. */
    readonly request: unknown;
    /** The page needs a DOM after all: the render fails with `error`. */
    refuse(error: Error): void;
}
/** The attributes of a host as they are drawn, its bindings applied. */
interface StringHost {
    get(name: string): string | null;
    readonly attributes: readonly (readonly [name: string, value: string])[];
}
type StringElementMaker = (render: StringRender) => StringElement;
/**
 * What a package's `draw` writes one of its elements with. (No name here may be one that @wcstack/state's build
 * shortens — packages/state/mangle.mjs; its protocol-sources test checks this.)
 */
interface StringDrawing {
    /** The page. */
    readonly page: StringNode;
    /** The element is the page's own, not in a `for:` / `if:` template. */
    readonly inPage: boolean;
    /** This page cannot be drawn: `what` says why. */
    refuse(what: string): never;
    /** Writes HTML: the same for every request, or what the function gives in one. */
    html(html: string | ((render: StringRender) => string)): void;
    /** Writes what `parent` holds, with its bindings, as the page's own content. */
    contents(parent: StringNode): void;
    /**
     * Runs `n` as an element made by `make`: it connects, its bindings are made, the work it started is waited for, and
     * it is written with the attributes it ends with. It may hold texts, and the elements of `parts`, made the same way;
     * with `content`, that writes what it holds instead.
     */
    live(n: StringNode, make: StringElementMaker, options?: {
        parts?: Record<string, StringElementMaker>;
        content?: () => void;
    }): void;
    /**
     * Writes `n` with its bindings applied to its attributes. `inputs`: the properties that reflect to one; every other
     * property is refused. `attributes`: the attributes a binding of the page's own element may write (in a row, any). Then
     * `after` gives what follows the element, with `inner` for the HTML of what it held; null leaves that where it was.
     */
    host(n: StringNode, options: {
        inputs: Record<string, string>;
        attributes: readonly string[];
        after: (host: StringHost, inner: () => string, render: StringRender) => string | null;
    }): void;
}
interface StringElements {
    readonly protocol: "wcstack-string-elements";
    /** The package, and its version: server-lite takes the elements of its own major.minor. */
    readonly package: string;
    readonly release: string;
    readonly tagNames: readonly string[];
    /** Reads the page for this request. What it throws is why the page cannot be drawn. */
    prepare?(page: StringNode, request: StringPage): StringPrepared;
    draw(n: StringNode, drawing: StringDrawing, reading: unknown): void;
    /** Defines the package's elements in the page's DOM instead: for a page @wcstack/server draws with happy-dom. */
    bootstrap(): void | Promise<void>;
}
/** The document of a StringElement: what the elements that run here read of one. */
interface StringDocument {
    readonly baseURI: string;
    readonly defaultView: {
        readonly location: URL;
    } | null;
    querySelector(tag: string): StringElement | null;
}
/**
 * HTMLElement for an element that shows nothing itself (`<wcs-fetch>`): attributes, events, and the elements it holds. A
 * selector is one tag name. What is not here throws, and so is seen.
 *
 * It is no EventTarget: Node's takes only its own events, and while @wcstack/server renders in the same process the
 * global `CustomEvent` is its window's.
 */
declare class StringElement {
    #private;
    localName: string;
    isConnected: boolean;
    parentNode: StringElement | null;
    childNodes: (StringElement | string)[];
    ownerDocument: StringDocument | null;
    readonly customElementRegistry: {
        get: () => unknown;
        upgrade: () => void;
        whenDefined: () => Promise<unknown>;
    };
    addEventListener(type: string, call: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
    removeEventListener(type: string, call: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
    /** At the element itself: no event of these elements is listened to further up. A listener that throws stops no other. */
    dispatchEvent(event: Event): boolean;
    /** Puts the element in its page, not connected yet. */
    $place(localName: string, attributes: Iterable<readonly [string, string]>, parent: StringElement | null, document: StringDocument): void;
    /** As the upgrade of an element of the page does. */
    $connect(): void;
    $disconnect(): void;
    get attributes(): {
        name: string;
        value: string;
    }[];
    getAttribute(name: string): string | null;
    hasAttribute(name: string): boolean;
    setAttribute(name: string, value: unknown): void;
    removeAttribute(name: string): void;
    /** `style.display`, which is all these elements write. */
    get style(): {
        display: string;
    };
    get classList(): {
        toggle(name: string, on: boolean): void;
    };
    get children(): StringElement[];
    get textContent(): string;
    querySelectorAll(tag: string): StringElement[];
    querySelector(tag: string): StringElement | null;
    contains(node: unknown): boolean;
    attachShadow(): void;
}

/**
 * The parsed page, and its HTML again. The nodes are parse5's (its default tree): the caller parses, so that this
 * package depends on no parser. Only what is read here is declared.
 */
interface Attribute {
    name: string;
    value: string;
    prefix?: string;
}
interface ParsedNode {
    nodeName: string;
    tagName?: string;
    namespaceURI?: string;
    attrs?: Attribute[];
    childNodes?: ParsedNode[];
    parentNode?: ParsedNode | null;
    /** A `<template>`'s. */
    content?: ParsedNode;
    /** A text's. */
    value?: string;
    /** A comment's. */
    data?: string;
    sourceCodeLocation?: {
        startLine: number;
        startCol: number;
    } | null;
}

/**
 * A page drawn as text, without a DOM: the HTML @wcstack/server gives for the same page (docs/server-lite-design.md).
 *
 * `compilePage` reads the parsed page once and makes the list of what to write — a string, or a function that writes
 * what a binding gives. Its rules are the walker's (dom/plan.ts walkBindings, whose `elementSpecs` / `textSpec` /
 * `directive` read the bindings here too) and the marks are ssr/ssr.ts's. `drawPage` makes an engine for one render
 * and writes the page from it.
 *
 * What is not known is refused, with where it is in the page: a page is never drawn differently from a DOM without a
 * word. A kind of binding added to dom/view.ts is refused until it is written here (see `bind`).
 */

/** Why a page cannot be drawn as text, and where that is in it (1-based; null when it is not in the HTML). */
interface Reason {
    message: string;
    line: number | null;
    column: number | null;
}
/** The page cannot be drawn as text: `reasons` says why. */
declare class UnsupportedPageError extends Error {
    readonly reasons: Reason[];
    readonly code = "wcs/ssr-unsupported";
    constructor(reasons: Reason[]);
}
/** Parses `html` as the content of `context` (parse5's `parseFragment(context, html)`). */
type ParseContent = (context: ParsedNode, html: string) => ParsedNode;
/** Where the page's `<wcs-state>` takes its state from. */
interface StateSource {
    /** The state as JSON (`json=`, or the script `state=` names). */
    json: string | null;
    /** `src=`. */
    src: string | null;
    /** The text of the inline module. */
    inline: string | null;
    /** Where the inline module's text begins in the page. */
    at: {
        line: number;
        column: number;
    } | null;
}
interface CompiledPage {
    /** Empty when the page can be drawn. */
    reasons: Reason[];
    source: StateSource;
    /** Where each volume (`<wcs-state mount="p">`) takes its state from, in the page's order. */
    volumes: StateSource[];
    /** For `drawPage` only. */
    mounts: ParsedNode[];
    mustache: boolean;
    ops: Op[];
    templates: string;
    lives: Live[];
}
/** A volume's state, or why it did not load. */
type VolumeState = {
    state: Record<string, any>;
} | {
    error: unknown;
};
/** A package's elements, and what it read of this page (its `prepare`). */
interface PageElements {
    elements: StringElements;
    reading: unknown;
}
/** An element of the page that runs while it is drawn. */
interface Live {
    n: ParsedNode;
    /** Its bindings, as they are written. */
    text: string | null;
    make: StringElementMaker;
    /** The package it is of, by its place. */
    from: number;
    /** The element it is in, by its place (-1: none), and what it holds. */
    within: number;
    holds: (string | number)[];
}
/** One drawing of a page. */
interface Context {
    engine: Engine;
    /** The page's templates, for `<wcs-ssr>`. */
    templates: string;
    /** The engine's patterns, by the place that reads each (see Compiler.at). */
    patterns: Pattern[];
    /** The options drawn so far of the `<select>` being drawn. */
    options: Option[];
    /** The page's elements that run, and each package's view of this render. */
    running: StringElement[];
    renders: StringRender[];
}
type Op = string | ((c: Context, row: StateRow | null, out: string[]) => void);
interface Option {
    /** Where its `selected` goes in the output. */
    at: number;
    /** Its `selected` attribute, drawn at `at`. */
    attr: string | null;
    /** Disabled when the select took its first one; and in the end. */
    disabled: boolean;
    off: boolean;
    text: string;
    /** Not in a view's rows: there before them. */
    first: boolean;
}
/** What the elements of a page are told of the request. */
interface DrawOptions {
    /** The request's URL; without it, `base` is what a relative URL is read with. */
    url?: URL | null;
    base?: string | null;
    baseHref?: string | null;
    /** What each package's `prepare` gave for this request, in the order of `compilePage`'s elements. */
    requests?: readonly unknown[];
    /** What each of `CompiledPage.volumes` loaded. */
    volumes?: readonly VolumeState[];
    /** Waits for what the elements started; false: it is late, and the page is drawn without it. */
    wait?: (work: Promise<unknown>) => Promise<boolean>;
}
/**
 * Draws the page from `state`, the object its `<wcs-state>` would load. As a page does on a server: `$connectedCallback`
 * runs and is waited for, and what the page's elements started then; `$watch` and `$stream` do not start, and a binding
 * that fails is reported and leaves what the page wrote.
 */
declare function drawPage(page: CompiledPage, state: Record<string, any>, options?: DrawOptions): Promise<string>;

/**
 * A state's definition, copied for one use of it: the engine writes into its state object, and a server's requests
 * share the module the definition comes from (`@wcstack/state/headless`, and `./string` for @wcstack/server-lite).
 */
declare const copyState: (definition: Record<string, any>) => Record<string, any>;

/** Reads a parsed page once (`parse` null: there is no parser, and an `html:` binding is refused): what stands in the way of drawing it (`reasons`), where its state is, and how to draw it. `mustache`: the state's `$behavior.enableMustache`. */
declare function compilePage(root: ParsedNode, parse: ParseContent | null, elements?: readonly PageElements[], mustache?: boolean): CompiledPage;

export { UnsupportedPageError, compilePage, copyState, drawPage };
export type { CompiledPage, DrawOptions, PageElements, ParseContent, ParsedNode, Reason, StateSource, StringElements, VolumeState };
