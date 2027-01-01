// An app's own elements as an A2UI catalog: their wc-bindable declaration says what they take and tell, and
// `wcstack.types` (docs/wcstack-manifest-schema.md §3) the types. Runs without a DOM, so the agent's side can use it.
import { CATALOGS, isObject, type ISpec, type Json, type Kind } from "./specs.js";
import type { IWcBindable } from "./protocol/wcBindable.js";

/** One member's entry in `wcstack.types`; `description` is for the model. */
export interface IPartMember { readonly schema?: Json; readonly description?: string }

export interface IPart {
  /** The component's name in the catalog: letters, digits and underscores. */
  readonly name: string;
  /** The element that draws it. */
  readonly tag: string;
  /** What it is for, and when to use it: the model reads this. */
  readonly description?: string;
  /** The element class's `static wcBindable`. Left out, it is read from the class `tag` is defined with. */
  readonly wcBindable?: IWcBindable;
  /** The `wcstack.types` entry of the tag. An input without a type is not offered. */
  readonly types?: { readonly inputs?: Readonly<Record<string, IPartMember>>; readonly observables?: Readonly<Record<string, IPartMember>> };
  /** The inputs an agent must give. */
  readonly required?: readonly string[];
}

export interface ICatalogResult {
  /** The catalog as JSON Schema: give it to the agent's side (`@a2ui/agent`'s `CatalogConfig`, or a file). */
  readonly catalog: Json;
  /** `<tag>.<member>` of what the agent is not offered: an input nothing says the type of, an event `data-wcs` cannot name. */
  readonly omitted: readonly string[];
}

const DYNAMIC: Record<string, [Kind, string]> = {
  string: ["string", "DynamicString"], number: ["number", "DynamicNumber"], integer: ["number", "DynamicNumber"], boolean: ["boolean", "DynamicBoolean"],
};
const NAME = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;
const ref = (name: string): Json => ({ $ref: `common_types.json#/$defs/${name}` });

/** `wcstack.types`' schema -> how the renderer checks it, and how the catalog says it. */
function typed(schema: Json): [Kind, Json] {
  if (Array.isArray(schema.enum) && schema.enum.every((v) => typeof v === "string")) return [schema.enum, { type: "string", enum: schema.enum }];
  if (typeof schema.type === "string" && Object.hasOwn(DYNAMIC, schema.type)) { const [kind, name] = DYNAMIC[schema.type]; return [kind, ref(name)]; }
  if (schema.type === "array" && isObject(schema.items) && schema.items.type === "string") return ["strings", ref("DynamicStringList")];
  return ["value", ref("DynamicValue")];
}

/**
 * Makes the catalog `catalogId` of `parts` and lets `<wcs-a2ui>` draw it. An input is offered with its type, and each
 * event output (`semantics: "event"`) as an action, `on` and its name (`rated` -> `onRated`).
 */
export function defineCatalog(catalogId: string, parts: readonly IPart[]): ICatalogResult {
  const fail = (message: string): never => { throw new Error(`[@wcstack/a2ui] defineCatalog("${catalogId}"): ${message}`); };
  const components: Json = {}, specs: Record<string, ISpec> = {}, omitted: string[] = [];
  for (const { name, tag, description, types, required = [], wcBindable } of parts) {
    if (!NAME.test(name) || name === "Surface") fail(`"${name}" cannot be a component's name.`);
    if (Object.hasOwn(specs, name)) fail(`"${name}" is there twice.`);
    const bindable = wcBindable ?? (globalThis.customElements?.get(tag) as { wcBindable?: IWcBindable } | undefined)?.wcBindable
      ?? fail(`<${tag}> has no wcBindable declaration (is it defined yet?).`);
    const props: Record<string, Kind> = {}, schema: Json = { component: { const: name } }, inputs: string[] = [], events: Record<string, string> = {};
    for (const input of bindable.inputs ?? []) {
      const member = types?.inputs?.[input.name];
      if (!member?.schema) { omitted.push(`${tag}.${input.name}`); continue; }
      const [kind, json] = typed(member.schema);
      props[input.name] = kind;
      schema[input.name] = { ...json, ...(member.description && { description: member.description }) };
      inputs.push(input.name);
    }
    for (const p of bindable.properties) {
      if (p.semantics !== "event") continue;
      if (!/^[\w-]+$/.test(p.event)) { omitted.push(`${tag}.${p.name}`); continue; }   // (`on` and the event's name is a binding: no ":" in it)
      const key = `on${p.name[0].toUpperCase()}${p.name.slice(1)}`, about = types?.observables?.[p.name]?.description;
      props[key] = "action";
      schema[key] = { ...ref("Action"), ...(about && { description: about }) };
      events[key] = p.event;
    }
    for (const k of required) if (!Object.hasOwn(props, k)) fail(`${name} requires "${k}", which is not offered.`);
    components[name] = { type: "object", ...(description && { description }), properties: schema, required: ["component", ...required] };
    specs[name] = { props, required, element: { tag, inputs, events } };
  }
  CATALOGS.set(catalogId, specs);
  return {
    omitted,
    catalog: {
      $schema: "https://json-schema.org/draft/2020-12/schema", $id: catalogId, catalogId, protocolVersion: "1.0", title: catalogId,
      components, functions: {},
      $defs: { anyComponent: { oneOf: Object.keys(components).map((k) => ({ $ref: `#/components/${k}` })), discriminator: { propertyName: "component" } }, anyFunction: { oneOf: [] } },
    },
  };
}
