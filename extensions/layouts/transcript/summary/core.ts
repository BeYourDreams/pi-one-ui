/**
 * Agent 回合摘要：统计一次 agent 运行的工具使用并格式化成摘要文本。
 *
 * 分类：bash / read / edit / write / other（精确工具名；MCP 风格名归 other）。
 * 计数：bash/powershell 按调用次数；read/edit/write 按非空 path/file_path 去重；other 按调用次数。
 * 失败单独累计；另记回合耗时与本回合的 token 用量（发送总量、缓存命中、缓存未命中、输出）。
 *
 * 呈现：`summaryLine` 纯文本，`summaryMarkdown` Markdown（可 box 引用块）。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formatCount } from "../../../shared/format.ts";
import { formatDuration } from "../../../tools/format.ts";

export { formatDuration };

/** 工具分类。 */
export type AgentToolCategory = "bash" | "read" | "edit" | "write" | "other";

/** 一次 agent 回合的统计快照。 */
export type AgentSummaryData = {
  commands: number;
  reads: number;
  edits: number;
  writes: number;
  others: number;
  failed: number;
  durationMs: number;
  /** 本回合发送给模型的 token（未命中缓存的部分）。 */
  input: number;
  /** 本回合模型输出的 token。 */
  output: number;
  /** 本回合命中缓存的 token。 */
  cacheRead: number;
  /** 本回合写入缓存的 token（同样算未命中）。 */
  cacheWrite: number;
};

export function classifyTool(toolName: string): AgentToolCategory {
  const base = toolName.split(".").pop() ?? toolName;
  if (base === "bash" || base === "powershell") return "bash";
  if (base === "read") return "read";
  if (base === "edit") return "edit";
  if (base === "write") return "write";
  return "other";
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** token 用量累加：只接受非负有限数，溢出封顶。 */
function addUsage(total: number, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return total;
  return Math.min(Number.MAX_SAFE_INTEGER, total + value);
}

function toolPath(args?: Record<string, unknown> | null): string | undefined {
  const path = args?.path ?? args?.file_path;
  return nonEmptyString(path) ? path : undefined;
}

/** 累积一次 agent 回合的工具统计；agent_start 时新建实例。 */
export class AgentRunSummary {
  toolCount = 0;
  commandCount = 0;
  readFiles = new Set<string>();
  editFiles = new Set<string>();
  writeFiles = new Set<string>();
  otherCount = 0;
  failedCount = 0;
  input = 0;
  output = 0;
  cacheRead = 0;
  cacheWrite = 0;

  readonly startedAt: number;

  constructor(startedAt = Date.now()) {
    this.startedAt = startedAt;
  }

  /** tool_execution_start 时调用。 */
  recordToolStart(
    toolName: string,
    args?: Record<string, unknown> | null,
  ): void {
    this.toolCount++;
    const path = toolPath(args);
    switch (classifyTool(toolName)) {
      case "bash":
        this.commandCount++;
        break;
      case "read":
        if (path) this.readFiles.add(path);
        break;
      case "edit":
        if (path) this.editFiles.add(path);
        break;
      case "write":
        if (path) this.writeFiles.add(path);
        break;
      default:
        this.otherCount++;
    }
  }

  /** tool_execution_end 时调用；isError 为 true 计入失败。 */
  recordToolResult(isError: boolean): void {
    if (isError) this.failedCount++;
  }

  /** message_end 时调用；累计本回合 assistant 的 token 用量。 */
  recordUsage(usage: unknown): void {
    if (!usage || typeof usage !== "object") return;
    const record = usage as Record<string, unknown>;
    this.input = addUsage(this.input, record.input);
    this.output = addUsage(this.output, record.output);
    this.cacheRead = addUsage(this.cacheRead, record.cacheRead);
    this.cacheWrite = addUsage(this.cacheWrite, record.cacheWrite);
  }

  /** 本回合是否统计到 token 用量。 */
  hasUsage(): boolean {
    return (
      this.input > 0 ||
      this.output > 0 ||
      this.cacheRead > 0 ||
      this.cacheWrite > 0
    );
  }

  snapshot(now = Date.now()): AgentSummaryData {
    return {
      commands: this.commandCount,
      reads: this.readFiles.size,
      edits: this.editFiles.size,
      writes: this.writeFiles.size,
      others: this.otherCount,
      failed: this.failedCount,
      durationMs: now - this.startedAt,
      input: this.input,
      output: this.output,
      cacheRead: this.cacheRead,
      cacheWrite: this.cacheWrite,
    };
  }
}

const plural = (count: number) => (count === 1 ? "" : "s");

/** 输出顺序：bash → read → edit → write → other → failed。 */
function summaryParts(data: AgentSummaryData): string[] {
  const parts: string[] = [];
  if (data.commands)
    parts.push(`ran ${data.commands} command${plural(data.commands)}`);
  if (data.reads) parts.push(`read ${data.reads} file${plural(data.reads)}`);
  if (data.edits) parts.push(`edited ${data.edits} file${plural(data.edits)}`);
  if (data.writes)
    parts.push(`wrote ${data.writes} file${plural(data.writes)}`);
  if (data.others)
    parts.push(`${data.others} other tool${plural(data.others)}`);
  if (data.failed) parts.push(`${data.failed} failed`);
  return parts;
}

/**
 * Token 段：发送总量（缓存命中 + 缓存未命中）与输出。
 *
 * 无缓存时保持 `↑input ↓output`；有缓存时拆成命中与未命中两份。
 */
function summaryTokens(data: AgentSummaryData): string {
  const input = addUsage(0, data.input);
  const output = addUsage(0, data.output);
  const cacheRead = addUsage(0, data.cacheRead);
  const cacheWrite = addUsage(0, data.cacheWrite);
  if (input === 0 && output === 0 && cacheRead === 0 && cacheWrite === 0)
    return "";
  const tail = `↓${formatCount(output)}`;
  if (cacheRead === 0 && cacheWrite === 0)
    return `↑${formatCount(input)} ${tail}`;
  // 缓存写入同样没有命中缓存，算作未命中。
  const miss = addUsage(input, cacheWrite);
  const sent = addUsage(cacheRead, miss);
  return `↑${formatCount(sent)} (hit ${formatCount(cacheRead)} miss ${formatCount(miss)}) ${tail}`;
}

/** 纯文本摘要行：句首大写 + 可选耗时 + token 段。 */
export function summaryLine(data: AgentSummaryData): string {
  const parts = summaryParts(data);
  const tokens = summaryTokens(data);
  if (parts.length === 0 && !tokens) return "";
  const text = parts.join(", ");
  const capitalized = text ? text[0].toUpperCase() + text.slice(1) : "";
  const duration = formatDuration(data.durationMs);
  return [capitalized, duration, tokens].filter(Boolean).join(" · ");
}

/**
 * Markdown 摘要行。
 * `box` 为 true：引用块 `> *斜体*`；false：整体加粗。
 * `colors`：仅数字染色（success / failed）。
 */
export function summaryMarkdown(
  data: AgentSummaryData,
  box = false,
  colors: { success: string; failed: string } = { success: "", failed: "" },
): string {
  const parts = summaryParts(data);
  const tokens = summaryTokens(data);
  if (parts.length === 0 && !tokens) return "";
  const capitalizeFirst = (part: string, first: boolean) => {
    const verb = part.match(/^[a-z]+/)?.[0] ?? "";
    return first && verb
      ? verb[0].toUpperCase() + verb.slice(1) + part.slice(verb.length)
      : part;
  };
  const paintNumber = (code: string, part: string) =>
    code ? part.replace(/(\d+)/, `${code}$1\x1b[0m`) : part;
  const text = parts
    .map((part, index) => capitalizeFirst(part, index === 0))
    .map((part) =>
      paintNumber(
        part.endsWith("failed") ? colors.failed : colors.success,
        part,
      ),
    )
    .join(", ");
  const duration = formatDuration(data.durationMs);
  const line = [text, duration, tokens].filter(Boolean).join(" · ");
  return box ? `> *${line}*` : `**${line}**`;
}

/**
 * 绑定 pi 事件到摘要统计：
 * - agent_start 重置
 * - tool_execution_start / end 累计
 * - message_end 累计本回合的 token 用量
 * - agent_end 回调（工具数不足且没有 token 用量时跳过）
 */
export function bindAgentSummary(
  pi: ExtensionAPI,
  onSummary: (data: AgentSummaryData) => void,
  minToolCount = 2,
): () => void {
  let summary = new AgentRunSummary();
  pi.on("agent_start", async () => {
    summary = new AgentRunSummary();
  });
  pi.on("tool_execution_start", async (event) => {
    summary.recordToolStart(event.toolName, event.args);
  });
  pi.on("tool_execution_end", async (event) => {
    summary.recordToolResult(event.isError === true);
  });
  pi.on("message_end", async (event) => {
    const message = event.message;
    if (message.role !== "assistant") return;
    summary.recordUsage((message as { usage?: unknown }).usage);
  });
  pi.on("agent_end", async () => {
    if (summary.toolCount >= minToolCount || summary.hasUsage())
      onSummary(summary.snapshot());
  });
  return () => {
    summary = new AgentRunSummary();
  };
}
