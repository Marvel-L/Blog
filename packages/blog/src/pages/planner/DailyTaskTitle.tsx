import { useMemo } from 'react';
import { Lexer } from 'marked';
import { stripInlineMarkdown } from '@/utils/headings';

type TitlePart = { text: string; href?: string };

const safeLink = (href: string) => {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

const titleParts = (text: string): TitlePart[] => {
  const parts: TitlePart[] = [];
  const append = (part: TitlePart) => {
    if (!part.text) return;
    const previous = parts.at(-1);
    if (previous && !previous.href && !part.href) previous.text += part.text;
    else parts.push(part);
  };
  // Disable bare-URL autolinks so the legacy (label)[URL] form remains one text token.
  for (const token of Lexer.lexInline(text, { gfm: false })) {
    if (token.type === 'link' && safeLink(token.href)) {
      append({ text: stripInlineMarkdown(token.text) || token.href, href: token.href });
    } else if (token.type === 'text') {
      let offset = 0;
      for (const match of token.raw.matchAll(/\(([^()\n]*)\)\[(https?:\/\/[^\]\s]+)\]/gi)) {
        append({ text: token.raw.slice(offset, match.index) });
        append(safeLink(match[2]) ? { text: match[1] || match[2], href: match[2] } : { text: match[0] });
        offset = match.index + match[0].length;
      }
      append({ text: token.raw.slice(offset) });
    } else {
      append({ text: token.raw });
    }
  }
  return parts;
};

export function DailyTaskTitle({ text, onEdit }: { text: string; onEdit: () => void }) {
  const parts = useMemo(() => titleParts(text), [text]);
  return (
    <div className="planner-task-title">
      {parts.map((part, index) =>
        part.href ? (
          <a className="planner-task-link" href={part.href} target="_blank" rel="noopener noreferrer" key={index}>
            {part.text}
          </a>
        ) : (
          <button className="planner-task-text" onClick={onEdit} key={index}>
            {part.text}
          </button>
        ),
      )}
    </div>
  );
}
