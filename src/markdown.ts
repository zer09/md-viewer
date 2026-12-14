import path from "node:path";
import GithubSlugger from "github-slugger";
import type { Root, RootContent } from "mdast";
import { toString } from "mdast-util-to-string";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { fileType } from "./fileTypes";
import type { DocumentSection } from "./shared";

interface SectionBuild extends DocumentSection {
  nodes: RootContent[];
}

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [
      ...(defaultSchema.attributes?.code ?? []),
      ["className", "hljs", /^language-.+$/],
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", /^hljs-.+$/],
    ],
  },
} as typeof defaultSchema;

const renderer = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeHighlight, { detect: false })
  .use(rehypeSanitize, sanitizeSchema)
  .use(rehypeStringify);

function isExternalUrl(url: string): boolean {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(url);
}

function rewriteLocalUrls(tree: Root, rootId: string, documentPath: string): void {
  const baseDirectory = path.posix.dirname(documentPath);

  visit(tree, (node) => {
    if (node.type !== "link" && node.type !== "image") return;
    if (!node.url || isExternalUrl(node.url)) return;

    const hashIndex = node.url.indexOf("#");
    const hash = hashIndex >= 0 ? node.url.slice(hashIndex) : "";
    const withoutHash = hashIndex >= 0 ? node.url.slice(0, hashIndex) : node.url;
    const queryIndex = withoutHash.indexOf("?");
    const rawFile = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
    if (!rawFile) return;

    let decodedFile = rawFile;
    try {
      decodedFile = decodeURIComponent(rawFile);
    } catch {
      // Keep malformed URL text unchanged; the eventual request will fail safely.
    }

    const resolvedPath = path.posix.normalize(path.posix.join(baseDirectory, decodedFile));
    const params = new URLSearchParams({ root: rootId, path: resolvedPath });

    if (node.type === "image") {
      node.url = `/api/asset?${params.toString()}`;
      return;
    }

    if (fileType(resolvedPath)) {
      node.url = `/?${params.toString()}${hash}`;
    }
  });
}

async function renderNodes(nodes: RootContent[]): Promise<string> {
  if (nodes.length === 0) return "";
  const root: Root = { type: "root", children: nodes };
  const transformed = await renderer.run(root);
  return renderer.stringify(transformed);
}

async function finalizeSection(section: SectionBuild): Promise<DocumentSection> {
  return {
    id: section.id,
    depth: section.depth,
    title: section.title,
    html: await renderNodes(section.nodes),
    children: await Promise.all(section.children.map((child) => finalizeSection(child as SectionBuild))),
  };
}

export async function parseMarkdown(
  markdown: string,
  rootId: string,
  documentPath: string,
): Promise<{ title: string; preambleHtml: string; sections: DocumentSection[] }> {
  const tree = renderer.parse(markdown) as Root;
  rewriteLocalUrls(tree, rootId, documentPath);

  const slugger = new GithubSlugger();
  const preamble: RootContent[] = [];
  const sections: SectionBuild[] = [];
  const stack: SectionBuild[] = [];
  let currentNodes = preamble;
  let firstHeading = "";

  for (const node of tree.children) {
    if (node.type !== "heading") {
      currentNodes.push(node);
      continue;
    }

    const title = toString(node).trim() || "Untitled section";
    if (!firstHeading) firstHeading = title;

    const section: SectionBuild = {
      id: slugger.slug(title),
      depth: node.depth,
      title,
      html: "",
      children: [],
      nodes: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].depth >= section.depth) {
      stack.pop();
    }

    if (stack.length > 0) {
      stack[stack.length - 1].children.push(section);
    } else {
      sections.push(section);
    }

    stack.push(section);
    currentNodes = section.nodes;
  }

  const filename = path.posix.basename(documentPath).replace(/\.(?:md|markdown)$/i, "");
  return {
    title: firstHeading || filename,
    preambleHtml: await renderNodes(preamble),
    sections: await Promise.all(sections.map(finalizeSection)),
  };
}
