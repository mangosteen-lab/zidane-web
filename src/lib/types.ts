export type Status =
  | "QUEUED" | "SCHEDULED" | "RUNNING" | "COMPLETED"
  | "FAILED" | "TERMINATED" | "SKIPPED" | "LOST";

export const TERMINAL: Status[] = ["COMPLETED", "FAILED", "TERMINATED", "SKIPPED", "LOST"];

export interface User {
  user_id: string;
  org_id: string;
  email: string;
  display_name: string;
  role: "viewer" | "operator" | "admin" | "owner";
  disabled: boolean;
}

export interface Agent {
  agent_id: string;
  name: string;
  hostname: string;
  ip: string;
  os: string;
  container: boolean;
  labels: Record<string, string>;
  capacity: number;
  in_flight: number;
  free_slots: number;
  status: "ONLINE" | "OFFLINE" | "DRAINING";
  disabled: boolean;
  agent_version: string;
  machine_version: number;
  cpu_percent: number | null;
  memory_percent: number | null;
  disk_percent: number | null;
  last_seen_at: number;
}

export interface Script {
  script_id: string;
  hub_id: string;
  name: string;
  path: string;
  description: string;
  script_type: number;
  script_type_name: string;
  content: string;
  required_labels: Record<string, string>;
  inputs: { key: string; label?: string; default?: string; required?: boolean }[];
  outputs: { key: string }[];
  default_timeout: number;
  dirty: boolean;
}

export interface Skill {
  skill_id: string;
  hub_id: string;
  name: string;
  description: string;
  body_md: string;
  frontmatter: {
    name: string;
    description: string;
    required_labels: Record<string, string>;
    mode: string;
    inputs: Record<string, unknown>[];
    outputs: Record<string, unknown>[];
    allowed_scripts: string[];
    timeout: number;
  };
  markdown?: string;
  dirty: boolean;
}

export interface WorkflowStep {
  name: string;
  uses: string;
  target: string;
  depends_on: string[];
  when: string;
  for_each: string;
  input_mapping: Record<string, string>;
  output_mapping: Record<string, string>;
  continue_on_error: boolean;
}

export interface Workflow {
  workflow_id: string;
  hub_id: string;
  name: string;
  description: string;
  inputs: { key: string; label?: string; default?: string; required?: boolean }[];
  targets: { name: string; selector: Record<string, string>; sticky: boolean; count: number }[];
  steps: WorkflowStep[];
  concurrency: { group: string; policy: string };
  dirty: boolean;
}

export interface ValidationIssue {
  code: string;
  message: string;
  step?: string;
  fix?: { op: string; step: string; value: string };
  [key: string]: unknown;
}

export interface Validation {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface Task {
  task_id: string;
  step_name: string;
  task_index: number;
  status: Status;
  for_each_item: string | null;
  agent_id: string;
  agent_name: string;
  progress: number;
  error: string;
  outputs: Record<string, string>;
  rendered: { script_type?: number; content_sha?: string; env_keys?: string[] };
  attempts: { attempt: number; exit_code: number | null; error: string }[];
  started_at: number;
  finished_at: number;
}

export interface Execution {
  execution_id: string;
  workflow_id: string;
  workflow_name: string;
  status: Status;
  error: string;
  attempt: number;
  inputs: Record<string, string>;
  state: Record<string, string>;
  step_status: Record<string, Status>;
  trigger: { kind: string; by?: string };
  reservations: Record<string, string[]>;
  queued_at: number;
  started_at: number;
  finished_at: number;
  tasks?: Task[];
}

export interface Hub {
  hub_id: string;
  name: string;
  provider: "git" | "github" | "gitlab" | "folder";
  repo: string;
  branch: string;
  root_path: string;
  folder_path: string;
  priority: number;
  read_only: boolean;
  has_token: boolean;
  last_import_at: number;
  last_export_at: number;
}

export interface ConfigMapEntry {
  key: string;
  value: string;
  sensitive: boolean;
  has_value: boolean;
}

export interface ConfigMap {
  config_map_id: string;
  hub_id: string;
  name: string;
  description: string;
  entries: ConfigMapEntry[];
}

export interface Schedule {
  schedule_id: string;
  hub_id: string;
  name: string;
  workflow_ref: string;
  enabled: boolean;
  trigger: { kind: string; expr: string; seconds: number; timezone: string };
  inputs: Record<string, string>;
  misfire_policy: string;
  next_fire_at: number;
  last_fire_at: number;
  last_execution_id: string;
  last_error: string;
}

export interface ChatSummary {
  chat_id: string;
  title: string;
  messages: number;
  awaiting_approval: boolean;
  updated_at: number;
}

export interface ChatMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  name?: string;
  is_error?: boolean;
  tool_calls?: { id: string; name: string; input: Record<string, unknown> }[];
}

export interface Chat {
  chat_id: string;
  title: string;
  context: Record<string, unknown>;
  messages: ChatMessage[];
  pending_approval: {
    tool_call_id: string;
    name: string;
    input: Record<string, unknown>;
    summary: string;
    diff: string;
  } | null;
}
