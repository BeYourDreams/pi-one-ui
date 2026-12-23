import {
  initTheme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import { Container } from "@earendil-works/pi-tui";
import { expect, test } from "vitest";
import { config } from "../../extensions/app/config/renderer.ts";
import { installDefaultMode } from "../../extensions/layouts/transcript/renderer/default-mode.ts";
import { WriteExecutionMetadataStore } from "../../extensions/layouts/transcript/renderer/tool/diff/index.ts";
import {
  installToolGrouping,
  ToolGroupComponent,
} from "../../extensions/layouts/transcript/renderer/tool/grouping.ts";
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

function pendingCodemode(code: string, id = "codemode-1"): any {
  const component = new ToolExecutionComponent(
    "codemode",
    id,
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

function settledCodemode(code: string, id = "codemode-1"): any {
  const component = pendingCodemode(code, id);
  component.updateResult(
    {
      content: [
        {
          type: "text",
          text: "Script completed\nWall time 0.35 seconds\nOutput:\nfirst\nsecond",
        },
      ],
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
    false,
  );
  return component;
}

test("a pending codemode card shows its timer, nested call and loading icon", () => {
  const { restore } = install();
  try {
    const lines = visibleLines(pendingCodemode(SCRIPT));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Codemode \d+ms$/);
    expect(lines[0]).not.toContain("const out");
    expect(lines[1]).toContain('bash {"command":"ls -la"} 5ms');
    expect(lines[2]).toContain("Pending");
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

test("a settled codemode card shows its nested call above the output summary", () => {
  const { restore } = install();
  try {
    const lines = visibleLines(settledCodemode(SCRIPT));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/✓ Codemode 350ms$/);
    expect(lines[0]).not.toContain("const out");
    expect(lines[1]).toContain('bash {"command":"ls -la"} 5ms');
    expect(lines[2]).toContain("lines returned");
  } finally {
    restore();
  }
});

test("grouped pending codemode cards show one spinner and the nested call summary", () => {
  const { restore } = install();
  const grouping = installToolGrouping(() => true);
  try {
    const parent = new Container() as any;
    parent.addChild(pendingCodemode(SCRIPT, "codemode-a"));
    parent.addChild(pendingCodemode(SCRIPT, "codemode-b"));
    const group = parent.children[0] as ToolGroupComponent;
    const lines = visibleLines(group, 120);
    expect(lines[0]).toMatch(/Codemode: 2 running/);
    expect(lines.filter((line) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(line))).toHaveLength(2);
    expect(
      lines.filter((line) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏].*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(line)),
    ).toHaveLength(0);
    expect(
      lines.filter((line) => line.includes('bash {"command":"ls -la"} 5ms')),
    ).toHaveLength(2);
    expect(lines.filter((line) => line.includes("Pending"))).toHaveLength(2);
  } finally {
    grouping.shutdown();
    restore();
  }
});

test("grouped codemode cards keep the title timer and nested call summary", () => {
  const { restore } = install();
  const grouping = installToolGrouping(() => true);
  try {
    const parent = new Container() as any;
    parent.addChild(settledCodemode(SCRIPT, "codemode-a"));
    parent.addChild(settledCodemode(SCRIPT, "codemode-b"));
    const group = parent.children[0] as ToolGroupComponent;
    const lines = visibleLines(group, 120);
    expect(lines[0]).toMatch(/Codemode: 2 done/);
    expect(lines.filter((line) => line.includes("350ms"))).toHaveLength(2);
    expect(
      lines.filter((line) => line.includes('bash {"command":"ls -la"} 5ms')),
    ).toHaveLength(2);
    expect(lines.filter((line) => /lines returned/.test(line))).toHaveLength(2);
  } finally {
    grouping.shutdown();
    restore();
  }
});
