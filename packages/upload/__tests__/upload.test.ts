import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { bootstrapUpload } from "../src/bootstrapUpload";
import { setConfig } from "../src/config";
import { WcsUpload } from "../src/components/Upload";
import { MockXMLHttpRequest, createMockFile } from "./helpers/mockXhr";

describe("WcsUpload コンポーネント", () => {
  let originalXHR: typeof XMLHttpRequest;

  beforeEach(() => {
    originalXHR = globalThis.XMLHttpRequest;
    (globalThis as any).XMLHttpRequest = MockXMLHttpRequest;
    MockXMLHttpRequest.resetInstances();
    setConfig({ autoTrigger: false });
    bootstrapUpload();
  });

  afterEach(() => {
    globalThis.XMLHttpRequest = originalXHR;
    vi.restoreAllMocks();
  });

  function createElement(attrs: Record<string, string> = {}): WcsUpload {
    const el = document.createElement("wcs-upload") as WcsUpload;
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, value);
    }
    return el;
  }

  it("カスタム要素として登録されている", () => {
    expect(customElements.get("wcs-upload")).toBe(WcsUpload);
  });

  it("wcBindableが正しく定義されている", () => {
    expect(WcsUpload.wcBindable.protocol).toBe("wc-bindable");
    expect(WcsUpload.wcBindable.properties).toHaveLength(8);
    const names = WcsUpload.wcBindable.properties.map(p => p.name);
    expect(names).toEqual(["value", "loading", "progress", "error", "status", "errorInfo", "trigger", "files"]);
  });

  it("wcBindable inputsがShellの設定可能サーフェスを宣言している", () => {
    const inputs = WcsUpload.wcBindable.inputs!;
    expect(inputs.map(i => i.name)).toEqual(
      ["url", "method", "fieldName", "body", "multiple", "maxSize", "accept", "manual", "files", "trigger"]
    );
  });

  it("wcBindable inputsはattributeヒントを持たない（setterが自己反映するため二重設定を避ける）", () => {
    const inputs = WcsUpload.wcBindable.inputs!;
    expect(inputs.every(i => i.attribute === undefined)).toBe(true);
  });

  it("wcBindable commandsはCoreと同じupload(async)/abortで、要素のupload()は url と files を要る（Core は引数で受ける）", () => {
    const commands = WcsUpload.wcBindable.commands!;
    expect(commands.map(c => c.name)).toEqual(["upload", "abort"]);
    expect(commands.find(c => c.name === "upload")!.async).toBe(true);
    expect(commands.map(c => [c.name, c.requires])).toEqual([["upload", ["url", "files"]], ["abort", undefined]]);
    const members = [...WcsUpload.wcBindable.properties.map(p => p.name), ...WcsUpload.wcBindable.inputs!.map(i => i.name)];
    for (const c of commands) for (const r of c.requires ?? []) expect(members, `${c.name} → ${r}`).toContain(r);
  });

  it("trigger/filesはproperties（観測）とinputs（設定）の両方に現れる", () => {
    expect(WcsUpload.wcBindable.properties.some(p => p.name === "trigger")).toBe(true);
    expect(WcsUpload.wcBindable.inputs!.some(i => i.name === "trigger")).toBe(true);
    expect(WcsUpload.wcBindable.properties.some(p => p.name === "files")).toBe(true);
    expect(WcsUpload.wcBindable.inputs!.some(i => i.name === "files")).toBe(true);
  });

  describe("属性アクセサ", () => {
    it("url属性の読み書きができる", () => {
      const el = createElement();
      el.url = "/api/upload";
      expect(el.url).toBe("/api/upload");
      expect(el.getAttribute("url")).toBe("/api/upload");
    });

    it("method属性のデフォルト値がPOST", () => {
      const el = createElement();
      expect(el.method).toBe("POST");
    });

    it("method属性の読み書きができる", () => {
      const el = createElement();
      el.method = "PUT";
      expect(el.method).toBe("PUT");
    });

    it("fieldName属性のデフォルト値がfile", () => {
      const el = createElement();
      expect(el.fieldName).toBe("file");
    });

    it("fieldName属性の読み書きができる", () => {
      const el = createElement();
      el.fieldName = "attachment";
      expect(el.fieldName).toBe("attachment");
      expect(el.getAttribute("field-name")).toBe("attachment");
    });

    it("multiple属性の読み書きができる", () => {
      const el = createElement();
      expect(el.multiple).toBe(false);
      el.multiple = true;
      expect(el.multiple).toBe(true);
      expect(el.hasAttribute("multiple")).toBe(true);
      el.multiple = false;
      expect(el.hasAttribute("multiple")).toBe(false);
    });

    it("maxSize属性のデフォルト値がInfinity", () => {
      const el = createElement();
      expect(el.maxSize).toBe(Infinity);
    });

    it("maxSize属性の読み書きができる", () => {
      const el = createElement();
      el.maxSize = 1024000;
      expect(el.maxSize).toBe(1024000);
      expect(el.getAttribute("max-size")).toBe("1024000");
    });

    it("maxSizeに不正値(NaN)が指定された場合はInfinityにフォールバックする", () => {
      const el = createElement({ "max-size": "abc" });
      expect(el.maxSize).toBe(Infinity);
    });

    it("maxSizeに負数が指定された場合はInfinityにフォールバックする", () => {
      const el = createElement({ "max-size": "-1" });
      expect(el.maxSize).toBe(Infinity);
    });

    it("maxSize=0は有効な値として保持される（全ファイル拒否）", () => {
      const el = createElement({ "max-size": "0" });
      expect(el.maxSize).toBe(0);
    });

    it("accept属性の読み書きができる", () => {
      const el = createElement();
      el.accept = "image/*,.pdf";
      expect(el.accept).toBe("image/*,.pdf");
    });

    it("manual属性の読み書きができる", () => {
      const el = createElement();
      expect(el.manual).toBe(false);
      el.manual = true;
      expect(el.manual).toBe(true);
      el.manual = false;
      expect(el.manual).toBe(false);
    });

    it("undefined はマークアップに書かれた属性へ戻し、null は属性を外す（P1 / P2）", () => {
      const host = document.createElement("div");
      host.innerHTML = '<wcs-upload url="/authored" method="put" field-name="doc" max-size="100" accept=".pdf" multiple manual></wcs-upload>';
      const el = host.firstElementChild as WcsUpload;
      el.url = "/bound";
      el.method = "PATCH";
      el.fieldName = "other";
      el.maxSize = 5;
      el.accept = "image/*";
      el.multiple = false;
      el.manual = false;
      el.url = undefined;
      el.method = undefined;
      el.fieldName = undefined;
      el.maxSize = undefined;
      el.accept = undefined;
      el.multiple = undefined;
      el.manual = undefined;
      expect(el.url).toBe("/authored");
      expect(el.method).toBe("PUT");
      expect(el.fieldName).toBe("doc");
      expect(el.maxSize).toBe(100);
      expect(el.accept).toBe(".pdf");
      expect(el.multiple).toBe(true);
      expect(el.manual).toBe(true);
      el.url = null;
      el.method = null;
      el.fieldName = null;
      el.maxSize = null;
      el.accept = null;
      el.multiple = null;
      el.manual = null;
      // 文字列 "null" ではなく属性なし（既定値）
      for (const name of ["url", "method", "field-name", "max-size", "accept", "multiple", "manual"]) {
        expect(el.hasAttribute(name)).toBe(false);
      }
      expect(el.url).toBe("");
      expect(el.method).toBe("POST");
      expect(el.fieldName).toBe("file");
      expect(el.maxSize).toBe(Infinity);
      expect(el.accept).toBe("");
      expect(el.multiple).toBe(false);
      expect(el.manual).toBe(false);
    });

    it("マークアップに無い url の undefined は文字列 \"undefined\" を書かず属性なしにする", () => {
      const el = createElement();
      el.url = undefined;
      expect(el.hasAttribute("url")).toBe(false);
      expect(el.url).toBe("");
    });
  });

  describe("connectedCallback", () => {
    it("display:noneに設定される", () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);
      expect(el.style.display).toBe("none");
      el.remove();
    });

    it("接続時にアップロードを自動実行しない（ファイルが必要）", () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("SSR: connectedCallbackPromise が解決し hasConnectedCallbackPromise=true", async () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);
      await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
      expect((el.constructor as typeof WcsUpload).hasConnectedCallbackPromise).toBe(true);
      el.remove();
    });
  });

  describe("disconnectedCallback", () => {
    it("DOM除去時にアップロードを中断する", async () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      // upload が始まるのを待つ
      await new Promise(resolve => setTimeout(resolve, 0));
      const xhr = MockXMLHttpRequest.instances[0];

      el.remove();
      expect(xhr.abort).toHaveBeenCalled();
    });
  });

  describe("コア委譲", () => {
    it("value, loading, progress, error, status, promiseがコアに委譲される", async () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      expect(el.value).toBeNull();
      expect(el.loading).toBe(false);
      expect(el.progress).toBe(0);
      expect(el.error).toBeNull();
      expect(el.status).toBe(0);
      expect(el.errorInfo).toBeNull();
      expect(el.promise).toBeInstanceOf(Promise);

      el.remove();
    });
  });

  describe("files", () => {
    it("filesプロパティの読み書きができる", () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;
      expect(el.files).toBe(files);
      el.remove();
    });

    it("files設定時にイベントが発火する", () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      const events: any[] = [];
      el.addEventListener("wcs-upload:files-changed", (e) => {
        events.push((e as CustomEvent).detail);
      });

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;
      expect(events).toHaveLength(1);
      expect(events[0]).toBe(files);
      el.remove();
    });

    it("files に undefined を代入すると null（初期値）として扱い、files-changed も null を載せる", () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      const events: any[] = [];
      el.addEventListener("wcs-upload:files-changed", (e) => {
        events.push((e as CustomEvent).detail);
      });

      el.files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = undefined;
      expect(el.files).toBeNull();
      expect(events).toHaveLength(2);
      expect(events[1]).toBeNull();
      el.remove();
    });

    it("manual未設定の場合にfiles設定で自動アップロードする", () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      el.remove();
    });

    it("manual設定時はfiles設定で自動アップロードしない", () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("url未設定の場合はfiles設定で自動アップロードしない", () => {
      const el = createElement();
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("set filesのfire-and-forget自動アップロードはunhandled rejectionを起こさない", async () => {
      // set files の auto-upload 分岐は this.upload() を await/catch せず呼ぶ。
      // url ありかつバリデーション通過ケースで XHR が走っても、never-reject 契約により
      // unhandled rejection は発生しないことを直接担保する（trigger 経路と同等の保証）。
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      const rejections: unknown[] = [];
      const onRejection = (reason: unknown): void => { rejections.push(reason); };
      process.on("unhandledRejection", onRejection);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;
      expect(MockXMLHttpRequest.instances).toHaveLength(1);

      // XHR を中断経路で settle させても rejection は起きない
      MockXMLHttpRequest.instances[0].simulateAbort();
      await new Promise(resolve => setTimeout(resolve, 0));
      await Promise.resolve();

      process.off("unhandledRejection", onRejection);
      expect(rejections).toEqual([]);
      el.remove();
    });

    it("空のファイルリストでは自動アップロードしない", () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      el.files = [];
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("アップロード完了後にfilesがnullにリセットされる", async () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      const xhr = MockXMLHttpRequest.instances[0];
      xhr.simulateLoad(200, '{"ok":true}', "application/json");

      // Promiseが解決するまで待つ
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(el.files).toBeNull();
      el.remove();
    });

    it("連続アップロードで新しいfilesが古い完了処理で潰されない", async () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      // 1回目のアップロード開始
      const files1 = [createMockFile("first.txt", 100, "text/plain")];
      el.files = files1;
      el.trigger = true;
      const xhr1 = MockXMLHttpRequest.instances[0];

      // 1回目完了前に2回目のファイルをセットしてアップロード開始
      const files2 = [createMockFile("second.txt", 200, "text/plain")];
      el.files = files2;
      el.trigger = true;

      // 1回目のXHRはabortされている
      expect(xhr1.abort).toHaveBeenCalled();

      // 1回目のabortコールバック発火（nullで復帰）
      xhr1.simulateAbort();
      await new Promise(resolve => setTimeout(resolve, 0));

      // 2回目のfilesが残っている（1回目の後処理で消されていない）
      expect(el.files).toBe(files2);

      // 2回目のXHRを完了させる
      const xhr2 = MockXMLHttpRequest.instances[1];
      xhr2.simulateLoad(200, '{"ok":true}', "application/json");
      await new Promise(resolve => setTimeout(resolve, 0));

      // 2回目完了後はnullにリセット
      expect(el.files).toBeNull();
      el.remove();
    });
  });

  describe("拒んだアップロードの警告（[wcs/command-not-ready]）", () => {
    function said(warn: ReturnType<typeof vi.spyOn>): string[] {
      return warn.mock.calls.map((c: unknown[]) => String(c[0])).filter((m: string) => m.includes("[wcs/command-not-ready]"));
    }

    it("url の無い trigger は送らず、要素を添えて 1 回だけ警告する", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const el = createElement({ manual: "" });
      document.body.appendChild(el);
      el.files = [createMockFile("a.txt", 10, "text/plain")];
      el.trigger = true;
      el.trigger = true;
      await Promise.resolve();
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      expect(said(warn)).toHaveLength(1);
      expect(said(warn)[0]).toContain("there is no url");
      expect(warn.mock.calls.find((c: unknown[]) => String(c[0]).includes("[wcs/command-not-ready]"))![1]).toBe(el);
      el.remove();
    });

    it("使い切った files での再送（trigger）は送らず、理由ごとに 1 回警告する", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const el = createElement({ manual: "", url: "/api/upload" });
      document.body.appendChild(el);
      el.files = [createMockFile("a.txt", 10, "text/plain")];
      el.trigger = true;
      MockXMLHttpRequest.instances[0].simulateLoad(500, "{}");
      await vi.waitFor(() => expect(el.files).toBeNull());
      el.trigger = true;
      await Promise.resolve();
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      expect(said(warn)).toHaveLength(1);
      expect(said(warn)[0]).toContain("there are no files");
      expect(said(warn)[0]).toContain("assign files again");
      expect(said(warn)[0]).toContain("(Said once per reason until an upload is sent again.)");
      el.remove();
    });

    it("アップロードを送った後の次の不在では、同じ要素・同じ理由でもまた警告する", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const el = createElement({ manual: "", url: "/api/upload" });
      document.body.appendChild(el);
      // files の無い間: 何度書いても 1 回
      el.trigger = true;
      el.trigger = true;
      await Promise.resolve();
      expect(said(warn)).toHaveLength(1);
      // 検証で拒んだファイルは送っていない（同じ不在のうち）
      el.maxSize = 1;
      el.files = [createMockFile("big.txt", 10, "text/plain")];
      el.trigger = true;
      await Promise.resolve();
      el.trigger = true;
      await Promise.resolve();
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      expect(said(warn)).toHaveLength(1);
      // 送る → 準備ができた
      el.maxSize = null;
      el.files = [createMockFile("a.txt", 10, "text/plain")];
      el.trigger = true;
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      MockXMLHttpRequest.instances[0].simulateLoad(201, "{}");
      await vi.waitFor(() => expect(el.files).toBeNull());
      // files を使い切った → 次の不在。その最初の trigger をまた言い、2 回目は言わない
      el.trigger = true;
      el.trigger = true;
      await Promise.resolve();
      expect(said(warn)).toHaveLength(2);
      expect(said(warn)[1]).toContain("there are no files");
      el.remove();
    });

    it("自動送信で url の無いうちに files が来たら、url が来たときに送る（JSX の props や束縛の順に依らない）", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const el = createElement();
      document.body.appendChild(el);
      el.files = [createMockFile("a.txt", 10, "text/plain")];
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.url = "/api/upload";
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      // 送った後の url の変更では、もう送らない（files は使い切った）
      MockXMLHttpRequest.instances[0].simulateLoad(201, "{}");
      el.url = "/api/other";
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      expect(said(warn)).toHaveLength(0);
      el.remove();
    });

    it("文書に入る前の要素でも、files → url の順で当てれば送る（React 19 は挿入の前に props を当てる）", () => {
      const el = createElement();
      el.files = [createMockFile("a.txt", 10, "text/plain")];
      el.url = "/api/upload";
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      document.body.appendChild(el);
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      el.remove();
    });

    it("url を待つ files は、manual のとき・files を空にしたとき・url が空のときは送らない", () => {
      const manual = createElement({ manual: "" });
      document.body.appendChild(manual);
      manual.files = [createMockFile("a.txt", 10, "text/plain")];
      manual.url = "/api/upload";
      expect(MockXMLHttpRequest.instances).toHaveLength(0);

      const cleared = createElement();
      document.body.appendChild(cleared);
      cleared.files = [createMockFile("a.txt", 10, "text/plain")];
      cleared.files = null;
      cleared.url = "/api/upload";
      expect(MockXMLHttpRequest.instances).toHaveLength(0);

      const emptied = createElement();
      document.body.appendChild(emptied);
      emptied.files = [createMockFile("a.txt", 10, "text/plain")];
      emptied.url = "";
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      manual.remove(); cleared.remove(); emptied.remove();
    });

    it("files を空にするのは拒んだうちに入らない", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const el = createElement();
      document.body.appendChild(el);
      el.files = null;
      el.files = [];
      expect(said(warn)).toHaveLength(0);
      el.remove();
    });
  });

  describe("trigger", () => {
    it("trigger設定でアップロードを開始する", async () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;
      expect(MockXMLHttpRequest.instances).toHaveLength(0);

      el.trigger = true;
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      el.remove();
    });

    it("triggerリセット時にイベントが発火する", async () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      const events: boolean[] = [];
      el.addEventListener("wcs-upload:trigger-changed", (e) => {
        events.push((e as CustomEvent).detail);
      });

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      el.trigger = true;
      const xhr = MockXMLHttpRequest.instances[0];
      xhr.simulateLoad(200, '{"ok":true}', "application/json");

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(events).toEqual([false]);
      expect(el.trigger).toBe(false);
      el.remove();
    });

    it("falseの場合は何もしない", () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);
      el.trigger = false;
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("ファイル未設定時はtriggerでもアップロードしない", () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);
      el.trigger = true;
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("url未設定でファイルありのtriggerはunhandled rejectionを起こさずno-opになる", async () => {
      const el = createElement({ manual: "" });
      document.body.appendChild(el);

      const rejections: unknown[] = [];
      const onRejection = (reason: unknown): void => { rejections.push(reason); };
      process.on("unhandledRejection", onRejection);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      // set trigger 内の this.upload().finally(...) は .catch を持たないため、
      // upload() が reject すると unhandled rejection になる。url ガードにより no-op(null)
      // で resolve するので XHR は生成されず rejection も発生しない。
      el.trigger = true;
      expect(MockXMLHttpRequest.instances).toHaveLength(0);

      // マイクロタスク・イベントループを十分に回して未処理 rejection を捕捉
      await new Promise(resolve => setTimeout(resolve, 0));
      await Promise.resolve();

      process.off("unhandledRejection", onRejection);
      expect(rejections).toEqual([]);
      // finally で trigger が false にリセットされている
      expect(el.trigger).toBe(false);
      el.remove();
    });
  });

  describe('body="raw"（#857）', () => {
    it("属性とプロパティで選び、知らない値は multipart。書かれた Content-Type を送り、警告しない", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const el = createElement({ url: "/put", method: "PUT", manual: "" });
      el.innerHTML = '<wcs-upload-header name="Content-Type" value="image/x-signed"></wcs-upload-header>';
      document.body.appendChild(el);
      expect(el.body).toBe("multipart");
      el.setAttribute("body", "json");
      expect(el.body).toBe("multipart");
      el.body = "RAW";
      expect(el.body).toBe("raw");
      const file = createMockFile("a.png", 10, "image/png");
      el.files = [file];
      void el.upload();
      const xhr = MockXMLHttpRequest.instances[0];
      expect(xhr.send.mock.calls[0][0]).toBe(file);
      expect(xhr.setRequestHeader.mock.calls).toEqual([["Content-Type", "image/x-signed"]]);
      expect(warn).not.toHaveBeenCalled();
      el.body = null;
      expect(el.hasAttribute("body")).toBe(false);
      warn.mockRestore();
      el.remove();
    });

    it("2 つ以上のファイルは送らずに error に出し、files は残す（max-size・accept の検査と同じ）", async () => {
      const el = createElement({ url: "/put", body: "raw" });
      document.body.appendChild(el);
      const files = [createMockFile("a.png", 1, "image/png"), createMockFile("b.png", 1, "image/png")];
      el.files = files;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      expect(el.error.message).toContain("one file");
      expect(el.files).toBe(files);

      // 既定の multipart なら、同じ 2 つを送る
      el.body = null;
      void el.upload();
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      el.remove();
    });
  });

  describe("バリデーション", () => {
    it("maxSizeを超えるファイルでエラーを発火する", async () => {
      const el = createElement({ url: "/api/upload", "max-size": "100" });
      document.body.appendChild(el);

      const errors: any[] = [];
      el.addEventListener("wcs-upload:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      const files = [createMockFile("big.txt", 200, "text/plain")];
      el.files = files;

      // バリデーションエラーでXHRは呼ばれない
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("big.txt");
      expect(errors[0].message).toContain("100");
      el.remove();
    });

    it("max-sizeが不正値(NaN)でもサイズ検証は無言で無効化されず制限なしとして送信される", async () => {
      const el = createElement({ url: "/api/upload", "max-size": "abc" });
      document.body.appendChild(el);

      const errors: any[] = [];
      el.addEventListener("wcs-upload:error", (e) => {
        const detail = (e as CustomEvent).detail;
        if (detail !== null) errors.push(detail);
      });

      // maxSize が Infinity に丸められるため大きなファイルも拒否されず送信される
      const files = [createMockFile("big.txt", 999999, "text/plain")];
      el.files = files;

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      expect(errors).toHaveLength(0);
      el.remove();
    });

    it("accept指定の拡張子でフィルタする", async () => {
      const el = createElement({ url: "/api/upload", accept: ".png,.jpg" });
      document.body.appendChild(el);

      const errors: any[] = [];
      el.addEventListener("wcs-upload:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      const files = [createMockFile("doc.pdf", 100, "application/pdf")];
      el.files = files;

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("doc.pdf");
      el.remove();
    });

    it("accept指定のMIMEタイプでフィルタする", async () => {
      const el = createElement({ url: "/api/upload", accept: "image/png" });
      document.body.appendChild(el);

      const errors: any[] = [];
      el.addEventListener("wcs-upload:error", (e) => {
        const detail = (e as CustomEvent).detail;
        if (detail !== null) errors.push(detail);
      });

      // 一致するファイルはOK
      const pngFiles = [createMockFile("photo.png", 100, "image/png")];
      el.files = pngFiles;
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      expect(errors).toHaveLength(0);
      el.remove();
    });

    it("accept指定のワイルドカードMIMEタイプでフィルタする", async () => {
      const el = createElement({ url: "/api/upload", accept: "image/*" });
      document.body.appendChild(el);

      const files = [createMockFile("photo.png", 100, "image/png")];
      el.files = files;
      expect(MockXMLHttpRequest.instances).toHaveLength(1);

      el.remove();
    });

    it("accept指定のワイルドカードMIMEに一致しないファイルを拒否する", async () => {
      const el = createElement({ url: "/api/upload", accept: "image/*" });
      document.body.appendChild(el);

      const errors: any[] = [];
      el.addEventListener("wcs-upload:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      const files = [createMockFile("doc.pdf", 100, "application/pdf")];
      el.files = files;

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      expect(errors).toHaveLength(1);
      el.remove();
    });

    it("file.typeが空でも拡張子パターンに一致すれば受理する", async () => {
      const el = createElement({ url: "/api/upload", accept: ".png,image/*" });
      document.body.appendChild(el);

      const errors: any[] = [];
      el.addEventListener("wcs-upload:error", (e) => {
        // アップロード開始時の error リセット（null）は除外し、検証エラーのみ収集
        const detail = (e as CustomEvent).detail;
        if (detail !== null) errors.push(detail);
      });

      // type は空だが拡張子 .png が一致する
      const files = [createMockFile("photo.png", 100, "")];
      el.files = files;

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      expect(errors).toHaveLength(0);
      el.remove();
    });

    it("file.typeが空でMIME系のみのacceptは拒否する", async () => {
      const el = createElement({ url: "/api/upload", accept: "image/*,image/png" });
      document.body.appendChild(el);

      const errors: any[] = [];
      el.addEventListener("wcs-upload:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      // type が空かつ拡張子パターンが accept に無いので型を確認できず拒否
      const files = [createMockFile("photo.png", 100, "")];
      el.files = files;

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      expect(errors).toHaveLength(1);
      el.remove();
    });

    it("バリデーション通過時はアップロードが実行される", async () => {
      const el = createElement({
        url: "/api/upload",
        "max-size": "1000",
        accept: ".txt,text/plain",
      });
      document.body.appendChild(el);

      const files = [createMockFile("small.txt", 100, "text/plain")];
      el.files = files;
      expect(MockXMLHttpRequest.instances).toHaveLength(1);
      el.remove();
    });
  });

  describe("upload メソッド", () => {
    it("ファイル未設定時はnullを返す", async () => {
      const el = createElement({ url: "/api/upload", manual: "" });
      document.body.appendChild(el);

      const result = await el.upload();
      expect(result).toBeNull();
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("url未設定時はファイルがあってもnullで解決しXHRを生成しない（rejectしない）", async () => {
      const el = createElement({ manual: "" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      // url が無いので Core の throw に到達せず null で resolve する（never reject 契約の維持）
      const result = await el.upload();
      expect(result).toBeNull();
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });

    it("methodとfieldNameを正しく渡す", () => {
      const el = createElement({
        url: "/api/upload",
        method: "PUT",
        "field-name": "attachment",
      });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      const xhr = MockXMLHttpRequest.instances[0];
      expect(xhr.open).toHaveBeenCalledWith("PUT", "/api/upload");
      const sentData = xhr.send.mock.calls[0][0] as FormData;
      expect(sentData.getAll("attachment")).toHaveLength(1);
      el.remove();
    });
  });

  describe("abort メソッド", () => {
    it("abortメソッドでアップロードを中断する", () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      el.abort();
      expect(MockXMLHttpRequest.instances[0].abort).toHaveBeenCalled();
      el.remove();
    });
  });

  describe("autoTrigger有効時", () => {
    it("autoTriggerが有効な場合にregisterAutoTriggerが呼ばれる", () => {
      setConfig({ autoTrigger: true });
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);
      // autoTriggerが有効でもエラーなく動作する
      expect(el.style.display).toBe("none");
      el.remove();
    });
  });

  describe("イベントバブリング", () => {
    it("wcs-upload:responseイベントがバブルする", async () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      const events: any[] = [];
      document.body.addEventListener("wcs-upload:response", (e) => {
        events.push((e as CustomEvent).detail);
      });

      const files = [createMockFile("test.txt", 100, "text/plain")];
      el.files = files;

      const xhr = MockXMLHttpRequest.instances[0];
      xhr.simulateLoad(200, '{"ok":true}', "application/json");

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(events).toHaveLength(1);
      expect(events[0].value).toEqual({ ok: true });

      el.remove();
    });
  });

  describe("attributeChangedCallback", () => {
    it("url変更ではアップロードを自動実行しない", () => {
      const el = createElement({ url: "/api/upload" });
      document.body.appendChild(el);

      el.setAttribute("url", "/api/upload-v2");
      expect(MockXMLHttpRequest.instances).toHaveLength(0);
      el.remove();
    });
  });
});
