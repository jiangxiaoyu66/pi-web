// Private render/input frames for this extension, not additions to Pi's UI API.
export const QUESTION_FRAME_PREFIX = "\x1b]777;pi-web.ask-user-form;";
const FRAME_END = "\x07";
const RESPONSE_PREFIX = "pi-web.ask-user-form.response:";
const MAX_FRAME_LENGTH = 128 * 1024;
export const MAX_QUESTIONS = 8;
export const MAX_TEXT_LENGTH = 16 * 1024;

export interface Question {
  id: string;
  title: string;
  type: "select" | "multiselect" | "input" | "editor" | "confirm";
  options?: string[];
  placeholder?: string;
  description?: string;
  required?: boolean;
  allowOther?: boolean;
}
export interface QuestionForm {
  version: 1;
  title?: string;
  mode: "form" | "wizard";
  questions: Question[];
}
export interface QuestionResult {
  answers: Record<string, string | boolean | string[]>;
  notes: Record<string, string>;
  skipped: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown, field: string, allowEmpty = false): asserts value is string {
  if (typeof value !== "string" || value.length > MAX_TEXT_LENGTH || (!allowEmpty && !value.trim())) {
    throw new Error(`${field} 必须是非空文本，且不超过 ${MAX_TEXT_LENGTH} 字符`);
  }
}

export function validateQuestionForm(value: unknown): QuestionForm {
  if (!isRecord(value) || value.version !== 1 || !["form", "wizard"].includes(value.mode as string)) {
    throw new Error("不支持的问题表单版本或展示模式");
  }
  if (value.title !== undefined) text(value.title, "title");
  if (!Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > MAX_QUESTIONS) {
    throw new Error(`questions 必须包含 1–${MAX_QUESTIONS} 题`);
  }
  const ids = new Set<string>();
  for (const q of value.questions) {
    if (!isRecord(q)) throw new Error("问题格式错误");
    text(q.id, "id");
    if (ids.has(q.id) || ["__proto__", "constructor", "prototype"].includes(q.id)) throw new Error("问题 id 重复或无效");
    ids.add(q.id);
    text(q.title, "title");
    if (!["select", "multiselect", "input", "editor", "confirm"].includes(q.type as string)) throw new Error("未知题型");
    for (const key of ["description", "placeholder"]) if (q[key] !== undefined) text(q[key], key, true);
    for (const key of ["required", "allowOther"]) if (q[key] !== undefined && typeof q[key] !== "boolean") throw new Error(`${key} 必须为 boolean`);
    if (q.type === "select" || q.type === "multiselect") {
      if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 32) throw new Error("选项必须有 2–32 项");
      for (const option of q.options) text(option, "option");
      if (new Set(q.options).size !== q.options.length) throw new Error("选项不能重复");
    }
  }
  // Enforce the same size bound on producer and consumer.
  if (JSON.stringify(value).length > MAX_FRAME_LENGTH) throw new Error("问题表单过长");
  // SAFETY: the checks above validate every required and optional QuestionForm field;
  // TypeScript cannot narrow a validated Record and its nested array to the interface.
  return value as unknown as QuestionForm;
}

export function encodeQuestionFrame(form: QuestionForm): string {
  const json = JSON.stringify(validateQuestionForm(form)).replace(/\x1b/g, "\\u001b").replace(/\x07/g, "\\u0007");
  return QUESTION_FRAME_PREFIX + json + FRAME_END;
}
export function parseQuestionFrame(lines: readonly string[]): QuestionForm | null {
  const first = lines[0];
  if (!first?.startsWith(QUESTION_FRAME_PREFIX) || !first.endsWith(FRAME_END) || first.length > MAX_FRAME_LENGTH + 64) return null;
  try {
    return validateQuestionForm(JSON.parse(first.slice(QUESTION_FRAME_PREFIX.length, -FRAME_END.length)));
  } catch {
    return null;
  }
}

export function validateQuestionResult(form: QuestionForm, value: unknown): QuestionResult {
  validateQuestionForm(form);
  if (JSON.stringify(value)?.length > MAX_FRAME_LENGTH) throw new Error("答案总长度超出限制");
  if (!isRecord(value) || !isRecord(value.answers) || !isRecord(value.notes) || Object.keys(value.notes).length !== 0 || !Array.isArray(value.skipped)) {
    throw new Error("答案格式错误");
  }
  const ids = new Set(form.questions.map(q => q.id));
  if (Object.keys(value.answers).some(id => !ids.has(id)) || value.skipped.some(id => typeof id !== "string" || !ids.has(id)) || new Set(value.skipped).size !== value.skipped.length) {
    throw new Error("答案包含未知或重复问题");
  }
  const answers: QuestionResult["answers"] = {};
  const skipped: string[] = [];
  for (const q of form.questions) {
    const answered = Object.hasOwn(value.answers, q.id);
    if (answered === value.skipped.includes(q.id)) throw new Error(`问题“${q.title}”必须回答或标记跳过`);
    if (!answered) {
      if (q.required) throw new Error(`请回答“${q.title}”`);
      skipped.push(q.id);
      continue;
    }
    const answer = value.answers[q.id];
    if (q.type === "confirm") {
      if (typeof answer !== "boolean") throw new Error(`“${q.title}”需要明确选择是或否`);
    } else if (q.type === "multiselect") {
      if (!Array.isArray(answer) || answer.length > (q.options?.length ?? 0) + 1 || new Set(answer).size !== answer.length) throw new Error(`“${q.title}”的多选答案无效`);
      for (const item of answer) text(item, "多选答案");
      const custom = answer.filter(item => !q.options!.includes(item));
      if (custom.length > 1 || (q.allowOther === false && custom.length)) throw new Error(`“${q.title}”包含无效选项`);
    } else {
      text(answer, "答案");
      if (q.type === "select" && q.allowOther === false && !q.options!.includes(answer)) throw new Error(`“${q.title}”包含无效选项`);
    }
    answers[q.id] = answer as string | boolean | string[];
  }
  return { answers, notes: {}, skipped };
}
export function encodeQuestionResponse(result: QuestionResult): string {
  return RESPONSE_PREFIX + JSON.stringify(result);
}
export function parseQuestionResponse(form: QuestionForm, data: string): QuestionResult | null {
  if (!data.startsWith(RESPONSE_PREFIX) || data.length > MAX_FRAME_LENGTH + RESPONSE_PREFIX.length) return null;
  return validateQuestionResult(form, JSON.parse(data.slice(RESPONSE_PREFIX.length)));
}
