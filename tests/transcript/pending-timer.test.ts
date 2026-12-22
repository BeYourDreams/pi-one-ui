import {
  initTheme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import { expect, test } from "vitest";

import { config } from "../../extensions/app/config/renderer.ts";
import { installDefaultMode } from "../../extensions/layouts/transcript/renderer/default-mode.ts";
import { WriteExecutionMetadataStore } from "../../extensions/layouts/transcript/renderer/tool/diff/index.ts";

initTheme("dark");

const ui = {
  theme: { fg: (_c: string, t: string) => t, bold: (t: string) => t },
  requestRender() {},
} as any;

function line(component: any): string {
  return (
    (component.render(100) as string[])
      .map((s) => s.replace(/\x1b\[[0-9;]*m/g, ""))
      .find((s) => s.trim()) ?? ""
  );
}

function setup() {
  config.mode = "on";
  return installDefaultMode(new WriteExecutionMetadataStore());
}

test("pending tool cards show a live elapsed timer", () => {
  const hooks = setup();
  try {
    const c = new ToolExecutionComponent(
      "bash",
      "x",
      { command: "sleep 5" },
      {},
      undefined,
      ui,
      process.cwd(),
    ) as any;
    c.markExecutionStarted();
    line(c);
    c.rendererState.oneuiStartedAt = Date.now() - 5000;
    expect(line(c)).toMatch(/Bash 5s/);
    c.updateResult(
      { content: [{ type: "text", text: "done" }], isError: false },
      false,
    );
    expect(line(c)).toContain("5s");
    expect(line(c)).not.toContain("⠸");
  } finally {
    hooks.shutdown();
  }
});

test("every command has its own timer", () => {
  const hooks = setup();
  try {
    const make = (id: string, command: string) =>
      new ToolExecutionComponent(
        "bash",
        id,
        { command },
        {},
        undefined,
        ui,
        process.cwd(),
      ) as any;
    const a = make("a", "sleep 1");
    const b = make("b", "sleep 7");
    a.markExecutionStarted();
    b.markExecutionStarted();
    line(a);
    line(b);
    a.rendererState.oneuiStartedAt = Date.now() - 1000;
    b.rendererState.oneuiStartedAt = Date.now() - 7000;
    expect(line(a)).toContain("1s");
    expect(line(b)).toContain("7s");
  } finally {
    hooks.shutdown();
  }
});
