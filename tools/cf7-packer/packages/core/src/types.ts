/** 单个打包层级的规则 */
export interface LayerRule {
  name: string;
  description?: string | undefined;
  /** 相对于 repoRoot 的源目录前缀（如 "data/"），"." 表示根目录 */
  source: string;
  /** include glob 模式列表 */
  include: string[];
  /** exclude glob 模式列表 */
  exclude: string[];
}

/** 致密化配置 */
export interface MinifyConfig {
  /** 是否启用 */
  enabled: boolean;
  /** 要致密化的文件后缀（默认 [".json", ".xml"]） */
  extensions: string[];
  /** 保持原始字节的 repoRoot 相对 glob；匹配项仍会被打包 */
  exclude: string[];
}

/** 打包配置（对应 pack.config.yaml） */
export interface PackConfig {
  version: number;
  meta: {
    name: string;
    description?: string | undefined;
  };
  source: {
    mode: "worktree" | "git-tag";
    tag?: string | null | undefined;
    repoRoot: string;
    /** 发行模式：只读取 HEAD 中已认可且未改动的输入；包内受控派生物例外。 */
    requireClean?: boolean | undefined;
  };
  output: {
    dir: string;
    clean: boolean;
    minify?: MinifyConfig | undefined;
  };
  layers: LayerRule[];
  globalExclude: string[];
}

/** 文件条目 */
export interface FileEntry {
  /** 相对于 repoRoot 的路径 */
  path: string;
  /** 归属的 layer name */
  layer: string;
  /** 文件大小（字节），dry-run 时可选 */
  size?: number | undefined;
}

/** 层级汇总 */
export interface LayerSummary {
  name: string;
  description?: string | undefined;
  includedCount: number;
  excludedCount: number;
  estimatedSize?: number | undefined;
}

/** Collector 结果 */
export interface CollectorResult {
  files: string[];
  source: "worktree" | "git-tag";
  tag?: string | undefined;
  fileCount: number;
}

/** Filter 结果 */
export interface FilterResult {
  included: FileEntry[];
  excluded: FileEntry[];
  layers: LayerSummary[];
  unmatchedCount: number;
}

/** Packer 选项 */
export interface PackerOptions {
  dryRun: boolean;
  outputDir: string;
  clean: boolean;
  /** 跳过输出目录标记检查，由调用方负责确认。不可绕过路径安全校验。 */
  forceClean?: boolean | undefined;
  /** 仅允许在明确归档复现 #499 前历史 git-tag 时显式跳过设置产物兼容门；正式/工作区打包禁止使用。 */
  allowLegacyUnverifiedTagArchive?: boolean | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((event: PackerProgressEvent) => void) | undefined;
}

/** 输出目录非本工具创建时抛出，调用方可捕获后提示用户确认 */
export class OutputDirNotOwnedError extends Error {
  readonly dir: string;
  constructor(dir: string) {
    super(`目标目录非本工具创建，拒绝清理: ${dir}（缺少 .cf7-packer-output 标记）`);
    this.name = "OutputDirNotOwnedError";
    this.dir = dir;
  }
}

/** Packer 结果 */
export interface PackResult {
  mode: "dry-run" | "execute";
  cancelled: boolean;
  totalFiles: number;
  copiedFiles: number;
  totalSize: number;
  layers: LayerSummary[];
  outputDir: string;
  duration: number;
  errors: Array<{ path: string; error: string }>;
}

/** Diff 结果 */
export interface DiffResult {
  added: string[];
  removed: string[];
  /** 路径相同但内容变化的文件 */
  modified: string[];
  unchanged: number;
}

/** 日志事件 */
export interface PackerLogEvent {
  layer: string;
  level: "info" | "warn" | "error";
  message: string;
}

/** 进度事件 */
export interface PackerProgressEvent {
  phase: "collect" | "filter" | "pack" | "sfx";
  current: number;
  total: number;
  path?: string | undefined;
  label?: string | undefined;
  detail?: string | undefined;
  etaMs?: number | undefined;
}
