/**
 * client.volume.test.ts — ボリューム（`<wcs-state mount>`）に置いた `$remote` は、ルートに置いたものと同じに動く。client.test.ts の試験を、
 * 状態を `shop.room` に接ぎ木したページで、もう一度すべて走らせる。ボリュームだけのことは volume.test.ts にある。
 */
import { place } from "./support";

place.mount = "shop.room";
await import("./client.test");
