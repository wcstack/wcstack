import { afterAll } from "vitest";
import { bootstrapState, installFeatures } from "../../state/src/index";
import { ALL_FEATURES } from "../../state/src/features/all";

// 描画は本物の @wcstack/state（src）で確かめる。state を差し替えた代役は置かない。
// （A2UI_CORE=1 は add-on のない /core の頁。どちらでも同じに描く）
if (!process.env.A2UI_CORE) installFeatures(ALL_FEATURES);
bootstrapState();
// happy-dom に無いもの
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
afterAll(() => { document.body.innerHTML = ""; });
