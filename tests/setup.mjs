import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useStoreFolder } from "../plugins/kaos-machine/core/disk-store.ts";

useStoreFolder(join(mkdtempSync(join(tmpdir(), "degoog-media-test-")), "cache", "media"));
