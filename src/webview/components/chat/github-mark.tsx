import { Children, Fragment, type ReactNode, type SVGProps } from "react";

/**
 * The GitHub mark, in the colour of the text around it, sized to the text. It goes in front of a link that points at
 * GitHub. (The icon set the chat uses has no brand logos, so the mark is drawn here: GitHub's own Octicon.)
 */
export function GithubMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/** How many characters of the link's text stay on the same line as the mark. */
const GLUED = 8;

/**
 * A link's content with the GitHub mark in front. A line can break between an image and the text after it, and
 * nothing short of keeping them in one group stops that, so the mark is grouped (without wrapping) with the first
 * few characters of the text, or with the first piece of it when that is not plain text. Only the first few, so a
 * long address can still wrap after them.
 */
export function withGithubMark(children: ReactNode): ReactNode {
  const mark = <GithubMark className="mr-[0.3em] inline-block size-[1em] align-[-0.125em]" />;
  const [first, ...rest] = Children.toArray(children);
  const text = typeof first === "string";
  return (
    <>
      <span key="mark" className="whitespace-nowrap">
        {mark}
        {text ? first.slice(0, GLUED) : first}
      </span>
      {text && first.length > GLUED ? first.slice(GLUED) : null}
      {rest.map((node, i) => (
        <Fragment key={i}>{node}</Fragment>
      ))}
    </>
  );
}
