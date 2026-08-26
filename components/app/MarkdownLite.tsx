import React from 'react';

/**
 * A small, dependency-free renderer for the handful of Markdown constructs
 * Orbit's own content actually uses: `#`/`##`/`###` headings, `_emphasis_`,
 * `**strong**`, and blank-line paragraphs. Not a general Markdown engine —
 * legal documents (typed by an admin through one plain textarea) are the only
 * place this matters, and those are the only constructs that show up there,
 * so a tiny renderer beats pulling in a library for it.
 *
 * Before this existed, the Terms & Privacy page rendered the stored body as
 * literal text: an admin who wrote "## 1. Using Orbit" for a section heading
 * saw exactly `## 1. Using Orbit` printed on the page, hashes and all.
 */
function renderHeading(level: number, text: string, key: React.Key) {
  const content = <MarkdownInline text={text} />;
  if (level === 1) {
    return (
      <h2 key={key} style={{ fontSize: 'var(--text-h2)', lineHeight: 'var(--lh-h2)', marginTop: 'var(--space-6)' }}>
        {content}
      </h2>
    );
  }
  if (level === 2) {
    return (
      <h3 key={key} style={{ fontSize: 'var(--text-h3)', lineHeight: 'var(--lh-h3)', marginTop: 'var(--space-5)' }}>
        {content}
      </h3>
    );
  }
  return (
    <h4 key={key} style={{ fontSize: 'var(--text-lg)', marginTop: 'var(--space-4)' }}>
      {content}
    </h4>
  );
}

function renderParagraph(lines: string[], key: React.Key) {
  return (
    <p key={key} className="body" style={{ margin: '0 0 var(--space-4)' }}>
      {lines.map((line, j) => (
        <React.Fragment key={j}>
          <MarkdownInline text={line} />
          {j < lines.length - 1 && <br />}
        </React.Fragment>
      ))}
    </p>
  );
}

export function MarkdownLite({ text }: { text: string }) {
  // Blocks are separated by a blank line; a heading is only ever the block's
  // own first line — a section heading immediately followed by its body text
  // on the next line (no blank line between them, exactly how the real
  // content is written) must not swallow that body text into the heading.
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.trim().split('\n');
        if (lines.length === 0 || (lines.length === 1 && lines[0] === '')) return null;

        const headingMatch = lines[0]!.match(/^(#{1,3})\s+(.*)$/);
        if (headingMatch) {
          const level = headingMatch[1]!.length;
          const rest = lines.slice(1);
          return (
            <React.Fragment key={i}>
              {renderHeading(level, headingMatch[2]!, `${i}-h`)}
              {rest.length > 0 && renderParagraph(rest, `${i}-p`)}
            </React.Fragment>
          );
        }

        return renderParagraph(lines, i);
      })}
    </>
  );
}

/** Inline `_emphasis_` and `**strong**` within a single line of text. */
function MarkdownInline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|_[^_]+_)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
          return <em key={i}>{part.slice(1, -1)}</em>;
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
    </>
  );
}
