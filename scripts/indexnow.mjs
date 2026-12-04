// Tell Bing (and, through it, Copilot / ChatGPT search / other IndexNow engines) which Doctylia URLs
// are new or changed. Google does not support IndexNow; for Google use Search Console's sitemap + URL Inspection.
//
// Usage (after the key file below is live on the site):
//   node scripts/indexnow.mjs                 # submit every URL in https://doctylia.com/sitemap.xml
//   node scripts/indexnow.mjs --dry-run       # print what would be sent
//   node scripts/indexnow.mjs /path1 /path2   # submit only these paths
//
// The key is not a secret: IndexNow requires it to be publicly readable at public/<key>.txt.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HOST = "doctylia.com";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const keyFile = readdirSync(root).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!keyFile) throw new Error("No IndexNow key file (public/<32 hex chars>.txt) found.");
const key = keyFile.replace(".txt", "");
if (readFileSync(join(root, keyFile), "utf8").trim() !== key) throw new Error("Key file content must equal its file name.");

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const paths = args.filter((a) => a.startsWith("/"));

let urls;
if (paths.length) {
  urls = paths.map((p) => `https://${HOST}${p}`);
} else {
    const xml = await (await fetch(`https://${HOST}/sitemap.xml`)).text();
    urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&")).filter((u) => new URL(u).host === HOST);
  }
  urls = [...new Set(urls)].slice(0, 10000);
  console.log(`${urls.length} URLs, key file https://${HOST}/${keyFile}`);
  if (dry) {
    process.exitCode = 0;
  } else {

  const live = await fetch(`https://${HOST}/${keyFile}`);
  if (!live.ok || (await live.text()).trim() !== key) {
    console.error("The key file is not live yet at the URL above. Deploy first, then run again.");
    process.exitCode = 1;
  }
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: HOST, key, keyLocation: `https://${HOST}/${keyFile}`, urlList: urls }),
  });
  console.log("IndexNow response:", res.status, res.status === 200 || res.status === 202 ? "(accepted)" : await res.text());
}
