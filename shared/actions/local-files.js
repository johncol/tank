import {
  readFile,
  writeFile,
  access,
  mkdir,
  readdir,
  rmdir,
} from "node:fs/promises";
import path from "node:path";

export function resolveFilePath(adapter, artifactPath) {
  return path.join(adapter.rootDir, artifactPath);
}

export async function readLocalFile(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

export async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function writeLocalFile(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

export async function removeFolderIfEmpty(folderPath) {
  const remainingFiles = await readdir(folderPath).catch(() => {
    return null;
  });

  if (remainingFiles !== null && remainingFiles.length === 0) {
    await rmdir(folderPath);
  }
}
