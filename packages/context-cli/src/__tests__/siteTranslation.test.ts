import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kbPackage, updateKnowledgeMap, type PackageDefinition } from "@c4a/context";
import {
  inspectSiteTranslations, prepareSiteTranslation, siteTranslationFingerprint, skipSiteTranslation,
  submitSiteTranslation, translationStructureIssues,
} from "../project/siteTranslation.js";
import { createSiteNavigation, writePackageSite } from "../project/packageSite.js";
import { packageSiteOutputDir } from "../project/packageOutputPaths.js";
import { restoreOriginNavLinks } from "../project/packageSiteLocales.js";

const approved = '---\ntitle: Guide\n---\n# Guide\n\n<!-- context:section id="setup" -->\n## Setup\n\nRun it. See [next](next.md).\n\n```bash\ncontext status\n```\n\n```mermaid\nflowchart LR\nA-->B\n```\n<!-- /context:section -->\n';
const translated = '---\ntitle: 指南\n---\n# 指南\n\n<!-- context:section id="setup" -->\n## 准备\n\n运行。参见[下一篇](next.md)。\n\n```bash\ncontext status\n```\n\n```mermaid\nflowchart LR\nA[开始]-->B\n```\n<!-- /context:section -->\n';

test("translations must keep sections, code, languages and link targets", () => {
  expect(translationStructureIssues(approved, translated)).toEqual([]);
  expect(translationStructureIssues(approved, translated.replace("title: 指南\n", ""))).toHaveLength(1);
  expect(translationStructureIssues(approved, translated.replace('id="setup"', 'id="other"'))).toHaveLength(1);
  expect(translationStructureIssues(approved, translated.replace("context status", "context run"))).toHaveLength(1);
  expect(translationStructureIssues(approved, translated.replace("```bash", "```sh"))).toHaveLength(1);
  expect(translationStructureIssues(approved, translated.replace("(next.md)", "(other.md)"))).toHaveLength(1);
});

test("structure issues name the missing and unexpected sections and links", () => {
  expect(translationStructureIssues(approved, translated.replace("(next.md)", "(other.md)"))).toEqual([
    "Link targets must match the approved article (missing: next.md; unexpected: other.md).",
  ]);
  expect(translationStructureIssues(approved, translated.replace("参见[下一篇](next.md)。", ""))).toEqual([
    "Link targets must match the approved article (missing: next.md).",
  ]);
  expect(translationStructureIssues(approved, translated.replace('id="setup"', 'id="other"'))).toEqual([
    "Section markers must keep the same ids and order as the approved article (missing: setup; unexpected: other).",
  ]);
});

test("plain-text fences allow translated prose while preserving block count and language", () => {
  for (const lang of ["text", "txt", "plaintext"]) {
    const source = `---\ntitle: Guide\n---\n\n\`\`\`${lang}\nExplain <repository> and run context status.\n\`\`\`\n`;
    const translatedText = source.replace("Explain <repository> and run context status.", "解释 <repository>，并运行 context status。");
    expect(translationStructureIssues(source, translatedText)).toEqual([]);
    expect(translationStructureIssues(source, translatedText.replace(`\`\`\`${lang}\n`, "\`\`\`bash\n"))).toHaveLength(1);
    expect(translationStructureIssues(source, "---\ntitle: Guide\n---\n")).toHaveLength(1);
    expect(translationStructureIssues(source, translatedText + "\n\`\`\`text\nExtra\n\`\`\`\n")).toHaveLength(1);
  }
});

test("unmarked and programming-language fences still reject content changes", () => {
  for (const lang of ["", "bash", "yaml", "json", "ts"]) {
    const source = `---\ntitle: Guide\n---\n\n\`\`\`${lang}\noriginal\n\`\`\`\n`;
    expect(translationStructureIssues(source, source)).toEqual([]);
    expect(translationStructureIssues(source, source.replace("original", "changed"))).toHaveLength(1);
  }
});

test("server-rendered origin nav links skip the site base", () => {
  const html = '<a class="title" href="/docs/">T</a>' +
    '<a class="VPLink link VPNavBarMenuLink active" href="/docs/" target="_self" tabindex="0">Home</a>' +
    '<a class="VPLink link" href="/docs/search/" target="_self">Search</a>' +
    '<a class="VPLink link" href="/docs/pages/a.html">Article</a>';
  expect(restoreOriginNavLinks(html, "/docs/", ["/", "/search/"])).toBe('<a class="title" href="/docs/">T</a>' +
    '<a class="VPLink link VPNavBarMenuLink active" href="/" target="_self" tabindex="0">Home</a>' +
    '<a class="VPLink link" href="/search/" target="_self">Search</a>' +
    '<a class="VPLink link" href="/docs/pages/a.html">Article</a>');
  expect(restoreOriginNavLinks(html, "/", ["/"])).toBe(html);
});

test("prepare, submit and skip track freshness by approved content", async () => {
  const parent = await mkdtemp(join(tmpdir(), "context-translation-"));
  try {
    const root = parent;
    await mkdir(join(root, "knowledge/codeindex"), { recursive: true });
    await writeFile(join(root, "knowledge/codeindex/guide.md"), approved);
    await writeFile(join(root, "knowledge/codeindex/next.md"), "---\ntitle: Next\n---\n# Next\n");
    const plain = { kind: "package.kb", name: "plain", outDir: "dist/plain", reads: [], writes: [],
      template: { path: "src/templates", vars: {} } } as unknown as PackageDefinition;
    expect((await inspectSiteTranslations(root, [plain])).route_satisfied).toBe(true);
    const pkg = { ...plain, site: { base: "/", lang: "en-US", locales: { "zh-CN": {} } } } as PackageDefinition;
    const task = await prepareSiteTranslation(root, [pkg]);
    expect(task.items.map(item => item.state)).toEqual(["missing", "missing"]);
    expect((await inspectSiteTranslations(root, [pkg])).route_satisfied).toBe(false);
    await mkdir(join(root, ".tmp/agent-payloads"), { recursive: true });
    await writeFile(join(root, ".tmp/agent-payloads/guide.md"), translated);
    await expect(submitSiteTranslation(root, [pkg], { expected_digest: "stale", articles: [], map_entries: [] }, file => join(root, file)))
      .rejects.toThrow("changed");
    await writeFile(join(root, ".tmp/agent-payloads/bad.md"), translated.replace("context status", "context run"));
    await expect(submitSiteTranslation(root, [pkg], { expected_digest: task.expected_digest!, map_entries: [],
      articles: [{ locale: "zh-CN", approved_path: "knowledge/codeindex/guide.md", file: ".tmp/agent-payloads/bad.md" }] }, file => join(root, file)))
      .rejects.toThrow("nothing was saved");
    expect(existsSync(join(root, "translations/zh-CN/wikis/guide.md"))).toBe(false);
    const before = await siteTranslationFingerprint(root, pkg);
    await submitSiteTranslation(root, [pkg], { expected_digest: task.expected_digest!, map_entries: [],
      articles: [{ locale: "zh-CN", approved_path: "knowledge/codeindex/guide.md", file: ".tmp/agent-payloads/guide.md" }] }, file => join(root, file));
    expect(await siteTranslationFingerprint(root, pkg)).not.toBe(before);
    const stored = await readFile(join(root, "translations/zh-CN/codeindex/guide.md"), "utf8");
    expect(stored).toContain("source_digest:");
    const afterSubmit = await inspectSiteTranslations(root, [pkg]);
    expect(afterSubmit.items.map(item => item.state)).toEqual(["current", "missing"]);
    expect(afterSubmit.route_satisfied).toBe(true);
    await writeFile(join(root, "knowledge/codeindex/guide.md"), approved.replace("Run it.", "Run it twice."));
    const changed = await inspectSiteTranslations(root, [pkg]);
    expect(changed.items[0]!.state).toBe("stale");
    expect(changed.route_satisfied).toBe(false);
    await skipSiteTranslation(root, [pkg], changed.source_set_digest!);
    expect((await inspectSiteTranslations(root, [pkg])).route_satisfied).toBe(true);
  } finally { await rm(parent, { recursive: true, force: true }); }
}, 60000);

test("localized website keeps one URL per page with a block per reader language", async () => {
  const root = await mkdtemp(join(tmpdir(), "context-site-locales-"));
  try {
    const pkg = kbPackage({ name: "sample", template: "src/templates", site: { title: "Docs", base: "/context/", lang: "en-US",
      locales: { "zh-CN": { title: "文档", label: "简体中文" } },
      nav: [{ text: "Source Graph", link: "/sourcegraph/" }],
      more: [{ text: "Release Notes", target: { artifact_ref: "article:notes" }, locales: { "zh-CN": "发布说明" } }],
    } });
    const files = [["guide", approved], ["next", "---\ntitle: Next\n---\n# Next\n"], ["notes", "---\ntitle: Notes\n---\n# Notes\n"]] as const;
    const selected = files.map(([name, content]) => ({ relPath: `codeindex/${name}.md`, absPath: "/unused", content,
      article: { article_id: `article:${name}`, path: `codeindex/${name}.md`, collection: "codeindex" as const, visibility: "public", sections: [] } }));
    const structure = updateKnowledgeMap(undefined, { expected_revision: null, upsert: [
      { key: "start", parent: null, title: "Getting Started" },
      { key: "guide", parent: "start", title: "Guide", target: { artifact_ref: "article:guide" } },
      { key: "next", parent: "start", title: "Next", target: { artifact_ref: "article:next" } },
    ] });
    const mapping = createSiteNavigation(pkg, selected, structure);
    expect(mapping.warnings).toHaveLength(0);
    for (const page of mapping.pages) {
      const path = join(root, pkg.outDir, page.package_path);
      await mkdir(join(path, ".."), { recursive: true });
      await writeFile(path, selected.find(file => `knowledge/${file.relPath}` === page.approved_path)!.content);
    }
    const { approvedArticleDigest } = await import("../project/siteTranslation.js");
    await mkdir(join(root, "translations/zh-CN/codeindex"), { recursive: true });
    await writeFile(join(root, "translations/zh-CN/codeindex/guide.md"),
      translated.replace("title: 指南\n", `title: 指南\ntranslation:\n  locale: zh-CN\n  source_digest: ${approvedArticleDigest(approved)}\n`));
    await writeFile(join(root, "translations/zh-CN/codeindex/notes.md"),
      "---\ntitle: 说明\ntranslation:\n  locale: zh-CN\n  source_digest: outdated\n---\n# 说明\n");
    await writeFile(join(root, "translations/zh-CN/knowledge-map.yaml"), "locale: zh-CN\nentries:\n  start: { title: 入门, source_digest: x }\n");
    await writePackageSite({ projectRoot: root, pkg, selected, structure });
    const output = join(root, packageSiteOutputDir(pkg));
    const page = (artifact: string) => readFile(join(output, mapping.pages.find(item => item.artifact_ref === artifact)!.site_path), "utf8");
    const next = mapping.pages.find(item => item.artifact_ref === "article:next")!;
    const guide = await page("article:guide");
    expect(guide).toContain('<div data-context-locales="en-US" lang="en-US">');
    expect(guide).toContain('<div data-context-locales="zh-CN" lang="zh-CN">');
    expect(guide).toContain("Run it.");
    expect(guide).toContain("运行。");
    expect(guide).toContain('<span data-context-locales="zh-CN" lang="zh-CN">入门</span>');
    expect(guide).toContain(`/context/${next.site_path}`);
    expect(guide).not.toContain("/context/zh/");
    const chineseBlock = guide.slice(guide.indexOf('<div data-context-locales="zh-CN"'));
    expect(chineseBlock).toContain('id="section-setup"');
    expect(chineseBlock).not.toContain("context:section");
    expect(guide).not.toMatch(/context-locale-[0-9a-f]{16}/u);
    expect(guide).toContain("简体中文");
    expect(guide).not.toContain("VPNavBarTranslations");
    const untranslated = await page("article:next");
    expect(untranslated).toContain("尚未翻译");
    expect(untranslated).toContain('<div data-context-locales="en-US zh-CN" lang="en-US">');
    const stale = await page("article:notes");
    expect(stale).toContain("译文可能已过时");
    expect(stale).toContain('class="context-locale-original">查看原文</button>');
    expect(guide).toContain('<span data-context-locales="zh-CN" lang="zh-CN">发布说明</span>');
    expect(guide).toContain("Source Graph");
    expect(guide).not.toContain("All articles");
    expect(guide).toContain(">On this page</div>");
    expect(guide).toContain('Placeholder">Search</span>');
    expect(guide).toContain('href="/sourcegraph/" target="_self"');
    expect(guide).toContain('<script id="context-appearance">');
    expect(guide).not.toContain('id="check-dark-mode"');
    expect(guide).toContain('localStorage.getItem("context-theme")');
    expect(guide).toContain('<script id="context-locale">');
    expect(guide).toMatch(/key:"context-locale"/);
    const map = JSON.parse(await readFile(join(output, "context-site-map.json"), "utf8"));
    expect(map.locales).toEqual([{ tag: "zh-CN", translated: 1, stale: 1, missing: 1 }]);
    expect(existsSync(join(output, "zh"))).toBe(false);
    expect(() => createSiteNavigation(kbPackage({ name: "x", template: "t", site: { more: [{ text: "Missing", target: { artifact_ref: "article:none" } }] } }), selected))
      .toThrow("not a delivered article");
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120000);

test("translated pages follow the package's optimized, remote and omitted images", async () => {
  // The original and its translation share one link structure, as translation submission requires.
  const links = (big: string, remote: string, dropped: string, download: string, click: string, clickBig: string, ref: string) => [
    `![${big}](../assets/guides/big.png)`, `![${remote}](../assets/guides/remote.png)`, `![${dropped}](../assets/guides/dropped.png)`,
    `[${download}](../assets/guides/dropped.png)`, `[![${click}](../assets/guides/remote.png)](next.md)`,
    `[![${clickBig}](../assets/guides/big.png)](next.md)`, `[${ref}][next]`, "", "[next]: next.md"].join("\n\n");
  const original = `---\ntitle: Guide\n---\n# Guide\n\n${links("Big", "Remote", "Dropped", "Download", "Click", "Click big", "Next page")}\n`;
  const translation = `---\ntitle: 指南\n---\n# 指南\n\n${links("大图", "远程", "省略", "下载", "可点击", "可点击大图", "下一篇")}\n`;
  expect(translationStructureIssues(original, translation)).toEqual([]);
  const webp = "others/assets/guides/0123abcd.webp";
  const remote = "https://raw.example.com/acme/docs/abc123/assets/guides/remote.png";
  // What the package build writes for the primary language with this delivery.
  const delivered = original
    .replaceAll("../assets/guides/big.png", `../../${webp}`).replaceAll("../assets/guides/remote.png", remote)
    .replace("![Dropped](../assets/guides/dropped.png)", "[Image omitted: Dropped; see article sources]")
    .replace("[Download](../assets/guides/dropped.png)", "[Image omitted: Download; see article sources]");
  const build = async (withAssets: boolean) => {
    const root = await mkdtemp(join(tmpdir(), "context-site-locale-assets-"));
    const pkg = kbPackage({ name: "sample", template: "src/templates", site: { title: "Docs", base: "/context/", lang: "en-US",
      locales: { "zh-CN": { title: "文档", label: "简体中文" } } } });
    const next = "---\ntitle: Next\n---\n# Next\n";
    const selected = [["guide", original], ["next", next]].map(([name, content]) => ({ relPath: `codeindex/${name}.md`, absPath: "/unused", content: content!,
      article: { article_id: `article:${name}`, path: `codeindex/${name}.md`, collection: "codeindex" as const, visibility: "public", sections: [] } }));
    const mapping = createSiteNavigation(pkg, selected);
    for (const page of mapping.pages) {
      const path = join(root, pkg.outDir, page.package_path);
      await mkdir(join(path, ".."), { recursive: true });
      await writeFile(path, page.artifact_ref === "article:guide" ? delivered : next);
    }
    await mkdir(join(root, pkg.outDir, "others/assets/guides"), { recursive: true });
    await writeFile(join(root, pkg.outDir, webp), Buffer.from("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=", "base64"));
    const { approvedArticleDigest } = await import("../project/siteTranslation.js");
    await mkdir(join(root, "translations/zh-CN/codeindex"), { recursive: true });
    await writeFile(join(root, "translations/zh-CN/codeindex/guide.md"),
      translation.replace("title: 指南\n", `title: 指南\ntranslation:\n  locale: zh-CN\n  source_digest: ${approvedArticleDigest(original)}\n`));
    const assets = { targetByOriginal: new Map([["others/assets/guides/big.png", webp], ["others/assets/guides/remote.png", remote]]),
      omittedImages: ["others/assets/guides/dropped.png"] };
    const page = mapping.pages.find(item => item.artifact_ref === "article:guide")!;
    const nextPage = mapping.pages.find(item => item.artifact_ref === "article:next")!;
    const result = await writePackageSite({ projectRoot: root, pkg, selected, ...(withAssets ? { assets } : {}) })
      .then(() => readFile(join(root, packageSiteOutputDir(pkg), page.site_path), "utf8"), (error: Error) => error);
    await rm(root, { recursive: true, force: true });
    return { result, next: `/context/${nextPage.site_path}` };
  };
  // Without the delivery, the translation cannot show the delivered images, and no dead path reaches the website build.
  const undelivered = (await build(false)).result;
  if (undelivered instanceof Error) throw undelivered;
  const undeliveredTranslation = undelivered.slice(undelivered.indexOf('<div data-context-locales="zh-CN"'));
  expect(undeliveredTranslation).toContain("Image omitted: 大图; see article sources");
  expect(undeliveredTranslation).not.toContain("<img");
  const { result: html, next } = await build(true);
  if (html instanceof Error) throw html;
  const zhStart = html.indexOf('<div data-context-locales="zh-CN"');
  const blocks = { primary: html.slice(html.indexOf('<div data-context-locales="en-US"'), zhStart), translation: html.slice(zhStart) };
  const labels = { primary: ["Click", "Click big", "Dropped", "Download", "Next page"], translation: ["可点击", "可点击大图", "省略", "下载", "下一篇"] };
  for (const [name, block] of Object.entries(blocks) as Array<[keyof typeof labels, string]>) {
    const [click, clickBig, dropped, download, ref] = labels[name];
    // A clickable image keeps both its page link and its delivered image.
    expect(block).toContain(`<a href="${next}"><img src="${remote}" alt="${click}"`);
    expect(block).toMatch(new RegExp(`<a href="${next}"><img src="[^"]*0123abcd\\.webp" alt="${clickBig}"`, "u"));
    expect(block).toContain(`Image omitted: ${dropped}; see article sources`);
    expect(block).toContain(`Image omitted: ${download}; see article sources`);
    expect(block).toContain(`<a href="${next}">${ref}</a>`);
    expect(block).not.toContain("assets/guides/big.png");
    expect(block).not.toContain("assets/guides/dropped.png");
  }
}, 180000);
