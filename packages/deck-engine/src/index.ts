import type { DeckPatchOperation, SlideSummary } from "@vibe-slides/sdk";

export interface ParsedSlidevSlide {
  index: number;
  id: string;
  markdown: string;
  title: string;
}

export interface ParsedSlidevDeck {
  frontmatter: string;
  frontmatterData: Record<string, string>;
  slides: ParsedSlidevSlide[];
  deckTitle: string;
}

function splitFrontmatter(source: string): { frontmatter: string; body: string } {
  if (!source.startsWith("---\n")) {
    return { frontmatter: "", body: source.trim() };
  }

  const closingIndex = source.indexOf("\n---\n", 4);

  if (closingIndex === -1) {
    return { frontmatter: "", body: source.trim() };
  }

  return {
    frontmatter: source.slice(0, closingIndex + 5).trim(),
    body: source.slice(closingIndex + 5).trim(),
  };
}

function parseFlatFrontmatter(frontmatter: string): Record<string, string> {
  if (!frontmatter) {
    return {};
  }

  return frontmatter
    .split("\n")
    .slice(1, -1)
    .reduce<Record<string, string>>((accumulator, line) => {
      const separatorIndex = line.indexOf(":");

      if (separatorIndex === -1) {
        return accumulator;
      }

      const key = line.slice(0, separatorIndex).trim();
      const value = line.slice(separatorIndex + 1).trim();

      if (key && value && !value.startsWith("-")) {
        accumulator[key] = value.replace(/^["']|["']$/g, "");
      }

      return accumulator;
    }, {});
}

function inferTitle(markdown: string, fallbackIndex: number): string {
  const headingMatch = markdown.match(/^\s{0,3}#{1,6}\s+(.+)$/m);

  if (headingMatch?.[1]) {
    return headingMatch[1].trim();
  }

  const candidate = markdown
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("---") && !line.startsWith("<"));

  if (!candidate) {
    return `Slide ${fallbackIndex}`;
  }

  return candidate.replace(/[*_`>#-]/g, "").trim() || `Slide ${fallbackIndex}`;
}

function splitSlideFrontmatter(markdown: string): { frontmatter: string; body: string } {
  const frontmatterMatch = markdown.match(/^([a-zA-Z0-9_-]+:\s*.+\n)+---\n?/);

  if (!frontmatterMatch) {
    return {
      frontmatter: "",
      body: markdown,
    };
  }

  return {
    frontmatter: frontmatterMatch[0].trim(),
    body: markdown.slice(frontmatterMatch[0].length).trim(),
  };
}

export function parseSlidevDeck(source: string): ParsedSlidevDeck {
  const { frontmatter, body } = splitFrontmatter(source);
  const frontmatterData = parseFlatFrontmatter(frontmatter);
  const slides = body
    .split(/\n{2,}---\n{2,}/g)
    .map((slide) => slide.trim())
    .filter(Boolean)
    .map<ParsedSlidevSlide>((slide, index) => ({
      index: index + 1,
      id: `slide-${String(index + 1).padStart(2, "0")}`,
      markdown: slide,
      title: inferTitle(slide, index + 1),
    }));

  return {
    frontmatter,
    frontmatterData,
    slides,
    deckTitle: frontmatterData.title ?? slides[0]?.title ?? "Untitled deck",
  };
}

function replaceSlideTitle(markdown: string, title: string): string {
  const headingPattern = /^(\s{0,3}#{1,6}\s+)(.+)$/m;

  if (headingPattern.test(markdown)) {
    return markdown.replace(headingPattern, `$1${title}`);
  }

  const { frontmatter, body } = splitSlideFrontmatter(markdown);

  if (frontmatter) {
    return `${frontmatter}\n\n# ${title}\n\n${body}`.trim();
  }

  return `# ${title}\n\n${markdown.trim()}`.trim();
}

function replaceText(markdown: string, target: string, next: string): string {
  if (!target) {
    return markdown;
  }

  return markdown.replace(target, next);
}

function replaceBulletText(markdown: string, target: string, next: string): string {
  const lines = markdown.split("\n");
  const nextLines = lines.map((line) => {
    const bulletMatch = line.match(/^(\s*[-*+]\s+)(.*)$/);

    if (!bulletMatch) {
      return line;
    }

    if (bulletMatch[2].trim() !== target.trim()) {
      return line;
    }

    return `${bulletMatch[1]}${next}`;
  });

  return nextLines.join("\n");
}

function appendBullet(markdown: string, text: string): string {
  const lines = markdown.split("\n");
  const bulletIndexes = lines.reduce<number[]>((indexes, line, index) => {
    if (/^\s*[-*+]\s+/.test(line)) {
      indexes.push(index);
    }

    return indexes;
  }, []);

  if (bulletIndexes.length === 0) {
    const trimmed = markdown.trimEnd();
    return `${trimmed}\n\n- ${text}`;
  }

  const lastBulletIndex = bulletIndexes[bulletIndexes.length - 1];
  lines.splice(lastBulletIndex + 1, 0, `- ${text}`);
  return lines.join("\n");
}

function splitNotes(markdown: string): { body: string; notes: string } {
  const notesMatch = markdown.match(/\n<!--\n([\s\S]*?)\n-->\s*$/);

  if (!notesMatch) {
    return {
      body: markdown.trimEnd(),
      notes: "",
    };
  }

  return {
    body: markdown.slice(0, notesMatch.index).trimEnd(),
    notes: notesMatch[1].trim(),
  };
}

function cleanMarkdownText(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_>#]/g, "")
    .trim();
}

function getSlideContentBody(markdown: string): string {
  const { body } = splitNotes(markdown);
  return splitSlideFrontmatter(body).body;
}

function getNotePreview(markdown: string): string | undefined {
  const { notes } = splitNotes(markdown);
  const preview = notes
    .split("\n")
    .map((line) => cleanMarkdownText(line))
    .find(Boolean);

  return preview || undefined;
}

function getBulletItems(markdown: string): string[] {
  return getSlideContentBody(markdown)
    .split("\n")
    .map((line) => line.match(/^\s*[-*+]\s+(.*)$/)?.[1] ?? "")
    .map((line) => cleanMarkdownText(line))
    .filter(Boolean);
}

function getSectionHeadings(markdown: string, title: string): string[] {
  const headings = getSlideContentBody(markdown)
    .split("\n")
    .flatMap((line) => {
      const match = line.match(/^\s{0,3}#{1,6}\s+(.+)$/);
      return match?.[1] ? [cleanMarkdownText(match[1])] : [];
    })
    .filter(Boolean);

  if (headings[0] === title) {
    return headings.slice(1);
  }

  return headings;
}

function formatNotes(body: string, notes: string): string {
  const trimmedBody = body.trimEnd();
  const trimmedNotes = notes.trim();

  if (!trimmedNotes) {
    return trimmedBody;
  }

  return `${trimmedBody}\n\n<!--\n${trimmedNotes}\n-->`;
}

function replaceNotes(markdown: string, notes: string): string {
  const { body } = splitNotes(markdown);
  return formatNotes(body, notes);
}

function appendNotes(markdown: string, notes: string): string {
  const { body, notes: existingNotes } = splitNotes(markdown);
  const nextNotes = existingNotes ? `${existingNotes}\n${notes.trim()}` : notes.trim();
  return formatNotes(body, nextNotes);
}

function replaceSectionBody(markdown: string, heading: string, content: string): string {
  const { body, notes } = splitNotes(markdown);
  const lines = body.split("\n");
  const headingIndex = lines.findIndex((line) => {
    const match = line.match(/^(\s{0,3}#{1,6})\s+(.+)$/);
    return match?.[2]?.trim() === heading.trim();
  });

  if (headingIndex === -1) {
    return markdown;
  }

  const headingLevel = lines[headingIndex].match(/^(\s{0,3}#{1,6})\s+/)?.[1].trim().length ?? 1;
  let nextSectionIndex = lines.length;

  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const match = lines[index].match(/^(\s{0,3}#{1,6})\s+(.+)$/);

    if (match && match[1].trim().length <= headingLevel) {
      nextSectionIndex = index;
      break;
    }
  }

  const before = lines.slice(0, headingIndex + 1);
  const after = lines.slice(nextSectionIndex);
  const replacement = content.trim().split("\n");
  const nextBody = [...before, "", ...replacement, ...(after.length ? ["", ...after] : [])]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return formatNotes(nextBody, notes);
}

export function applyDeckOperations(source: string, operations: DeckPatchOperation[]): string {
  const parsedDeck = parseSlidevDeck(source);
  const nextSlides = parsedDeck.slides.map((slide) => slide.markdown);

  for (const operation of operations) {
    if (operation.type === "append_slide") {
      nextSlides.push(operation.markdown.trim());
      continue;
    }

    const slideArrayIndex = operation.slideIndex - 1;
    const currentMarkdown = nextSlides[slideArrayIndex];

    if (!currentMarkdown) {
      continue;
    }

    if (operation.type === "replace_slide_title") {
      nextSlides[slideArrayIndex] = replaceSlideTitle(currentMarkdown, operation.title);
      continue;
    }

    if (operation.type === "replace_bullet_text") {
      nextSlides[slideArrayIndex] = replaceBulletText(currentMarkdown, operation.target, operation.next);
      continue;
    }

    if (operation.type === "append_bullet") {
      nextSlides[slideArrayIndex] = appendBullet(currentMarkdown, operation.text);
      continue;
    }

    if (operation.type === "replace_section_body") {
      nextSlides[slideArrayIndex] = replaceSectionBody(currentMarkdown, operation.heading, operation.content);
      continue;
    }

    if (operation.type === "replace_notes") {
      nextSlides[slideArrayIndex] = replaceNotes(currentMarkdown, operation.notes);
      continue;
    }

    if (operation.type === "append_notes") {
      nextSlides[slideArrayIndex] = appendNotes(currentMarkdown, operation.notes);
      continue;
    }

    nextSlides[slideArrayIndex] = replaceText(currentMarkdown, operation.target, operation.next);
  }

  const frontmatter = parsedDeck.frontmatter ? `${parsedDeck.frontmatter}\n\n` : "";
  return `${frontmatter}${nextSlides.join("\n\n---\n\n").trim()}\n`;
}

export function getSlidesFromDeck(source: string, activeSlideIndex = 1): SlideSummary[] {
  const parsedDeck = parseSlidevDeck(source);

  return parsedDeck.slides.map((slide) => ({
    id: slide.id,
    index: slide.index,
    title: slide.title,
    notes: getNotePreview(slide.markdown),
    bullets: getBulletItems(slide.markdown),
    sectionHeadings: getSectionHeadings(slide.markdown, slide.title),
    state:
      slide.index === activeSlideIndex ? "live" : slide.index > activeSlideIndex ? "draft" : "ready",
  }));
}
