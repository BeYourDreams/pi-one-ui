import {
  initTheme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import { expect, test } from "vitest";
import { config } from "../../extensions/app/config/renderer.ts";
import { installDefaultMode } from "../../extensions/layouts/transcript/renderer/default-mode.ts";
import { WriteExecutionMetadataStore } from "../../extensions/layouts/transcript/renderer/tool/diff/index.ts";
import { createCodemodeToolDefinition } from "../../node_modules/@earendil-works/pi-coding-agent/dist/extensions/codemode/tool.js";

initTheme("dark");

const ui = {
  theme: {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  },
  requestRender() {},
} as any;

const SCRIPT = [
  'const out = await tools.bash({ command: "ls -la" });',
  "text(out);",
].join("\n");

function stripAnsi(line: string): string {
  return line.replace(/\x1b\[[0-9;]*m/g, "");
}

function visibleLines(component: any, width = 100): string[] {
  return (component.render(width) as string[])
    .map(stripAnsi)
    .filter((line) => line.trim());
}

function install() {
  const previousMode = config.mode;
  config.mode = "on";
  const hooks = installDefaultMode(new WriteExecutionMetadataStore());
  return {
    restore() {
      config.mode = previousMode;
      hooks.shutdown();
    },
  };
}

function pendingCodemode(code: string): any {
  const component = new ToolExecutionComponent(
    "codemode",
    "codemode-1",
    { code },
    {},
    createCodemodeToolDefinition(),
    ui,
    process.cwd(),
  ) as any;
  component.markExecutionStarted();
  component.updateResult(
    {
      content: [{ type: "text", text: "Script running\n" }],
      details: {
        calls: [
          {
            id: "codemode-1/1",
            name: "bash",
            args: '{"command":"ls -la"}',
            status: "ok",
            durationMs: 5,
          },
        ],
      },
    },
    true,
  );
  return component;
}

test("a pending codemode card shows one script summary line", () => {
  const { restore } = install();
  try {
    const lines = visibleLines(pendingCodemode(SCRIPT));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Codemode const out = await tools.bash");
    expect(lines[0]).toContain("(+1 lines)");
    expect(lines[1]).toContain("Pending");
  } finally {
    restore();
  }
});

test("an expanded pending codemode card shows the complete script", () => {
  const { restore } = install();
  try {
    const component = pendingCodemode(SCRIPT);
    component.setExpanded(true);
    const expanded = visibleLines(component).join("\n");
    expect(expanded).toContain(
      'const out = await tools.bash({ command: "ls -la" });',
    );
    expect(expanded).toContain("text(out);");
  } finally {
    restore();
  }
});
