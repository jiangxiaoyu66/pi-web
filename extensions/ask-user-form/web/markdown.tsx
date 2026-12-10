import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// No raw HTML, host hooks, links into the app, remote images or lazy chunks in the sandbox.
export function MarkdownBody({ children }: { children: string }) {
  return <div className="markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{
    p: ({ children }) => <p style={{ whiteSpace: "pre-line" }}>{children}</p>,
    img: ({ alt }) => <span>{alt}</span>,
    a: ({ children }) => <span>{children}</span>,
  }}>{children}</ReactMarkdown></div>;
}
