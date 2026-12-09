import { Router } from "express";
import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import AdmZip from "adm-zip";
import { authenticate, requireAdmin, type AuthenticatedRequest } from "../authMiddleware";
import { recordAuditEvent } from "../auditTrailService";
import { resolveWritableDataFile } from "../utils/storagePath";

interface UpdateHistoryItem {
  id: string;
  version: string;
  channel: string;
  status: "completed" | "failed" | "pending";
  date: string;
  changelog: string[];
  notes: string;
}

interface UpdateTask {
  status: "idle" | "downloading" | "verifying" | "extracting" | "applying" | "restarting" | "completed" | "failed";
  progress: number;
  targetVersion: string;
  channel: string;
  error?: string;
  logs: string[];
}

const UPDATES_HISTORY_FILE = resolveWritableDataFile("updates-history.json");

const loadUpdatesHistory = (): UpdateHistoryItem[] => {
  if (!fs.existsSync(UPDATES_HISTORY_FILE)) {
    return [];
  }
  try {
    const data = fs.readFileSync(UPDATES_HISTORY_FILE, "utf8");
    const parsed = JSON.parse(data);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("Error parsing updates history file", err);
    return [];
  }
};

const checkWritablePath = (filePath: string): boolean => {
  try {
    const dir = path.dirname(filePath);
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const checkBinaryAvailable = (binName: string): Promise<boolean> => {
  return new Promise((resolve) => {
    const locator = process.platform === "win32" ? "where" : "which";
    execFile(locator, [binName], { timeout: 800 }, (err) => {
      resolve(!err);
    });
  });
};

const readGitInfo = (): Promise<{ branch: string | null; commit: string | null }> => {
  return new Promise((resolve) => {
    if (!fs.existsSync(path.join(process.cwd(), ".git"))) {
      return resolve({ branch: null, commit: null });
    }
    execFile("git", ["rev-parse", "--short", "HEAD"], { timeout: 800 }, (errCommit, commitOut) => {
      execFile("git", ["branch", "--show-current"], { timeout: 800 }, (errBranch, branchOut) => {
        resolve({
          commit: !errCommit && commitOut ? commitOut.trim() : null,
          branch: !errBranch && branchOut ? branchOut.trim() : null
        });
      });
    });
  });
};

const idleUpdateTask: UpdateTask = {
  status: "idle",
  progress: 0,
  targetVersion: "",
  channel: "",
  logs: []
};

const router = Router();

router.get("/api/download-zip", authenticate, (_req: AuthenticatedRequest, res) => {
  try {
    const zip = new AdmZip();
    const projectDir = process.cwd();

    const excludeList = [
      "node_modules",
      "dist",
      "src-tauri/target",
      ".git",
      ".env",
      "users.json",
      "sessions.json",
      "user-preferences.json",
      "workspace.zip",
      "package-lock.json"
    ];

    const addLocalDirectory = (localPath: string) => {
      const items = fs.readdirSync(localPath);
      for (const item of items) {
        const fullPath = path.join(localPath, item);
        const relativePath = path.relative(projectDir, fullPath);

        const isExcluded = excludeList.some((ex) => {
          return relativePath === ex || relativePath.startsWith(ex + path.sep);
        });

        if (isExcluded) {
          continue;
        }

        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          addLocalDirectory(fullPath);
        } else {
          const zipPath = relativePath.split(path.sep).join("/");
          zip.addFile(zipPath, fs.readFileSync(fullPath));
        }
      }
    };

    addLocalDirectory(projectDir);

    const zipBuffer = zip.toBuffer();
    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": "attachment; filename=RedMonitor_Desktop_Tauri.zip",
      "Content-Length": zipBuffer.length
    });
    res.send(zipBuffer);
  } catch (error: any) {
    console.error("Error creating ZIP:", error);
    res.status(500).json({ error: "No se pudo generar el archivo ZIP: " + error.message });
  }
});

router.get("/api/system/version", authenticate, async (_req, res) => {
  try {
    let currentVersion = "1.3.2";
    let packageName = "redmonitor";
    let packageMtime: string | null = null;
    const packagePath = path.join(process.cwd(), "package.json");
    if (fs.existsSync(packagePath)) {
      const stat = fs.statSync(packagePath);
      packageMtime = stat.mtime.toISOString();
      const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
      currentVersion = pkg.version || "1.3.2";
      packageName = pkg.name || "redmonitor";
    }

    const [hasPing, hasNetstatOrSs, hasNmap, gitInfo] = await Promise.all([
      checkBinaryAvailable("ping"),
      process.platform === "win32" ? checkBinaryAvailable("netstat") : checkBinaryAvailable("ss"),
      checkBinaryAvailable("nmap"),
      readGitInfo()
    ]);

    const usersFile = resolveWritableDataFile("users.json");
    const usersDbWritable = checkWritablePath(usersFile);
    const updatesWritable = checkWritablePath(UPDATES_HISTORY_FILE);
    const activePort = Number(process.env.PORT) || 3000;
    const history = loadUpdatesHistory();

    res.json({
      version: currentVersion,
      packageName,
      releaseDate: packageMtime ? packageMtime.slice(0, 10) : null,
      git: gitInfo,
      environment: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        uptime: Math.round(process.uptime()),
        cpuCount: os.cpus().length,
        totalMemoryGB: (os.totalmem() / (1024 * 1024 * 1024)).toFixed(2),
        freeMemoryGB: (os.freemem() / (1024 * 1024 * 1024)).toFixed(2)
      },
      checks: {
        usersDbWritable,
        updatesHistoryWritable: updatesWritable,
        expressPort: activePort,
        expressListening: true,
        pingBinaryAvailable: hasPing,
        socketStatsBinaryAvailable: hasNetstatOrSs,
        nmapBinaryAvailable: hasNmap
      },
      history
    });
  } catch (err: any) {
    res.status(500).json({ error: "No se pudo obtener información de la versión: " + err.message });
  }
});

router.get("/api/system/check-updates", authenticate, async (req, res) => {
  const channel = (req.query.channel as string) || "stable";

  let currentVersion = "1.3.2";
  let packageDate: string | null = null;
  const packagePath = path.join(process.cwd(), "package.json");
  if (fs.existsSync(packagePath)) {
    try {
      const stat = fs.statSync(packagePath);
      packageDate = stat.mtime.toISOString().slice(0, 10);
      const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
      currentVersion = pkg.version || "1.3.2";
    } catch {}
  }

  const manifestUrl = process.env.REDMONITOR_UPDATE_MANIFEST_URL?.trim();
  if (manifestUrl && manifestUrl.startsWith("https://")) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3500);
      const remoteRes = await fetch(manifestUrl, { signal: controller.signal });
      clearTimeout(t);
      if (remoteRes.ok) {
        const data: any = await remoteRes.json();
        const remoteVer = String(data?.[channel]?.version || data?.version || currentVersion);
        return res.json({
          channel,
          currentVersion,
          latestVersion: remoteVer,
          available: remoteVer !== currentVersion,
          checkedAt: new Date().toISOString(),
          updateSource: "remote_manifest",
          releaseDate: data?.[channel]?.releaseDate || data?.releaseDate || packageDate,
          size: data?.[channel]?.size || null,
          severity: data?.[channel]?.severity || "low",
          changelog: Array.isArray(data?.[channel]?.changelog) ? data[channel].changelog : [],
          notes: data?.[channel]?.notes || "Manifiesto remoto verificado."
        });
      }
    } catch {}
  }

  return res.json({
    channel,
    currentVersion,
    latestVersion: currentVersion,
    available: false,
    checkedAt: new Date().toISOString(),
    updateSource: "local",
    releaseDate: packageDate,
    size: null,
    severity: "low",
    changelog: [],
    notes: "Sin repositorio remoto de actualizaciones configurado (REDMONITOR_UPDATE_MANIFEST_URL). Se está ejecutando la compilación local activa."
  });
});

router.post("/api/system/trigger-update", authenticate, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { version, channel } = req.body || {};
  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "system",
    action: "Solicitud de actualización remota rechazada (sin repositorio configurado)",
    target: `${channel || "stable"} -> v${version || "unknown"}`,
    severity: "info"
  });

  return res.status(501).json({
    error: "No hay un servidor de distribución remota configurado para aplicar actualizaciones OTA automáticas. Actualice el código mediante Git/npm run build."
  });
});

router.get("/api/system/update-status", authenticate, (_req, res) => {
  res.json(idleUpdateTask);
});

export default router;
