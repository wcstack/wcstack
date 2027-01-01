import { describe, expectTypeOf, it } from "vitest";
import type { Data, Shape } from "../../src/hub";

const of = <S extends Shape>(shape: S): S => shape;
const shape = of((t) => ({
  items: t.list({ id: t.id(), kind: t.oneOf("a", "b"), at: t.maybe(t.integer()), tags: t.list(t.text(9)) }, 5),
  "user.name": t.text(50),
  "user.admin": t.flag(),
  note: t.maybe(t.fields({ text: t.text() })),
  rows: t.table({ id: t.text(), total: t.number() }),
}));

describe("Data: access.shape から取り出した型", () => {
  it("共有するパスの値の型になる", () => {
    type D = Data<typeof shape>;
    expectTypeOf<D["items"][number]["id"]>().toEqualTypeOf<string | number>();
    expectTypeOf<D["items"][number]["kind"]>().toEqualTypeOf<"a" | "b">();
    expectTypeOf<D["items"][number]["tags"]>().toEqualTypeOf<string[]>();
    expectTypeOf<D["items"][number]>().toExtend<{ at?: number | null }>();
    expectTypeOf<{ id: 1; kind: "a"; tags: [] }>().toExtend<D["items"][number]>();
    expectTypeOf<D["user"]["name"]>().toEqualTypeOf<string>();
    expectTypeOf<D["user"]["admin"]>().toEqualTypeOf<boolean>();
    expectTypeOf<NonNullable<D["note"]>["text"]>().toEqualTypeOf<string>();
    expectTypeOf<D["rows"][number]["total"]>().toEqualTypeOf<number>();
  });
});
