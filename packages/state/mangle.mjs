// Internal property names the bundles shorten (esbuild `mangleProps`): about 1 KB of the
// core's gzip size. One build shortens a name the same way in every output, so the add-ons of
// the split build (`features/*`) reach the core through these names too.
//
// Only names nothing outside the build reads or writes belong here. Never:
// - a DOM name the bundle reads or writes on a DOM object (a name shared with one, as `children`,
//   is reached quoted there: `this["children"]`; __tests__/quality-core.test.ts checks that no
//   access of a name here resolves to a lib declaration), a protocol key (transition-runner,
//   binder, wc-bindable declarations, the SSR builder's `build` / `reset`; a key the DevTools hook
//   registry shares, as `register`, is written and called quoted there), a config key, a public
//   method, or a field DevTools may reach (`engine`, the registry's `factory` / `arity`);
// - a key of an object shared with @wcstack/state's bundle (the naming ledger's `counter` /
//   `assigned` / `warned`);
// - a built-in's method or property the bundle touches (`resolve`, `apply`, `map`, `has`, a
//   stream reader's `read`; `index` is here, so a RegExp match's is never read — splitMustache
//   takes the regex's `lastIndex`);
// - a name code reaches by a string.
// An object the author writes or reads is accessed with quoted keys (a `$stream` definition,
// the `$errorCallback` info). __tests__/bundle.test.ts and split.test.ts run the conformance
// scenarios on builds with this list — they caught `index`, `read`, the hook slots and a
// `$stream` definition's `initial`. `initial` is not listed since 5.0: it is a wc-bindable input's key too
// (the `initial: "target"` hint), and __tests__/protocol-sources.test.ts checks those against this list.
const NAMES = `
  pattern patterns depth kind lists strategy branches parentRow delegated chain owner exclude alive
  propSegments propModifiers propName statePathName inFilters outFilters twoWay untracked
  readUntracked readGetter readData evalGetter applyBinding visitGetter walkDependents enqueueBound
  enqueue enqueueSlots slotBinding schedule noteRendered callHook
  rootBindings rootLists childList rootValue dirtyLists scheduled frames depthNow slotCount readonlyDepth
  dependents dependentSet addDependent crossSources underGetter indexWatchers
  eqSubs eqIndexWatchers eqIndexKeys rootEqSubs subscribeEq rekeyEqUnder rekeyEqIndex syncListsUnder
  rowRemoved indexChanged itemChanged invalidate onWrite onIndexChange resetRow forSubtree forAllRows forRowsUnder
  onPatternCreated registerAccessors fireEventToken indexesOf forMatches drainFn
  subscribers elementValue writeBack typeName removeNodes viewOf isUnder rowViews queued applying
  nodePaths scratch lazy specs slots bound cleanups
  bindingType node path row ctx plan list view rows item extra cache slot custom prevent stop init anchor
  first last nodes current token events top parent byPath queue errors filterName setter listener draining
  watchRendered resolveConnected rejectConnected receiveInitial report rendered sync update dispose write
  children filters forget resetList deliverFn stale staleLists
  invalidateUnder checkArity resolveInitialize claimed occurrence loadState onCreate unregister changed mark dropped
  dropWork fedBack codeWrote wrote feeding unchainFn renderedFn markupAccessor cutLoop chainCut cutTask reported fed carried unsettled held settled inApply
  listsByArray mirror shared landed loadTarget forListsUnder forAllLists api callAt rowOf refuseWrite
  explain render beforeWrite written getterReached listSynced drained declare claim dollar failed hostBinding hostOf streamed given
  componentScope ssrMark adopt adoptScope nativeCommand declared tags mustache delegates delegateTo planned load noticed unfile epoch failAt trySync
  index component exports bindings arr sources drain register setAll fragment controller connected disconnected prop registered fold
  activate deactivate startAll abortAll stopAll consume watch stream hit expr pos started level headAt dispatch fail invoke
  head lead tail touched posted sharing track drop single nested peek inner outer hits synth watches eachRow settle restart skip
  literals members watchIndex root lenient built rerun pinned dead markup loose sweep prune reads dropDependent unlink relative
  later connect cssStates phase touchedAt agreed missed silently overlay graft partial project rowsOf mixed hold chosen
`.trim().split(/\s+/);

export const MANGLE_PROPS = new RegExp(`^(?:${NAMES.join("|")})$`);
