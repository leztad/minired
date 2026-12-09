import fs from "fs";
import os from "os";
import path from "path";

export function resolveWritableDataFile(filename: string): string {
  const safeName = path.basename(filename);
  const customDir = process.env.REDMONITOR_DATA_DIR;
  if (customDir && customDir.trim()) {
    if (!fs.existsSync(customDir)) {
      fs.mkdirSync(customDir, { recursive: true });
    }
    return path.join(customDir, safeName);
  }
  const cwdFile = path.join(process.cwd(), safeName);
  try {
    fs.accessSync(process.cwd(), fs.constants.W_OK);
    return cwdFile;
  } catch {
    const configDir = path.join(os.homedir(), ".redmonitor");
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
    return path.join(configDir, safeName);
  }
}
