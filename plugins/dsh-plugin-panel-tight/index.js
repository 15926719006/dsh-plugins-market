/**
 * Host half of `@local/dsh-plugin-panel-tight`.
 *
 * The whole plugin is a stylesheet injected by the browser half, so there is
 * nothing to do on the Host: this module exists because a bundle needs a row,
 * and because installing the package has to be a no-op for the server side.
 */
export function apply() {}
