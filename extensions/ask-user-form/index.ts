import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  MAX_QUESTIONS, MAX_TEXT_LENGTH, validateQuestionResult,
  validateQuestionForm, type QuestionForm, type QuestionResult,
} from "./protocol";

const OTHER = "✎ 其他（输入自定义答案）";
const COMPATIBILITY = "compatibility";

export async function askLegacyQuestions(form: QuestionForm, ctx: ExtensionContext): Promise<QuestionResult> {
  const answers: QuestionResult["answers"] = {};
  const skipped: string[] = [];
  for (let index = 0; index < form.questions.length; index++) {
    const q = form.questions[index];
    const title = `${form.title ? `【${form.title}】` : ""} (${index + 1}/${form.questions.length}) ${q.title}`;
    let answer: string | boolean | string[] | undefined;
    if (q.type === "select") {
      const options = [...(q.options ?? []), ...(q.allowOther === false ? [] : [OTHER])];
      const selected = await ctx.ui.select(title, options);
      if (selected === undefined) {
        skipped.push(...form.questions.slice(index).map(question => question.id));
        break;
      }
      answer = selected === OTHER && options.length > (q.options?.length ?? 0)
        ? await ctx.ui.input(`${title} — 自定义`, q.placeholder ?? "请输入")
        : selected;
    } else if (q.type === "multiselect") {
      // Standard Pi has no multi-select; numbered text input keeps this fallback concise.
      const options = q.options ?? [];
      const help = options.map((option, i) => `${i + 1}. ${option}`).join("\n");
      let settled = false;
      while (!settled) {
        const raw = await ctx.ui.input(`${title}\n${help}`, "输入选项序号，以逗号分隔；0 表示均不选");
        if (raw === undefined) break;
        const indices = raw.trim() === "0" ? [] : raw.split(/[,，\s]+/).filter(Boolean).map(Number);
        if (!raw.trim() || indices.some(i => !Number.isInteger(i) || i < 1 || i > options.length)) {
          ctx.ui.notify("请输入有效的选项序号，或输入 0 表示均不选", "warning");
          continue;
        }
        const chosen = [...new Set(indices)].map(i => options[i - 1]);
        if (q.allowOther !== false) {
          const other = await ctx.ui.input("补充自定义选项（可留空跳过）", q.placeholder);
          if (other?.trim() && !chosen.includes(other.trim())) chosen.push(other.trim());
        }
        answer = chosen;
        settled = true;
      }
    } else if (q.type === "confirm") {
      // select, rather than confirm(): cancellation must not become explicit false.
      const selected = await ctx.ui.select(title + (q.description || q.placeholder ? `\n${q.description ?? q.placeholder}` : ""), ["是", "否"]);
      answer = selected === undefined ? undefined : selected === "是";
    } else if (q.type === "editor") {
      answer = await ctx.ui.editor(title, q.placeholder ?? "");
    } else {
      answer = await ctx.ui.input(title, q.placeholder);
    }
    if (typeof answer === "string") answer = answer.trim();
    if (answer === undefined || answer === "") {
      if (q.required) {
        ctx.ui.notify("该题为必答题；取消后将结束问卷，不会生成默认答案", "warning");
        skipped.push(...form.questions.slice(index).map(question => question.id));
        break;
      }
      skipped.push(q.id);
    } else {
      answers[q.id] = answer;
    }
  }
  return { answers, notes: {}, skipped };
}

export async function askNativeQuestions(form: QuestionForm, ctx: ExtensionContext, claim?: () => void): Promise<QuestionResult | undefined | typeof COMPATIBILITY> {
  let opened = false;
  const result = await ctx.ui.custom<QuestionResult | undefined | typeof COMPATIBILITY>((_tui, _theme, _keys, done) => {
    opened = true;
    claim?.();
    let settled = false;
    const finish = (value: QuestionResult | undefined | typeof COMPATIBILITY) => {
      if (settled) return;
      settled = true;
      done(value);
    };
    return {
      render: () => [
        form.title ?? "回答问题",
        `共 ${form.questions.length} 题。支持整组表单与逐题向导。`,
        "若当前客户端未显示表单，按 C 切换兼容模式；Esc 取消。",
      ],
      handleInput(data: string) {
        if (data === "\x03" || data === "\x1b") return finish(undefined);
        if (data.toLowerCase() === "c") return finish(COMPATIBILITY);
      },
      invalidate() {},
    };
  });
  // Only an ignored factory or explicit C requests standard compatibility.
  // Cancellation and Stop must never open another questionnaire.
  if (!opened) return COMPATIBILITY;
  return result === undefined || result === COMPATIBILITY ? result : validateQuestionResult(form, result);
}

export default function askUserForm(pi: ExtensionAPI) {
  pi.events.emit("pi-web/v1/tool-card", { tool: "ask_user_form", entry: "./web/card.mjs" });
  pi.registerCommand("ask-user-form-demo", {
    description: "演示新版问题表单：/ask-user-form-demo [form|wizard]（不代表任何操作授权）",
    async handler(args, ctx) {
      pi.sendMessage({ customType: "ask-user-form-demo", content: "新版问题表单演示（仅收集测试反馈，不执行操作）。", display: true }, { triggerTurn: false });
      const form: QuestionForm = {
        version: 1, mode: args.trim() === "wizard" ? "wizard" : "form", title: "问题表单演示（不执行任何操作）",
        questions: [
          { id: "layout", title: "你喜欢哪种展示？", type: "select", required: true, options: ["**整组表单**\n同窗显示全部问题", "**逐题向导**\n可随时前后切换"], description: "支持 **加粗**、*斜体*、`代码`、列表和普通换行。\n这一行应直接换行。\n\n- 第一项\n- 第二项\n\n```text\n代码块第一行\n代码块第二行\n```" },
          { id: "features", title: "哪些能力值得保留？（可多选，也可自填）", type: "multiselect", options: ["Markdown", "多选", "左右切换"], required: true },
          { id: "name", title: "给新版起个名字", type: "input", placeholder: "可留空跳过" },
          { id: "notes", title: "写几行补充说明", type: "editor", placeholder: "这里只是提示文字，不会自动作为答案提交" },
          { id: "seen", title: "你是否看到了上述效果？", type: "confirm", description: "选择是或否只记录演示反馈，不授权修改、提交或发布。" },
        ],
      };
      let result = ctx.mode === "tui" ? await askNativeQuestions(form, ctx, () => {
        pi.events.emit("pi-web/v1/claim-ui", { entry: "./web/card.mjs", props: () => form });
      }) : COMPATIBILITY;
      if (result === COMPATIBILITY) result = await askLegacyQuestions(form, ctx);
      const message = result ? "演示结果：" + JSON.stringify(result) : "已取消演示，未提交任何答案";
      pi.sendMessage({ customType: "ask-user-form-demo", content: message, display: true }, { triggerTurn: false });
      ctx.ui.notify(message, "info");
    },
  });
  pi.registerTool({
    name: "ask_user_form",
    label: "问题表单（测试版）",
    description: "独立测试版问题表单，不替换 ask_user_web。需要整组问卷、多选或可回退向导时使用。收集用户回答。mode 可由 AI 选择：form 在一个窗口展示全部问题（默认，适合信息收集），wizard 逐题展示（适合长说明）。用户可切换模式且保留答案。题型支持 select 单选、multiselect 多选、input 单行、editor 多行、confirm 是/否；说明和选项支持 Markdown 与换行。select/multiselect 默认允许内联自填；allowOther:false 禁用。required:true 要求明确回答。取消和未答均不产生默认授权。最多 8 题，请一次传入全部问题。终端与普通 RPC 使用兼容交互。",
    parameters: Type.Object({
      title: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_TEXT_LENGTH })),
      mode: Type.Optional(Type.Union([Type.Literal("form"), Type.Literal("wizard")], { description: "初始展示模式，由 AI 按场景选择，默认 form" })),
      questions: Type.Array(Type.Object({
        id: Type.String({ minLength: 1, maxLength: 128 }),
        title: Type.String({ minLength: 1, maxLength: MAX_TEXT_LENGTH }),
        type: Type.Union([Type.Literal("select"), Type.Literal("multiselect"), Type.Literal("input"), Type.Literal("editor"), Type.Literal("confirm")]),
        options: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: MAX_TEXT_LENGTH }), { minItems: 2, maxItems: 32 })),
        placeholder: Type.Optional(Type.String({ maxLength: MAX_TEXT_LENGTH })),
        description: Type.Optional(Type.String({ maxLength: MAX_TEXT_LENGTH, description: "Markdown 说明；普通换行也保留" })),
        required: Type.Optional(Type.Boolean()),
        allowOther: Type.Optional(Type.Boolean()),
      }), { minItems: 1, maxItems: MAX_QUESTIONS }),
    }),
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      const form = validateQuestionForm({ version: 1, mode: params.mode ?? "form", title: params.title, questions: params.questions });
      if (!ctx.hasUI) {
        const details = { answers: {}, notes: {}, skipped: form.questions.map(q => q.id), headless: true };
        return { content: [{ type: "text", text: "当前无交互 UI；请说明使用的默认值，不得假称用户已回答。\n" + JSON.stringify(details) }], details };
      }
      signal?.throwIfAborted();
      let result: QuestionResult | undefined | typeof COMPATIBILITY = COMPATIBILITY;
      if (ctx.mode === "tui") result = await askNativeQuestions(form, ctx, () => {
        pi.events.emit("pi-web/v1/claim-ui", { toolCallId });
      });
      signal?.throwIfAborted();
      if (result === COMPATIBILITY) result = await askLegacyQuestions(form, ctx);
      signal?.throwIfAborted();
      const details = result ?? { answers: {}, notes: {}, skipped: form.questions.map(q => q.id) };
      return { content: [{ type: "text", text: (result === undefined ? "用户已取消整组问卷，未提交任何答案，也未授权任何操作。" : "用户回答完成。") + "\nanswers: " + JSON.stringify(details.answers) + (details.skipped.length ? "\nskipped: " + JSON.stringify(details.skipped) : "") }], details };
    },
  });
}
