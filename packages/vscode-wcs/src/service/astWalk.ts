/**
 * Shared Acorn AST child-traversal helpers for `packages/vscode-wcs/src/`.
 */
import type { AnyNode } from 'acorn';

export function isAstNode(value: unknown): value is AnyNode {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

export function forEachAstChild(node: AnyNode, fn: (child: AnyNode) => void): void {
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isAstNode(item)) fn(item);
    } else if (isAstNode(value)) {
      fn(value);
    }
  }
}

export function astChildren(node: AnyNode): AnyNode[] {
  const out: AnyNode[] = [];
  forEachAstChild(node, (child) => { out.push(child); });
  return out;
}

/** Every node under `node`, depth first. */
export function* walkAstNodes(node: AnyNode): Generator<AnyNode> {
  yield node;
  for (const child of astChildren(node)) {
    yield* walkAstNodes(child);
  }
}
