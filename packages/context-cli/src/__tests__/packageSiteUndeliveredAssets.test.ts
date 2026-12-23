import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { kbPackage, type PackageAssetDefinition } from "@c4a/context";
import { replaceUndeliveredLinks } from "../project/packageAssets.js";
import { prepareSelectedPackageKnowledge, writeSelectedPackageKnowledge } from "../project/packageBuildContent.js";
import { createSiteNavigation, writePackageSite } from "../project/packageSite.js";
import { packageSiteOutputDir } from "../project/packageOutputPaths.js";
import { approvedArticleDigest, translationStructureIssues } from "../project/siteTranslation.js";

const png = (size: number) => { const bytes = new Uint8Array(size); bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return bytes; };
const webp = Buffer.from("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=", "base64");
const page = (title: string, body: string) => `---\ntitle: ${title}\n---\n# ${title}\n\n${body}\n`;

/** Runs the real package build, then the website build with the package's delivery. */
async function build(input: { original: string; translation: string; translatedFrom?: string; images: Record<string, number>; assets?: PackageAssetDefinition }) {
  const root = await mkdtemp(join(tmpdir(), "context-site-undelivered-"));
  try {
    for (const [path, size] of Object.entries(input.images)) {
      await mkdir(dirname(join(root, "knowledge", path)), { recursive: true });
      await writeFile(join(root, "knowledge", path), png(size));
    }
    const pkg = kbPackage({ name: "sample", template: "src/templates", ...(input.assets ? { assets: input.assets } : {}),
      site: { title: "Docs", base: "/", lang: "en-US", locales: { "zh-CN": { title: "文档", label: "简体中文" } } } });
    const files = [["guide", input.original], ["next", page("Next", "Done.")]].map(([name, content]) => ({
      relPath: `codeindex/${name}.md`, absPath: join(root, "knowledge/codeindex", `${name}.md`), content: content!,
      article: { article_id: `article:${name}`, path: `codeindex/${name}.md`, collection: "codeindex" as const, visibility: "public", sections: [] } }));
    for (const file of files) { await mkdir(dirname(file.absPath), { recursive: true }); await writeFile(file.absPath, file.content); }
    const prepared = await prepareSelectedPackageKnowledge({ projectRoot: root, pkg, files, assetProcessor: { optimize: async () => new Uint8Array(webp) } });
    await writeSelectedPackageKnowledge({ projectRoot: root, pkg, files, prepared });
    await mkdir(join(root, "translations/zh-CN/codeindex"), { recursive: true });
    await writeFile(join(root, "translations/zh-CN/codeindex/guide.md"), input.translation.replace(/^---\ntitle: (.*)\n/u,
      `---\ntitle: $1\ntranslation:\n  locale: zh-CN\n  source_digest: ${approvedArticleDigest(input.translatedFrom ?? input.original)}\n`));
    const guide = createSiteNavigation(pkg, files).pages.find(item => item.artifact_ref === "article:guide")!;
    const packagePage = await readFile(join(root, pkg.outDir, guide.package_path), "utf8");
    await writePackageSite({ projectRoot: root, pkg, selected: files, assets: prepared.delivered });
    const html = await readFile(join(root, packageSiteOutputDir(pkg), guide.site_path), "utf8");
    const zh = html.indexOf('<div data-context-locales="zh-CN"');
    return { packagePage, primary: html.slice(html.indexOf('<div data-context-locales="en-US"'), zh), translation: html.slice(zh) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("website pages for resources the package did not deliver", () => {
  test("a nested match is replaced once, by its outermost link", () => {
    const content = "[![Shot](a.png)](a.png) and ![Kept](b.png) and [![Inner](a.png)](next.md) and [Notes](a.pdf)";
    expect(replaceUndeliveredLinks(content, target => target.startsWith("a."))).toBe(
      "[Image omitted: Shot; see article sources] and ![Kept](b.png) and [[Image omitted: Inner; see article sources]](next.md) and " +
      "[File omitted: Notes; see article sources]");
  });

  test("notice labels are the reader text and the kind follows the link", () => {
    const notice = (content: string) => replaceUndeliveredLinks(content, target => target.startsWith("a"));
    expect(notice("[![Shot](<a (1).png>)](a.png)")).toBe("[Image omitted: Shot; see article sources]");
    expect(notice("[![Shot](a\\(1\\).png)](a.png)")).toBe("[Image omitted: Shot; see article sources]");
    expect(notice('[![Shot](a.png "desc (v2)")](a.png)')).toBe("[Image omitted: Shot; see article sources]");
    expect(notice("[![Shot][img]](a.png)\n\n[img]: b.png")).toBe("[Image omitted: Shot; see article sources]\n\n[img]: b.png");
    expect(notice("![   ](a.png)")).toBe("[Image omitted: image; see article sources]");
    expect(notice("![Chart](a_chart)")).toBe("[Image omitted: Chart; see article sources]");
    expect(notice("[Spec](a.pdf?preview=fig.png) [Spec](a.pdf#fig.svg)")).toBe(
      "[File omitted: Spec; see article sources] [File omitted: Spec; see article sources]");
  });

  test("a stale translation that still shows an image the original removed builds with a notice", async () => {
    const before = page("Guide", "![Old](../assets/guides/old.png)\n\nText.");
    for (const images of [{}, { "assets/guides/old.png": 64 }]) {
      const result = await build({ original: page("Guide", "Text."), translatedFrom: before, images,
        translation: page("指南", "![旧图](../assets/guides/old.png)\n\n[下载](../assets/guides/old.png)\n\n文本。") });
      expect(result.translation).toContain("Image omitted: 旧图; see article sources");
      expect(result.translation).toContain("Image omitted: 下载; see article sources");
      expect(result.translation).not.toContain("old.png");
    }
  }, 180000);

  test("explicit omission keeps the package links and shows notices on the website", async () => {
    const body = (diagram: string, clickable: string, spec: string) =>
      `![${diagram}](../assets/guides/d.png)\n\n[![${clickable}](../assets/guides/d.png)](next.md)\n\n[${spec}](../assets/guides/spec.pdf)`;
    const original = page("Guide", body("Diagram", "Clickable", "Spec"));
    const translation = page("指南", body("图", "可点击", "规格"));
    expect(translationStructureIssues(original, translation)).toEqual([]);
    const result = await build({ original, translation, assets: { delivery: "omit" },
      images: { "assets/guides/d.png": 64, "assets/guides/spec.pdf": 64 } });
    // The package keeps and reports unresolved links, as documented for omit.
    expect(result.packagePage).toContain("![Diagram](../../others/assets/guides/d.png)");
    for (const [block, labels] of [[result.primary, ["Diagram", "Clickable", "Spec"]], [result.translation, ["图", "可点击", "规格"]]] as const) {
      expect(block).toContain(`Image omitted: ${labels[0]}; see article sources`);
      expect(block).toMatch(new RegExp(`<a href="/[^"]+">\\[Image omitted: ${labels[1]}; see article sources\\]</a>`, "u"));
      // A file that is not an image is not called an image.
      expect(block).toContain(`File omitted: ${labels[2]}; see article sources`);
      expect(block).not.toMatch(/\bd\.png|spec\.pdf/u);
    }
  }, 180000);

  test("optimized images in a directory with spaces follow the optimized file in both outputs", async () => {
    const body = "![Big](../assets/my%20guides/big.png)\n\n![Small](<../assets/my guides/small.png>)";
    const original = page("Guide", body);
    const translation = page("指南", body.replace("Big", "大图").replace("Small", "小图"));
    expect(translationStructureIssues(original, translation)).toEqual([]);
    const result = await build({ original, translation, images: { "assets/my guides/big.png": 1_500_000, "assets/my guides/small.png": 64 } });
    expect(result.packagePage).toMatch(/!\[Big\]\(\.\.\/\.\.\/others\/assets\/my%20guides\/[0-9a-f]{64}\.webp\)/u);
    expect(result.packagePage).not.toContain("big.png");
    for (const [block, big, small] of [[result.primary, "Big", "Small"], [result.translation, "大图", "小图"]] as const) {
      expect(block).toMatch(new RegExp(`<img src="/resources/others/assets/my%20guides/[0-9a-f]{64}\\.webp" alt="${big}"`, "u"));
      expect(block).toContain(`<img src="/resources/others/assets/my%20guides/small.png" alt="${small}"`);
    }
  }, 180000);
});
