/**
 * Has the page's Turbo and its `<wcs-state>` work together. It listens to Turbo's events and reaches the state through
 * its public ways only, so neither has to be loaded yet. Call it before @wcstack/state binds the page: the page as the
 * server wrote it is what Back starts from.
 */
declare function bootstrapTurbo(): void;

export { bootstrapTurbo };
