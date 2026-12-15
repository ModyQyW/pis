import { afterEach, describe, expect, it } from "vitest";

import { getLocale, setLocale, t } from "./i18n";

afterEach(() => setLocale("en"));

describe("i18n", () => {
  it("translates known copy and keeps unknown copy", () => {
    setLocale("zh");
    expect(getLocale()).toBe("zh");
    expect(document.documentElement.lang).toBe("zh-Hans");
    expect(t("New chat")).toBe("新对话");
    expect(t("a string that is not translated")).toBe("a string that is not translated");
  });

  it("fills placeholders in translated copy", () => {
    setLocale("zh");
    expect(t("{count} files", { count: 3 })).toBe("3 个文件");
    expect(t("Revert {path}?", { path: "a.ts" })).toBe("还原 a.ts？");
    expect(t("{combo} to send", { combo: "⌘Enter" })).toBe("⌘Enter 发送");
  });

  it("translates dynamic session tree labels", () => {
    setLocale("zh");
    expect(t("toolResult")).toBe("工具结果");
    expect(t("custom message")).toBe("自定义消息");
    expect(t("system")).toBe("系统");
  });
});
