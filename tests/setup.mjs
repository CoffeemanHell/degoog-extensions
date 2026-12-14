import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useStoreFolder } from "../plugins/media/core/disk-store.ts";

useStoreFolder(join(mkdtempSync(join(tmpdir(), "degoog-media-test-")), "cache", "media"));
