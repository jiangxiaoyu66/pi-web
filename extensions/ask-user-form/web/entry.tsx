import { createRoot } from "react-dom/client";
import { serializeWebCardValue, WEB_CARD_MAX_MESSAGE_CHARS } from "../../../lib/web-card-json";
import { MiroQuestionForm } from "../../../components/MiroQuestionForm";
import { validateQuestionForm, type QuestionForm } from "../protocol";

type Card = {
  el: HTMLElement;
  waiting: boolean;
  tool?: { args?: unknown; result?: { details?: unknown }; status: string };
  props?: unknown;
  done(value: unknown): boolean;
  cancel(): boolean;
};

export default function questionCard(initial: Card) {
  let card = initial;
  let form: QuestionForm | undefined;
  const root = createRoot(card.el);
  const fill = document.documentElement.classList.contains("fill");
  const layoutStyle = document.createElement("style");
  layoutStyle.textContent = "html.fill, html.fill body { overflow: hidden; } html.fill #card { height: 100%; min-height: 0; }";
  document.head.appendChild(layoutStyle);
  function render() {
    if (!card.waiting) {
      const details = card.tool?.result?.details;
      root.render(<div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{details
        ? JSON.stringify(details, null, 2) : card.tool?.status === "running" ? "等待问题表单…" : "问卷已关闭，未生成默认授权。"}</div>);
      return;
    }
    // Tool arguments may still be streaming when the module first mounts.
    // A claimed request means the extension has validated the complete form.
    form ??= validateQuestionForm({ version: 1, mode: "form", ...((card.tool?.args ?? card.props) as object) });
    root.render(<MiroQuestionForm form={form} inline fill={fill} showTitle={!!card.tool} waitingCount={0}
      onSubmit={value => {
        if (!serializeWebCardValue(value).ok) throw new Error(`答案无法发送：序列化后的 JSON 上限为 ${WEB_CARD_MAX_MESSAGE_CHARS / 1024} Ki 字符，尚未提交。`);
        if (!card.done(value)) throw new Error("答案未被接收，请重试。");
      }}
      onCancel={() => card.cancel()} />);
  }
  render();
  return { update(next: Card) { card = next; render(); }, dispose() { root.unmount(); layoutStyle.remove(); } };
}
